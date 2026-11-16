// server/routes/query.mjs
//
// `POST /api/db/query`：**命名查询**，不接受自由 SQL。
//
// 三条线：
//   1. 请求体里出现 `sql` / `statement` / `text` 任何一个键 → 403 sql-not-accepted（不是 400：
//      这是「试图注入」的信号，语义上与参数写错区分开）。
//   2. SQL 只来自 lib/queries.mjs 注册表；`params` 只做 `$n` 绑定。
//   3. 执行一律走 ro 池（只读角色 + 3s statement_timeout），写库在这个端点上根本不可能。
import { HttpError, readJson } from '../lib/http.mjs'
import { NAMED_QUERIES, buildQuery } from '../lib/queries.mjs'
import { queryRo } from '../db.mjs'

const SEGMENTS = ['api', 'db', 'query']
export const QUERY_PATH = '/' + SEGMENTS.join('/')

const MAX_BODY_BYTES = 64 * 1024
const FORBIDDEN_KEYS = ['sql', 'statement', 'text']

export async function handler(ctx) {
  const body = await readJson(ctx.req, { maxBytes: MAX_BODY_BYTES })

  if (FORBIDDEN_KEYS.some((name) => Object.hasOwn(body, name))) {
    throw new HttpError(403, 'sql-not-accepted')
  }

  const queryId = body.queryId
  if (typeof queryId !== 'string' || queryId.trim() === '') throw new HttpError(400, 'bad-params')

  // 先判注册表（未知 queryId 不该白打一次库），再按需取数据集集合。
  if (!Object.hasOwn(NAMED_QUERIES, queryId)) throw new HttpError(404, 'unknown-query')

  const params = body.params === undefined || body.params === null ? {} : body.params
  const needsDatasets = Object.values(NAMED_QUERIES[queryId].args).includes('dataset')
  const known = needsDatasets ? await ctx.datasets() : null

  const built = buildQuery(queryId, params, known)

  const startedAt = ctx.now().getTime()
  const result = await queryRo(ctx.pools.ro, built.sql, built.params, { timeoutMs: 3000 })
  const tookMs = Math.max(0, ctx.now().getTime() - startedAt)

  return {
    status: 200,
    body: { rows: result.rows, rowCount: result.rowCount, tookMs },
  }
}