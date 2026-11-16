// scripts/ingest/pipeline.mjs
//
// 一份文件的完整入库链路：
//   闸（大小/双白名单）→ sha256 去重 → **独立子进程解析（10s 超时）** → 归一化 → 切块
//   → embedding（batch ≤32）→ 原件内容寻址落盘 → 单事务写库 → 作业留痕
// 返回值里的 status 就是 CLI/种子脚本汇总用的四分类：inserted / reembedded / deduped / failed。
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { assertAcceptable } from './guard.mjs'
import { chunkText, CHUNK_OVERLAP, CHUNK_SIZE } from './chunk.mjs'
import { embedAll, EMBED_MODEL } from './embed.mjs'
import { putBlob, sha256Of } from './blobs.mjs'
import { findDocBySha, insertDocGraph, recordJob } from './store.mjs'

const REPO = resolve(import.meta.dirname, '../..')
const PARSE_ENTRY = resolve(import.meta.dirname, 'parse.mjs')
export const PARSE_TIMEOUT_MS = Number(process.env.AP_LAB_PARSE_TIMEOUT_MS || 10_000)

/** 库里存的 source_path：仓库内文件存相对路径（可回溯、可复算 sha256），仓外存绝对路径。 */
export function sourcePathOf(file) {
  const abs = resolve(file)
  const rel = relative(REPO, abs)
  return rel.startsWith('..') ? abs : rel.split('\\').join('/')
}

/** 在独立子进程里解析；超时 = SIGKILL 子进程并报错（不拖死主流程）。 */
export function parseInChild(file, { timeoutMs = PARSE_TIMEOUT_MS } = {}) {
  const res = spawnSync(process.execPath, [PARSE_ENTRY, file], {
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (res.error?.code === 'ETIMEDOUT' || res.signal === 'SIGKILL') {
    throw new Error(`解析超时（>${timeoutMs}ms，子进程已 SIGKILL）：${file}`)
  }
  const out = (res.stdout ?? '').trim()
  if (!out) throw new Error(`解析子进程无输出（status=${res.status}）：${(res.stderr ?? '').slice(0, 200)}`)
  const json = JSON.parse(out)
  if (!json.ok) throw new Error(`解析失败：${json.error}`)
  return json
}

/**
 * 入库一份文件。任何一步失败都返回 {status:'failed'} 并写 ingest_job，不抛给调用方。
 * @param {{file:string, dataset:string, force?:boolean, log?:Function}} opts
 */
export async function ingestFile({ file, dataset, force = false, log = () => {} }) {
  const t0 = Date.now()
  const startedAt = new Date(t0)
  const base = { file, dataset, sourcePath: sourcePathOf(file) }
  const finish = (extra) => ({ ...base, ms: Date.now() - t0, ...extra })
  const fail = (stage, err) => {
    const message = err instanceof Error ? err.message : String(err)
    try {
      recordJob({ ...base, state: 'failed', stage, error: message, startedAt })
    } catch (jobErr) {
      log(`[warn] 失败作业写不进 ingest_job：${jobErr.message}`)
    }
    log(`[fail] ${stage}: ${message}`)
    return finish({ status: 'failed', error: message, stage })
  }

  let info
  try {
    info = assertAcceptable(file)
  } catch (err) {
    return fail('guard', err)
  }

  const bytes = readFileSync(file)
  const sha256 = sha256Of(bytes)

  let existing = null
  try {
    existing = findDocBySha(sha256)
  } catch (err) {
    return fail('dedupe', err)
  }
  if (existing && !force) {
    recordJob({ ...base, sha256, state: 'deduped', stage: 'dedupe', chunks: existing.chunkCount, startedAt })
    log(`[skip] 内容已在库（sha256=${sha256.slice(0, 12)}…）${base.sourcePath}`)
    return finish({ status: 'deduped', sha256, docId: existing.id, chunks: existing.chunkCount })
  }

  let parsed
  try {
    parsed = parseInChild(file)
  } catch (err) {
    return fail('parse', err)
  }

  const chunks = chunkText(parsed.text)
  if (chunks.length === 0) return fail('chunk', new Error('切块结果为空'))

  let embeddings
  try {
    embeddings = await embedAll(chunks.map((c) => c.text))
  } catch (err) {
    return fail('embedding', err)
  }

  try {
    putBlob(bytes, sha256, info.ext)
  } catch (err) {
    return fail('blob', err)
  }

  let written
  try {
    written = insertDocGraph({
      doc: {
        dataset,
        sourcePath: base.sourcePath,
        title: parsed.title,
        ext: parsed.ext,
        mime: parsed.mime,
        sha256,
        bytes: info.bytes,
        chars: parsed.chars,
        meta: { chunk_size: CHUNK_SIZE, chunk_overlap: CHUNK_OVERLAP, parse: parsed.ext },
      },
      chunks,
      embeddings,
      model: EMBED_MODEL,
      force: Boolean(existing && force),
    })
  } catch (err) {
    return fail('store', err)
  }

  const status = existing ? 'reembedded' : 'inserted'
  recordJob({
    ...base,
    sha256,
    state: 'done',
    stage: 'done',
    chars: parsed.chars,
    chunks: written.chunks,
    embedded: embeddings.length,
    startedAt,
  })
  log(`[${status === 'inserted' ? 'ok' : 'force'}] ${base.sourcePath} chunks=${written.chunks} chars=${parsed.chars} sha=${sha256.slice(0, 12)}…`)
  return finish({ status, sha256, docId: written.docId, chunks: written.chunks, chars: parsed.chars })
}