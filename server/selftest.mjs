// server/selftest.mjs
//
// 起**真服务**（临时端口 127.0.0.1:0）+ 真 fetch 跑通全部 9 条路由，逐条打印 PASS/FAIL。
// 输出就是证据：每条都带一行摘要（状态码 + 关键字段），任一 FAIL → 退出码 1。
//
// 依赖真实环境：本机 PG（两个角色）与 TEI 都必须在跑。缺 .env 里的只读密码时，
// 数据库相关条目会直接 FAIL —— 那不是本文件的 bug，是环境没准备好。
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadEnvFile, readEnv } from './env.mjs'
import { HEALTHZ_PATH } from './routes/healthz.mjs'
import { RETRIEVE_PATH } from './routes/retrieve.mjs'
import { QUERY_PATH } from './routes/query.mjs'
import { LIST_PATH, ITEM_PATH } from './routes/documents.mjs'
import { INGEST_PATH, JOB_PATH } from './routes/ingest.mjs'
import { NEIGHBORS_PATH } from './routes/kg.mjs'
import { LLM_PATH } from './routes/llm.mjs'

const results = []
let base = ''

/** 演示页用的快档模型名：`demo.config.json` 是唯一真源，读不到才退回默认值。 */
function readFastModel() {
  try {
    const cfg = JSON.parse(readFileSync(join(resolve(import.meta.dirname, '..'), 'demo.config.json'), 'utf8'))
    const model = cfg?.models?.fast
    return typeof model === 'string' && model.trim() !== '' ? model.trim() : 'qwen3.8-flash'
  } catch {
    return 'qwen3.8-flash'
  }
}
const fastModel = readFastModel()

function report(ok, method, path, summary) {
  results.push({ ok, method, path, summary })
  const status = ok ? 'PASS' : 'FAIL'
  console.log(`${status}  ${method.padEnd(6)} ${path.padEnd(30)} ${summary}`)
}

function clip(value, max = 40) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

async function call(method, path, { json, form, timeoutMs = 60_000 } = {}) {
  const init = { method, signal: AbortSignal.timeout(timeoutMs) }
  if (json !== undefined) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(json)
  }
  if (form !== undefined) {
    init.body = form
  }
  const res = await fetch(base + path, init)
  const text = await res.text()
  let body = null
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  return { status: res.status, body, text, headers: res.headers }
}

/** 单条用例：抛异常也只记 FAIL，不让整轮自检中断。 */
async function step(method, path, summaryOf, run) {
  try {
    const out = await run()
    report(Boolean(out.ok), method, path, out.summary)
    return out.value
  } catch (err) {
    report(false, method, path, `threw ${err?.name ?? 'Error'}: ${clip(err?.message, 80)}`)
    return undefined
  }
}

