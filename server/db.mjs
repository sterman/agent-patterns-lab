// server/db.mjs
//
// 两个连接池（ro / rw）+ 超时包装 + 错误分类。
//
// 为什么两池：`ap_lab_ro` 只有视图 SELECT（且 `default_transaction_read_only=on`、
// statement_timeout=3s），演示查询一律走它；`ap_lab_rw` 只给软删与作业回读取用。
// 池很小（max 4）：这是演示后端，不是数据服务。
import pg from 'pg'

/** 超时是**我们**这边的判定（连接池挂住时 pg 自己不报错），所以单独一个 Error 类型。 */
export class DbTimeoutError extends Error {
  constructor(timeoutMs) {
    super('db-timeout')
    this.name = 'DbTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

/**
 * @param {{ro: object, rw: object}} env readEnv() 的返回
 * @returns {{ro: pg.Pool, rw: pg.Pool}}
 */
export function createPools(env) {
  const make = (cfg) =>
    new pg.Pool({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      max: 4,
      connectionTimeoutMillis: 2000,
      idleTimeoutMillis: 10_000,
    })
  return { ro: make(env.ro), rw: make(env.rw) }
}

function withDbDeadline(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new DbTimeoutError(timeoutMs)), timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

function normalize(res) {
  return { rows: res.rows ?? [], rowCount: res.rowCount ?? (res.rows ?? []).length }
}

/**
 * 只读查询（走 ro 池）。超时抛 DbTimeoutError —— 由 classifyPgError 归成 'pg-timeout'。
 * @param {pg.Pool} ro
 * @param {string} sql 只允许来自 lib/queries.mjs 的注册表
 * @param {unknown[]} params `$n` 绑定值
 * @param {{timeoutMs?: number}} [opts]
 */
export async function queryRo(ro, sql, params = [], { timeoutMs = 3000 } = {}) {
  return normalize(await withDbDeadline(ro.query(sql, params), timeoutMs))
}

/** 写侧查询（走 rw 池）：软删、作业回读。参数只做 `$n` 绑定。 */
export async function queryRw(rw, sql, params = [], { timeoutMs = 10_000 } = {}) {
  return normalize(await withDbDeadline(rw.query(sql, params), timeoutMs))
}

const PG_DOWN_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
])

// 连接池自己的超时信息里没有 code，只能看文案（pg 8 的原文见下）。
const CONNECT_TIMEOUT_RE = /timeout exceeded when trying to connect|connection timeout|Connection terminated due to connection timeout/i

/**
 * 把任意异常归类成四个稳定类别，供上层映射状态码。
 * @returns {'read-only-violation'|'pg-timeout'|'pg-down'|'pg-error'}
 */
export function classifyPgError(err) {
  if (!err) return 'pg-error'
  if (err instanceof DbTimeoutError) return 'pg-timeout'

  const code = typeof err.code === 'string' ? err.code : ''
  if (code === '25006' || code === '42501') return 'read-only-violation'
  if (code === '57014') return 'pg-timeout'
  if (PG_DOWN_CODES.has(code)) return 'pg-down'

  const message = typeof err.message === 'string' ? err.message : ''
  if (CONNECT_TIMEOUT_RE.test(message)) return 'pg-down'
  return 'pg-error'
}

/** 关池。关不掉的池不该拖住进程退出，所以用 allSettled 吞掉错误。 */
export async function closePools(pools) {
  if (!pools) return
  await Promise.allSettled([pools.ro?.end?.() ?? null, pools.rw?.end?.() ?? null])
}