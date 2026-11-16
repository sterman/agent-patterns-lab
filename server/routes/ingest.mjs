// server/routes/ingest.mjs
//
// `POST /api/ingest`   multipart 上传（dataset 字段 + 最多 3 个文件）
// `GET  /api/ingest/:jobId`  查一次入库作业
//
// 分工：**本文件只做 HTTP 面的闸与搬运**（体积/数量/扩展名/临时候选文件生命周期），
// 真正的入库链路（sha256 幂等、独立子进程解析、单事务写库、作业留痕）全部复用
// `scripts/ingest/pipeline.mjs` 的 `ingestFile`，一行逻辑都不复制。
//
// **上传原件归档在仓库内的 `.ap-lab.local/uploads/<dataset>/<sha12>-<name>`**（`*.local` 已被
// .gitignore 忽略）。为什么不用系统临时目录：`doc.source_path` 会写进库，而 `pnpm db:check` 的
// 「零 PII」判据要求**每一行的原文都能在仓库里复算 sha256**；临时目录里的文件一删，
// 那一行就永久不可复算（实测：10 行临时路径把 db:check 判红）。归档目录既让判据成立，
// 又保留「用户上传的原文可回溯」这个性质。同名不同内容不会互相覆盖（文件名带内容前缀）。
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { HttpError, readBody, toInt } from '../lib/http.mjs'
import { parseMultipart } from '../lib/multipart.mjs'
import { EXT_MIME } from '../../scripts/ingest/guard.mjs'
import { queryRo, queryRw } from '../db.mjs'

const REPO = resolve(import.meta.dirname, '../..')
/** 上传原件归档根（仓库内、被 .gitignore 的 `*.local` 覆盖）。 */
export const UPLOAD_ROOT = join(REPO, '.ap-lab.local', 'uploads')

const INGEST_SEGMENTS = ['api', 'ingest']
const JOB_SEGMENTS = ['api', 'ingest', ':jobId']
export const INGEST_PATH = '/' + INGEST_SEGMENTS.join('/')
export const JOB_PATH = '/' + JOB_SEGMENTS.join('/')

// multipart 的头部/边界开销远小于 64KB，留一点余量即可；真正的单文件上限在下面逐个判。
const MULTIPART_SLACK_BYTES = 256 * 1024

function safeName(raw, index) {
  const base = basename(String(raw ?? 'upload'))
    // 控制字符可能截断文件名或伪造头，直接清掉
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
  const fallback = `upload-${index}`
  const name = base === '' || base === '.' || base === '..' ? fallback : base
  return name.length > 120 ? name.slice(name.length - 120) : name
}

async function latestJobId(ctx, sourcePath) {
  if (!ctx.pools?.rw || typeof sourcePath !== 'string' || sourcePath === '') return undefined
  try {
    const { rows } = await queryRw(
      ctx.pools.rw,
      'SELECT id FROM ingest_job WHERE source_path = $1 ORDER BY started_at DESC, id DESC LIMIT 1',
      [sourcePath],
      { timeoutMs: 3000 },
    )
    return rows.length > 0 ? Number(rows[0].id) : undefined
  } catch {
    // 作业号只是「方便回查」的附加信息，查不到不影响本次结果
    return undefined
  }
}

export async function ingestHandler(ctx) {
  const maxFiles = ctx.env?.maxUploadFiles ?? 3
  const maxFileBytes = ctx.env?.maxUploadBytes ?? 10 * 1024 * 1024

  const raw = await readBody(ctx.req, { maxBytes: maxFiles * maxFileBytes + MULTIPART_SLACK_BYTES })
  const { fields, files } = parseMultipart(raw, ctx.req.headers?.['content-type'])

  if (files.length === 0) throw new HttpError(400, 'bad-request')
  if (files.length > maxFiles) throw new HttpError(400, 'too-many-files')

  const dataset = String(fields.dataset ?? '').trim()
  if (dataset === '' || dataset.length > 64) throw new HttpError(400, 'bad-request')

  // 数据集只认库中已知的那些（缓存 60s）：拼错名字不该悄悄写进一个孤立数据集。
  const known = await ctx.datasets()
  if (!known.has(dataset)) throw new HttpError(403, 'dataset-not-allowed')

  // 先整体校验再动手：不能出现「前两个已入库、第三个才报 415」的半成品。
  const planned = files.map((file, index) => {
    const name = safeName(file.filename, index)
    const ext = extname(name).toLowerCase()
    if (!Object.hasOwn(EXT_MIME, ext)) throw new HttpError(415, 'unsupported-media')
    if (file.data.length === 0) throw new HttpError(400, 'bad-request')
    if (file.data.length > maxFileBytes) throw new HttpError(413, 'file-too-large')
    // 归档文件名带内容前缀：同名的两个不同文件不会互相覆盖，同内容重复上传天然落到同一路径。
    const sha12 = createHash('sha256').update(file.data).digest('hex').slice(0, 12)
    return { name, ext, data: file.data, archiveName: `${sha12}-${name}` }
  })

  const dir = join(UPLOAD_ROOT, dataset)
  await mkdir(dir, { recursive: true })

  const results = []
  for (const item of planned) {
    const path = join(dir, item.archiveName)
    await writeFile(path, item.data)

    const outcome = await ctx.ingest.run({ file: path, dataset })
    const status = outcome?.status ?? 'failed'
    const entry = { name: item.name, status }
    if (typeof outcome?.chunks === 'number') entry.chunks = outcome.chunks
    if (typeof outcome?.chars === 'number') entry.chars = outcome.chars
    if (status === 'failed') {
      entry.error = String(outcome?.error ?? 'ingest-failed').slice(0, 200)
    } else {
      const jobId = await latestJobId(ctx, outcome?.sourcePath)
      if (jobId !== undefined) entry.jobId = jobId
    }
    results.push(entry)
  }

  const count = (status) => results.filter((item) => item.status === status).length
  return {
    status: 200,
    body: {
      files: results,
      inserted: count('inserted'),
      reembedded: count('reembedded'),
      deduped: count('deduped'),
      failed: count('failed'),
    },
  }
}

export async function jobHandler(ctx) {
  const jobId = toInt(ctx.params?.jobId)
  if (jobId === null) throw new HttpError(400, 'bad-params')

  const result = await queryRo(
    ctx.pools.ro,
    `SELECT id, dataset, source_path, sha12, state, stage, chars, chunks, embedded, error, started_at, finished_at
       FROM v_ingest_jobs WHERE id = $1`,
    [jobId],
    { timeoutMs: 3000 },
  )
  if (result.rows.length === 0) throw new HttpError(404, 'not-found')

  const row = result.rows[0]
  const toIso = (value) => {
    if (!value) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  return {
    status: 200,
    body: {
      job: {
        id: Number(row.id),
        dataset: row.dataset,
        sourcePath: row.source_path,
        sha12: row.sha12,
        state: row.state,
        stage: row.stage,
        chars: row.chars,
        chunks: row.chunks,
        embedded: row.embedded,
        error: row.error,
        startedAt: toIso(row.started_at),
        finishedAt: toIso(row.finished_at),
      },
    },
  }
}