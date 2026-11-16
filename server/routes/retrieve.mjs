// server/routes/retrieve.mjs
//
// `POST /api/retrieve`：语义检索，**两段式**。
//
// 为什么要两段：`v_chunk_vectors` 是单表视图，`ORDER BY vec <=> $1 LIMIT k` 才吃得上 HNSW；
// 一旦 join 了 chunk/doc（过滤 dataset、取正文），规划器展开视图后索引就用不上，
// 会退化成全表顺序扫描 + 精确排序。所以：
//   ① 先在 v_chunk_vectors 出 chunk_id（走索引）
//   ② 再用 v_chunks 按 chunk_id 取正文并**保持 ① 的顺序**
// 给 dataset 时在第 ② 步过滤，并把 ① 的 LIMIT 放宽（回填到 k），保证不返回跨数据集的块。
import { HttpError, readJson, toInt } from '../lib/http.mjs'
import { queryRo } from '../db.mjs'

const SEGMENTS = ['api', 'retrieve']
export const RETRIEVE_PATH = '/' + SEGMENTS.join('/')

const MAX_BODY_BYTES = 64 * 1024
const MAX_QUERY_CHARS = 500
const DEFAULT_K = 5
const MAX_K = 20
// 带 dataset 过滤时的候选放大倍数与下限：过滤掉跨数据集的块后仍要凑够 k 条。
const OVERFETCH_FACTOR = 8
const OVERFETCH_MIN = 40
const OVERFETCH_CAP = 200

const VECTOR_SQL = `
SELECT chunk_id, vec <=> $1::vector AS dist
FROM v_chunk_vectors
ORDER BY vec <=> $1::vector
LIMIT $2`

const CHUNK_SQL = `
SELECT chunk_id, doc_id, dataset, title, chunk_no, chars, text
FROM v_chunks
WHERE chunk_id = ANY($1::bigint[])`

/** 向量以文本字面量绑定，再在 SQL 里 `::vector` 转型（pg 驱动不认识 vector 类型）。 */
function vectorLiteral(vector) {
  return `[${vector.map((value) => (Number(value) || 0).toFixed(6)).join(',')}]`
}

export async function handler(ctx) {
  const body = await readJson(ctx.req, { maxBytes: MAX_BODY_BYTES })

  const rawQuery = typeof body.query === 'string' ? body.query.trim() : ''
  if (rawQuery.length < 1 || rawQuery.length > MAX_QUERY_CHARS) throw new HttpError(400, 'bad-request')

  let k = DEFAULT_K
  if (body.k !== undefined && body.k !== null) {
    const parsed = toInt(body.k)
    if (parsed === null || parsed < 1 || parsed > MAX_K) throw new HttpError(400, 'bad-request')
    k = parsed
  }

  let dataset = null
  if (body.dataset !== undefined && body.dataset !== null) {
    if (typeof body.dataset !== 'string') throw new HttpError(400, 'bad-request')
    dataset = body.dataset.trim()
    if (dataset === '' || dataset.length > 64) throw new HttpError(400, 'bad-request')
  }

  // 数据集白名单：只认库中已知的数据集（缓存 60s），避免把拼错的名字当成「查无结果」。
  if (dataset) {
    const known = await ctx.datasets()
    if (!known.has(dataset)) throw new HttpError(403, 'dataset-not-allowed')
  }

  const vector = await ctx.embed.query(rawQuery)
  const literal = vectorLiteral(vector)
  const fetchN = dataset ? Math.min(OVERFETCH_CAP, Math.max(k * OVERFETCH_FACTOR, OVERFETCH_MIN)) : k

  const stage1 = await queryRo(ctx.pools.ro, VECTOR_SQL, [literal, fetchN], { timeoutMs: 3000 })
  if (stage1.rows.length === 0) return { status: 200, body: { chunks: [] } }

  const ids = stage1.rows.map((row) => String(row.chunk_id))
  const stage2 = await queryRo(ctx.pools.ro, CHUNK_SQL, [ids], { timeoutMs: 3000 })
  const byId = new Map(stage2.rows.map((row) => [String(row.chunk_id), row]))

  const chunks = []
  for (const hit of stage1.rows) {
    const row = byId.get(String(hit.chunk_id))
    if (!row) continue
    if (dataset && row.dataset !== dataset) continue
    chunks.push({
      chunkId: Number(row.chunk_id),
      docId: Number(row.doc_id),
      dataset: row.dataset,
      title: row.title,
      chunkNo: row.chunk_no,
      chars: row.chars,
      text: row.text,
      // cosine 距离 → 相似度，保留 4 位小数
      score: Number((1 - Number(hit.dist)).toFixed(4)),
    })
    if (chunks.length >= k) break
  }

  return { status: 200, body: { chunks } }
}