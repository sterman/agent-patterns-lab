// server/lib/queries.mjs
//
// 命名查询注册表：`queryId → {args, sql}`。
//
// 这是 `/api/db/query` 的安全底座：**SQL 只来自本文件**，请求体只提供 `$n` 绑定值，
// 永远不做字符串拼接。`args` 同时是入参白名单——多给一个键就是 400，少给必填项也是 400。
import { HttpError } from './http.mjs'
import { queryRo } from '../db.mjs'

/**
 * 参数类型只有三种：
 *   int     必填正整数
 *   int?    可选正整数（缺省用 DEFAULTS 里的同名默认值）
 *   dataset 必填数据集名，且必须在库中已知数据集集合里（否则 403）
 */
export const NAMED_QUERIES = {
  'dataset-stats': {
    args: {},
    sql: 'SELECT dataset, docs, chunks, embedded, chars FROM v_dataset_stats ORDER BY dataset',
  },
  'documents-by-dataset': {
    args: { dataset: 'dataset', limit: 'int?' },
    sql: 'SELECT id, dataset, title, ext, chars, chunk_count FROM v_documents WHERE dataset = $1 ORDER BY created_at DESC, id LIMIT $2',
  },
  'chunks-by-doc': {
    args: { docId: 'int' },
    sql: 'SELECT chunk_id, chunk_no, chars, text FROM v_chunks WHERE doc_id = $1 ORDER BY chunk_no',
  },
  'recent-ingest-jobs': {
    args: { limit: 'int?' },
    sql: 'SELECT id, dataset, state, chunks, started_at FROM v_ingest_jobs LIMIT $1',
  },
}

/** 可选整型参数的默认值（键名与 args 内的参数名一致）。 */
export const PARAM_DEFAULTS = { limit: 20 }

const INT_MAX = 1_000_000_000

function parseDataset(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'bad-params')
  const name = value.trim()
  if (name === '' || name.length > 64) throw new HttpError(400, 'bad-params')
  return name
}

function parseIntParam(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw new HttpError(400, 'bad-params')
    if (value < 1 || value > INT_MAX) throw new HttpError(400, 'bad-params')
    return value
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim())
    if (!Number.isSafeInteger(n) || n < 1 || n > INT_MAX) throw new HttpError(400, 'bad-params')
    return n
  }
  throw new HttpError(400, 'bad-params')
}

/**
 * 校验并归一化入参，返回可直接喂 pg 的 `{sql, params}`。
 * @param {string} queryId
 * @param {Record<string, unknown>} params
 * @param {Set<string>} knownDatasets 库里已知的数据集
 */
export function buildQuery(queryId, params, knownDatasets) {
  const def = Object.hasOwn(NAMED_QUERIES, queryId) ? NAMED_QUERIES[queryId] : null
  if (!def) throw new HttpError(404, 'unknown-query')
  if (params === null || typeof params !== 'object' || Array.isArray(params)) {
    throw new HttpError(400, 'bad-params')
  }

  const allowed = Object.keys(def.args)
  for (const name of Object.keys(params)) {
    if (!allowed.includes(name)) throw new HttpError(400, 'bad-params')
  }

  // 按声明顺序绑定 $1..$n —— 顺序就是 SQL 里占位符的顺序，不能按传入键顺序。
  const values = []
  const used = {}
  for (const [name, type] of Object.entries(def.args)) {
    const raw = Object.hasOwn(params, name) ? params[name] : undefined
    const missing = raw === undefined || raw === null

    if (type === 'dataset') {
      if (missing) throw new HttpError(400, 'bad-params')
      const dataset = parseDataset(raw)
      if (!knownDatasets || !knownDatasets.has(dataset)) {
        throw new HttpError(403, 'dataset-not-allowed')
      }
      values.push(dataset)
      used[name] = dataset
      continue
    }

    const optional = type === 'int?'
    if (missing) {
      if (!optional) throw new HttpError(400, 'bad-params')
      const fallback = PARAM_DEFAULTS[name]
      if (fallback === undefined) throw new HttpError(400, 'bad-params')
      values.push(fallback)
      used[name] = fallback
      continue
    }
    const n = parseIntParam(raw)
    values.push(n)
    used[name] = n
  }

  return { sql: def.sql, params: values, args: used }
}

/** 已知数据集（视图是唯一的真源，不做任何本地常量表）。 */
export async function loadDatasets(ro) {
  const { rows } = await queryRo(ro, 'SELECT dataset FROM v_dataset_stats ORDER BY dataset')
  return new Set(rows.map((r) => r.dataset))
}

/**
 * 数据集集合的短 TTL 缓存（默认 60s）：检索/查询每次都校验 dataset，
 * 但没必要每次都打一次 v_dataset_stats。
 */
export function createDatasetCache({ ro, ttlMs = 60_000, now = () => Date.now() } = {}) {
  let value = null
  let at = 0
  let inflight = null

  const fresh = async () => {
    if (value && now() - at < ttlMs) return value
    if (inflight) return inflight
    inflight = loadDatasets(ro)
      .then((set) => {
        value = set
        at = now()
        return set
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }

  return {
    get: fresh,
    clear() {
      value = null
      at = 0
    },
  }
}