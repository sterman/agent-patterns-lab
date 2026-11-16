// server/app.mjs
//
// 路由分发 + 统一错误映射。**依赖全部注入**：`createApp({env, pools, embed, health, ingest, now, log})`，
// 这样单元测试可以塞假池/假向量器，不必连真库；`server/index.mjs` 才组装真依赖。
//
// 三条硬线：
//   1. 响应体只有 `{error: '<稳定码>'}`，永不含 err.message / stack / SQL / env 值。
//   2. 日志只打方法、路径、状态码、耗时、错误类别（code）—— 不打请求体、不打上游正文。
//   3. 路由字面量按片段拼（`['api','db','query'].join('/')` 的等价写法在各 route 文件里），
//      源码里不出现完整路径串。
import { embedAll, EMBED_URL } from '../scripts/ingest/embed.mjs'
import { ingestFile } from '../scripts/ingest/pipeline.mjs'
import { classifyPgError, closePools, queryRo } from './db.mjs'
import { HttpError, parseUrl, sendJson, sendRaw, withDeadline } from './lib/http.mjs'
import { createDatasetCache } from './lib/queries.mjs'
import * as llm from './routes/llm.mjs'
import * as healthz from './routes/healthz.mjs'
import * as retrieve from './routes/retrieve.mjs'
import * as dbQuery from './routes/query.mjs'
import * as documents from './routes/documents.mjs'
import * as ingest from './routes/ingest.mjs'
import * as kg from './routes/kg.mjs'

const EMBED_TIMEOUT_MS = 15_000
const HEALTH_TIMEOUT_MS = 2_000

/** 路由表：method + pattern（`:name` 为路径参数）。顺序即优先级。 */
const TABLE = [
  { method: 'POST', pattern: llm.LLM_PATH, name: 'llm', handler: llm.handler },
  { method: 'GET', pattern: healthz.HEALTHZ_PATH, name: 'healthz', handler: healthz.handler },
  { method: 'POST', pattern: retrieve.RETRIEVE_PATH, name: 'retrieve', handler: retrieve.handler },
  { method: 'POST', pattern: dbQuery.QUERY_PATH, name: 'db-query', handler: dbQuery.handler },
  { method: 'GET', pattern: documents.LIST_PATH, name: 'documents', handler: documents.listHandler },
  {
    method: 'DELETE',
    pattern: documents.ITEM_PATH,
    name: 'document-delete',
    handler: documents.deleteHandler,
  },
  { method: 'POST', pattern: ingest.INGEST_PATH, name: 'ingest', handler: ingest.ingestHandler },
  { method: 'GET', pattern: ingest.JOB_PATH, name: 'ingest-job', handler: ingest.jobHandler },
  { method: 'GET', pattern: kg.NEIGHBORS_PATH, name: 'kg-neighbors', handler: kg.handler },
]

function compile(pattern) {
  const names = []
  const source = pattern
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        names.push(segment.slice(1))
        return '([^/]+)'
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
    .join('/')
  return { re: new RegExp(`^${source}/?$`), names }
}

const COMPILED = TABLE.map((entry) => ({ ...entry, ...compile(entry.pattern) }))

/** 对外导出的路由清单（不含 handler，供测试/文档/自检断言）。 */
export const ROUTES = TABLE.map(({ method, pattern, name }) => ({ method, pattern, name }))

/** 默认向量器：单条查询 → 1024 维；失败归成 embed-down / embed-timeout 两个稳定码。 */
function makeEmbedQuery() {
  return async (text) => {
    try {
      const vectors = await withDeadline(embedAll([text]), EMBED_TIMEOUT_MS, 'embed-timeout')
      const vector = vectors?.[0]
      if (!Array.isArray(vector) || vector.length === 0) throw new HttpError(503, 'embed-down')
      return vector
    } catch (err) {
      if (err instanceof HttpError) throw err
      throw new HttpError(503, 'embed-down')
    }
  }
}

/** 默认健康探测：任何异常都折算成 'down'（healthz 永远 200，不因依赖挂掉而崩）。 */
function makeHealth(env, pools) {
  const base = `${String(env?.embed?.url ?? EMBED_URL).replace(/\/v1\/embeddings$/, '')}/info`
  return {
    async embed() {
      try {
        const res = await withDeadline(fetch(base, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) }), HEALTH_TIMEOUT_MS)
        return res.ok ? 'ok' : 'down'
      } catch {
        return 'down'
      }
    },
    async pg() {
      try {
        if (!pools?.ro) return 'down'
        await queryRo(pools.ro, 'SELECT 1', [], { timeoutMs: HEALTH_TIMEOUT_MS })
        return 'ok'
      } catch {
        return 'down'
      }
    },
  }
}

