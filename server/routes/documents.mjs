// server/routes/documents.mjs
//
// `GET /api/documents`  文档清单（可按 dataset 过滤）
// `DELETE /api/documents/:id`  软删（`deleted_at`）——只允许 `deletableDatasets` 里的数据集。
//
// 为什么是软删：`doc.sha256` 的唯一索引覆盖软删行，硬删会让「同内容再上传」变成一次新插入，
// 幂等判据就断了。视图 `v_documents` 自带 `deleted_at IS NULL`，所以软删对读面立即生效。
import { HttpError, toInt } from '../lib/http.mjs'
import { queryRo, queryRw } from '../db.mjs'

const LIST_SEGMENTS = ['api', 'documents']
const ITEM_SEGMENTS = ['api', 'documents', ':id']
export const LIST_PATH = '/' + LIST_SEGMENTS.join('/')
export const ITEM_PATH = '/' + ITEM_SEGMENTS.join('/')

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50

const LIST_SQL = `
SELECT id, dataset, title, ext, mime, sha256, bytes, chars, chunk_count, created_at,
       count(*) OVER () AS total
FROM v_documents`

function iso(value) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export async function listHandler(ctx) {
  let limit = DEFAULT_LIMIT
  const rawLimit = ctx.query.get('limit')
  if (rawLimit !== null && rawLimit !== '') {
    const parsed = toInt(rawLimit)
    if (parsed === null || parsed < 1 || parsed > MAX_LIMIT) throw new HttpError(400, 'bad-params')
    limit = parsed
  }

  const rawDataset = ctx.query.get('dataset')
  let dataset = null
  if (rawDataset !== null && rawDataset !== '') {
    dataset = rawDataset.trim()
    if (dataset.length > 64) throw new HttpError(400, 'bad-params')
    const known = await ctx.datasets()
    if (!known.has(dataset)) throw new HttpError(403, 'dataset-not-allowed')
  }

  const params = []
  let sql = LIST_SQL
  if (dataset) {
    params.push(dataset)
    sql += ` WHERE dataset = $${params.length}`
  }
  params.push(limit)
  sql += ` ORDER BY created_at DESC, id DESC LIMIT $${params.length}`

  const result = await queryRo(ctx.pools.ro, sql, params, { timeoutMs: 3000 })
  const documents = result.rows.map((row) => ({
    id: Number(row.id),
    dataset: row.dataset,
    title: row.title,
    ext: row.ext,
    mime: row.mime,
    sha256: row.sha256,
    bytes: Number(row.bytes),
    chars: Number(row.chars),
    chunkCount: Number(row.chunk_count),
    createdAt: iso(row.created_at),
  }))

  return {
    status: 200,
    body: { documents, total: result.rows.length > 0 ? Number(result.rows[0].total) : 0 },
  }
}

export async function deleteHandler(ctx) {
  const id = toInt(ctx.params?.id)
  if (id === null) throw new HttpError(400, 'bad-params')

  // 走 rw 池直接读表：视图看不到软删行，这里要判断「存在且未删」。
  const found = await queryRw(
    ctx.pools.rw,
    'SELECT id, dataset FROM doc WHERE id = $1 AND deleted_at IS NULL',
    [id],
    { timeoutMs: 3000 },
  )
  if (found.rows.length === 0) throw new HttpError(404, 'not-found')

  const dataset = found.rows[0].dataset
  const deletable = Array.isArray(ctx.env?.deletableDatasets) ? ctx.env.deletableDatasets : []
  if (!deletable.includes(dataset)) throw new HttpError(403, 'dataset-read-only')

  const updated = await queryRw(
    ctx.pools.rw,
    'UPDATE doc SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING deleted_at',
    [id],
    { timeoutMs: 3000 },
  )
  if (updated.rows.length === 0) throw new HttpError(404, 'not-found')

  return { status: 200, body: { id, deletedAt: iso(updated.rows[0].deleted_at) } }
}