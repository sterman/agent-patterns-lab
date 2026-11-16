// server/routes/kg.mjs
//
// `GET /api/kg/neighbors?nodeId=1&depth=1`：以 nodeId 为起点做无向邻域展开。
//
// 一个查询搞定（递归 CTE + json_agg），避免「先查邻居 id 再回查节点/边」的多次往返：
//   walk  = 从起点出发按边（无向）最多走 depth 步
//   nodes = walk 覆盖的节点
//   edges = 两端都在 walk 里的边（跨出邻域的边不返回，否则图上会出现悬空端点）
// 空图（本库现在 kg_node 就是 0 行）返回两个空数组，仍是 200 —— 「没数据」不是错误。
import { HttpError, toInt } from '../lib/http.mjs'
import { queryRo } from '../db.mjs'

const SEGMENTS = ['api', 'kg', 'neighbors']
export const NEIGHBORS_PATH = '/' + SEGMENTS.join('/')

const MAX_DEPTH = 2

const NEIGHBORS_SQL = `
WITH RECURSIVE walk(id, dist) AS (
  SELECT $1::bigint, 0
  UNION
  SELECT CASE WHEN e.src_id = w.id THEN e.dst_id ELSE e.src_id END, w.dist + 1
  FROM v_kg_edges e
  JOIN walk w ON w.id IN (e.src_id, e.dst_id)
  WHERE w.dist < $2
)
SELECT
  (SELECT coalesce(json_agg(json_build_object(
             'id', n.id, 'dataset', n.dataset, 'nodeKey', n.node_key,
             'label', n.label, 'kind', n.kind) ORDER BY n.id), '[]'::json)
     FROM (SELECT id, dataset, node_key, label, kind FROM v_kg_nodes WHERE id IN (SELECT id FROM walk)) n) AS nodes,
  (SELECT coalesce(json_agg(json_build_object(
             'id', e.id, 'srcId', e.src_id, 'dstId', e.dst_id,
             'rel', e.rel, 'weight', e.weight) ORDER BY e.id), '[]'::json)
     FROM (SELECT id, src_id, dst_id, rel, weight FROM v_kg_edges
            WHERE src_id IN (SELECT id FROM walk) AND dst_id IN (SELECT id FROM walk)) e) AS edges`

export async function handler(ctx) {
  const nodeId = toInt(ctx.query.get('nodeId'))
  if (nodeId === null || nodeId < 1) throw new HttpError(400, 'bad-params')

  let depth = 1
  const rawDepth = ctx.query.get('depth')
  if (rawDepth !== null && rawDepth !== '') {
    const parsed = toInt(rawDepth)
    if (parsed === null || parsed < 1 || parsed > MAX_DEPTH) throw new HttpError(400, 'bad-params')
    depth = parsed
  }

  const result = await queryRo(ctx.pools.ro, NEIGHBORS_SQL, [nodeId, depth], { timeoutMs: 3000 })
  const row = result.rows[0] ?? { nodes: [], edges: [] }

  return { status: 200, body: { nodes: row.nodes ?? [], edges: row.edges ?? [] } }
}