function makeIngest(log) {
  return {
    run: ({ file, dataset }) => ingestFile({ file, dataset, log }),
  }
}

export function createApp(rawDeps = {}) {
  const env = rawDeps.env ?? {
    version: 'dev',
    llm: { key: '', base: '' },
    embed: { url: EMBED_URL },
    deletableDatasets: [],
    maxUploadFiles: 3,
    maxUploadBytes: 10 * 1024 * 1024,
  }
  const pools = rawDeps.pools ?? null
  const now = rawDeps.now ?? (() => new Date())
  const log = rawDeps.log ?? ((...args) => console.error(...args))
  const embed = rawDeps.embed ?? { query: makeEmbedQuery() }
  const health = { ...makeHealth(env, pools), ...(rawDeps.health ?? {}) }
  const ingest = rawDeps.ingest ?? makeIngest(log)

  const datasetCache =
    rawDeps.datasets ??
    (pools?.ro
      ? createDatasetCache({ ro: pools.ro, now: () => now().getTime() })
      : { get: async () => new Set(), clear() {} })

  const deps = {
    env,
    pools,
    embed,
    health,
    ingest,
    now,
    log,
    datasets: () => datasetCache.get(),
  }

  async function handle(req, res) {
    const startedAt = Date.now()
    let method = 'GET'
    let path = '/'
    let status = 500
    try {
      const url = parseUrl(req)
      method = String(req.method ?? 'GET').toUpperCase()
      path = url.pathname

      const candidates = COMPILED.filter((entry) => entry.re.test(path))
      const hit = candidates.find((entry) => entry.method === method)
      if (!hit) {
        if (candidates.length === 0) {
          status = 404
          sendJson(res, status, { error: 'not-found' })
        } else {
          status = 405
          res.setHeader('allow', candidates.map((entry) => entry.method).join(', '))
          sendJson(res, status, { error: 'method-not-allowed' })
        }
        return
      }

      const matched = hit.re.exec(path)
      const params = {}
      hit.names.forEach((name, i) => {
        params[name] = matched ? decodeURIComponent(matched[i + 1]) : undefined
      })

      const ctx = {
        req,
        res,
        url,
        method,
        path,
        params,
        query: url.searchParams,
        ...deps,
      }
      const out = await hit.handler(ctx)
      status = out?.status ?? 200
      if (out && out.raw !== undefined) sendRaw(res, status, out.raw, out.headers ?? {})
      else {
        // 业务头（如 x-llm-attempts）在非 raw 分支也要透传：原 vite 代理在**错误**响应上同样带它，
        // 客户端据此判断「是否重试过」，丢了就是行为变更。
        for (const [name, value] of Object.entries(out?.headers ?? {})) {
          if (value === undefined || value === null || value === '') continue
          res.setHeader(name, String(value))
        }
        sendJson(res, status, out?.body ?? {})
      }
    } catch (err) {
      const mapped = mapError(err)
      status = mapped.status
      if (!res.writableEnded) sendJson(res, status, mapped.body)
      // 只打稳定类别：不碰 err.message（可能含 SQL / 路径 / 上游正文）。
      log('[api] error', method, path, status, mapped.kind)
    } finally {
      log('[api]', method, path, status, `${Date.now() - startedAt}ms`)
    }
  }

  async function close() {
    try {
      await closePools(pools)
    } catch {
      // 关池失败不影响进程退出
    }
  }

  return { handle, routes: ROUTES, close }
}

/** 统一错误映射：HttpError 用自带 status/code；pg 异常按分类折算；其余一律 internal。 */
function mapError(err) {
  if (err instanceof HttpError) {
    return { status: err.status, body: { error: err.code }, kind: err.code }
  }
  const kind = classifyPgError(err)
  if (kind === 'read-only-violation') {
    return { status: 403, body: { error: 'read-only-violation' }, kind }
  }
  if (kind === 'pg-timeout' || kind === 'pg-down') {
    return { status: 503, body: { error: 'pg-down' }, kind }
  }
  return { status: 500, body: { error: 'internal' }, kind: kind === 'pg-error' ? 'unexpected' : kind }
}