async function main() {
  loadEnvFile()
  // 原件落盘目录：生产是 /srv/ap-lab/blobs（由部署卡建目录并授权）。本机若没有该目录、
  // 也没显式设 AP_LAB_BLOB_DIR，就退到系统临时目录 —— 这是 blobs.mjs 自己提示的开发用法，
  // 而且必须在 import app.mjs（→ pipeline → blobs）**之前**设好：BLOB_DIR 是模块级常量。
  if (!process.env.AP_LAB_BLOB_DIR) {
    process.env.AP_LAB_BLOB_DIR = join(tmpdir(), 'ap-lab-selftest-blobs')
    console.log(`# note: 原件落盘目录未配置，自检改用系统临时目录（原件按内容寻址落这里）`)
  }

  const { createPools } = await import('./db.mjs')
  const { createApp } = await import('./app.mjs')

  const env = readEnv()
  const pools = createPools(env)
  const app = createApp({ env, pools })

  const server = createServer((req, res) => {
    void app.handle(req, res)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  base = `http://127.0.0.1:${port}`
  console.log(`# selftest base=${base} routes=${app.routes.length}`)

  // ── 1. healthz：永远 200，三字段都在枚举内 ─────────────────────────────────
  const health = await step('GET', HEALTHZ_PATH, () => ({}), async () => {
    const res = await call('GET', HEALTHZ_PATH)
    const body = res.body ?? {}
    const ok =
      res.status === 200 &&
      body.ok === true &&
      ['ok', 'down'].includes(body.pg) &&
      ['ok', 'down'].includes(body.embed) &&
      ['configured', 'unconfigured'].includes(body.llm) &&
      typeof body.version === 'string'
    return {
      ok,
      summary: `status=${res.status} pg=${body.pg} embed=${body.embed} llm=${body.llm} version=${body.version}`,
      value: body,
    }
  })

  // ── 2. db/query dataset-stats：拿到数据集清单，挑一个「不可删」的种子集 ─────
  const statsRows = await step('POST', QUERY_PATH, () => ({}), async () => {
    const res = await call('POST', QUERY_PATH, { json: { queryId: 'dataset-stats' } })
    const body = res.body ?? {}
    const rows = Array.isArray(body.rows) ? body.rows : []
    const ok = res.status === 200 && body.rowCount === rows.length && rows.length > 0 && typeof body.tookMs === 'number'
    return {
      ok,
      summary: `status=${res.status} rowCount=${body.rowCount} tookMs=${body.tookMs} rows=${clip(JSON.stringify(rows), 200)}`,
      value: rows,
    }
  })
  const statsList = Array.isArray(statsRows) ? statsRows : []
  const seed =
    statsList.find((row) => !env.deletableDatasets.includes(row.dataset))?.dataset ??
    statsList[0]?.dataset ??
    null

  // ── 3. db/query documents-by-dataset（带参数绑定）────────────────────────────
  await step('POST', QUERY_PATH, () => ({}), async () => {
    const res = await call('POST', QUERY_PATH, {
      json: { queryId: 'documents-by-dataset', params: { dataset: seed } },
    })
    const body = res.body ?? {}
    const ok = res.status === 200 && body.rowCount > 0
    return {
      ok,
      summary: `dataset=${seed} status=${res.status} rowCount=${body.rowCount} first=${clip(JSON.stringify(body.rows?.[0] ?? null), 120)}`,
      value: body,
    }
  })

  // ── 4. 越权①：body 里带 sql → 403 sql-not-accepted ────────────────────────
  await step('POST', QUERY_PATH, () => ({}), async () => {
    const res = await call('POST', QUERY_PATH, {
      json: { queryId: 'documents-by-dataset', params: { dataset: 'honcho' }, sql: 'select 1' },
    })
    const ok = res.status === 403 && res.body?.error === 'sql-not-accepted'
    return { ok, summary: `status=${res.status} error=${res.body?.error}`, value: res }
  })

  // ── 5. 越权②：数据集不在白名单 → 403 dataset-not-allowed ───────────────────
  await step('POST', QUERY_PATH, () => ({}), async () => {
    const res = await call('POST', QUERY_PATH, {
      json: { queryId: 'documents-by-dataset', params: { dataset: 'honcho' } },
    })
    const ok = res.status === 403 && res.body?.error === 'dataset-not-allowed'
    return { ok, summary: `dataset=honcho status=${res.status} error=${res.body?.error}`, value: res }
  })

  // ── 6. retrieve：两段式检索，块正文非空 ────────────────────────────────────
  await step('POST', RETRIEVE_PATH, () => ({}), async () => {
    const res = await call('POST', RETRIEVE_PATH, {
      json: { query: '合同 违约 条款', dataset: seed, k: 3 },
    })
    const chunks = Array.isArray(res.body?.chunks) ? res.body.chunks : []
    const ok = res.status === 200 && chunks.length > 0 && chunks.every((c) => typeof c.text === 'string' && c.text.length > 0)
    const head = chunks
      .slice(0, 2)
      .map((c) => `[${c.chunkNo}] ${c.score} ${clip(c.title, 24)} :: ${clip(c.text, 40)}`)
      .join(' | ')
    return {
      ok,
      summary: `status=${res.status} chunks=${chunks.length} :: ${head}`,
      value: chunks,
    }
  })

  // ── 7. documents 清单 ─────────────────────────────────────────────────────
  await step('GET', `${LIST_PATH}`, () => ({}), async () => {
    const res = await call('GET', `${LIST_PATH}?limit=3`)
    const docs = Array.isArray(res.body?.documents) ? res.body.documents : []
    const ok = res.status === 200 && docs.length > 0 && typeof res.body.total === 'number'
    return {
      ok,
      summary: `limit=3 status=${res.status} documents=${docs.length} total=${res.body?.total} first=${clip(docs[0]?.title, 30)}`,
      value: docs,
    }
  })

  // ── 8. delete：种子集不可删 → 403 dataset-read-only ────────────────────────
  await step('DELETE', ITEM_PATH, () => ({}), async () => {
    const listRes = await call('GET', `${LIST_PATH}?dataset=${encodeURIComponent(seed)}&limit=1`)
    const doc = listRes.body?.documents?.[0]
    if (!doc) return { ok: false, summary: `dataset=${seed} 没有可用来试删的文档`, value: null }
    const path = ITEM_PATH.replace(':id', String(doc.id))
    const res = await call('DELETE', path)
    const ok = res.status === 403 && res.body?.error === 'dataset-read-only'
    return {
      ok,
      summary: `id=${doc.id} dataset=${doc.dataset} status=${res.status} error=${res.body?.error}`,
      value: res,
    }
  })

  // ── 9. ingest：真上传一个 .md → 再查作业 ──────────────────────────────────
  const ingestStamp = Date.now()
  const ingestEcho = await step('POST', INGEST_PATH, () => ({}), async () => {
    const form = new FormData()
    form.set('dataset', 'samples')
    form.set(
      'files',
      new Blob([`# K6-selftest-${ingestStamp}\n\n这是一次自检上传，内容带时间戳所以必然是新内容。\n`], {
        type: 'text/markdown',
      }),
      `k6-selftest-${ingestStamp}.md`,
    )
    const res = await call('POST', INGEST_PATH, { form, timeoutMs: 180_000 })
    const files = Array.isArray(res.body?.files) ? res.body.files : []
    const ok = res.status === 200 && files.length === 1 && files[0].status !== 'failed'
    return {
      ok,
      summary: `status=${res.status} files=${files.length} ${files.map((f) => `${f.name}:${f.status}${f.jobId ? '#' + f.jobId : ''}`).join(',')} inserted=${res.body?.inserted} deduped=${res.body?.deduped} failed=${res.body?.failed}`,
      value: res.body,
    }
  })

  await step('GET', JOB_PATH, () => ({}), async () => {
    const jobId = ingestEcho?.files?.[0]?.jobId
    if (!jobId) return { ok: false, summary: 'ingest 没回 jobId，无法回查作业', value: null }
    const res = await call('GET', JOB_PATH.replace(':jobId', String(jobId)))
    const job = res.body?.job
    const ok = res.status === 200 && job && ['done', 'deduped'].includes(job.state)
    return {
      ok,
      summary: `id=${jobId} status=${res.status} state=${job?.state} chunks=${job?.chunks} chars=${job?.chars} sha12=${job?.sha12}`,
      value: job,
    }
  })

  // ── 9b. delete 的另一半：可删数据集（samples）要真的删掉；顺手把自检产物收干净 ──
  await step('DELETE', ITEM_PATH, () => ({}), async () => {
    if (ingestEcho?.files?.[0]?.status !== 'inserted') {
      return { ok: true, summary: `skipped（本次 ingest 状态=${ingestEcho?.files?.[0]?.status}，无自检产物）`, value: null }
    }
    const listRes = await call('GET', `${LIST_PATH}?dataset=samples&limit=1`)
    const doc = listRes.body?.documents?.[0]
    if (!doc || !String(doc.title ?? '').includes(String(ingestStamp))) {
      return { ok: false, summary: `samples 最新的文档不是本次自检产物（title=${clip(doc?.title, 30)}），不敢删`, value: null }
    }
    const res = await call('DELETE', ITEM_PATH.replace(':id', String(doc.id)))
    const ok = res.status === 200 && res.body?.id === doc.id && typeof res.body?.deletedAt === 'string'
    return {
      ok,
      summary: `id=${doc.id} dataset=samples status=${res.status} deletedAt=${res.body?.deletedAt}（可删集应当 200）`,
      value: res,
    }
  })

  // ── 10. kg neighbors（本库现在是空图，空数组仍算通过）───────────────────────
  await step('GET', NEIGHBORS_PATH, () => ({}), async () => {
    const res = await call('GET', `${NEIGHBORS_PATH}?nodeId=1`)
    const nodes = Array.isArray(res.body?.nodes) ? res.body.nodes : null
    const edges = Array.isArray(res.body?.edges) ? res.body.edges : null
    const ok = res.status === 200 && nodes !== null && edges !== null
    return {
      ok,
      summary: `nodeId=1 status=${res.status} nodes=${nodes?.length} edges=${edges?.length}`,
      value: res.body,
    }
  })

  // ── 11. llm：无凭据时 503 no-key 也算通过；有凭据则必须 200 ─────────────────
  // 模型名取自 demo.config.json 的 `models.fast`（演示页的同一个真源），不硬编码：
  // 上游对未知模型返回 404，用固定假名会把「环境正常」误报成 FAIL（踩过）。
  await step('POST', LLM_PATH, () => ({}), async () => {
    const res = await call('POST', LLM_PATH, {
      json: { model: fastModel, messages: [{ role: 'user', content: '只回答两个字：收到' }], maxTokens: 16 },
      timeoutMs: 60_000,
    })
    const configured = Boolean(env.llm.key && env.llm.base)
    const ok = configured ? res.status === 200 : res.status === 503 && res.body?.error === 'no-key'
    return {
      ok,
      summary: `configured=${configured} status=${res.status} error=${res.body?.error ?? 'ok'} attempts=${res.headers.get('x-llm-attempts') ?? '-'}`,
      value: res,
    }
  })

  // ── 收尾 ────────────────────────────────────────────────────────────────
  await new Promise((resolve) => server.close(resolve))
  await app.close()

  const failed = results.filter((item) => !item.ok)
  const pgState = health?.pg
  console.log(
    `\n# summary: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed` +
      ` (healthz pg=${pgState ?? '?'} base=${base})`,
  )
  if (failed.length > 0) {
    console.log(`# failed: ${failed.map((item) => `${item.method} ${item.path}`).join(', ')}`)
    process.exitCode = 1
  }
}

main().catch((err) => {
  // 启动期失败（端口、连接池构造、依赖缺失）：只打类型名，不打可能含配置的消息
  console.error(`# selftest aborted: ${err?.name ?? 'Error'}: ${clip(err?.message, 200)}`)
  process.exit(1)
})