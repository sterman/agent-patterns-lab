// scripts/db/pg.mjs
//
// psql 适配层。仓库**不引入 `pg` 客户端依赖**：门 7 的 `scope:deps-allowlist` 断言
// `dependencies` 集合严格等于白名单，数据脚本自己加包会让门直接红（deps 由 K6 统一改）。
// 所以数据脚本一律通过 psql 客户端执行 SQL，本模块只负责「找到 psql」和「把 SQL 喂进去」。
//
// 载体解析顺序：`AP_LAB_PSQL` 环境变量 → PATH 上的 `psql` → `docker exec -i <容器> psql`。
// 本机（aston-ser6max）没有 psql 客户端，PG 跑在容器 ser-postgres-17 里，走第三条。
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export const DB = process.env.AP_LAB_DB || 'ap_lab'
export const ADMIN_USER = process.env.AP_LAB_PG_ADMIN || 'admin'
export const RW_USER = process.env.AP_LAB_RW_USER || 'ap_lab_rw'
export const RO_USER = process.env.AP_LAB_RO_USER || 'ap_lab_ro'
export const PG_CONTAINER = process.env.AP_LAB_PG_CONTAINER || 'ser-postgres-17'

// -X 不读 psqlrc；-q 静音；-t -A -F $'\t' 输出裸制表符分隔；ON_ERROR_STOP 让首个错误即非零退出。
const PSQL_FLAGS = ['-X', '-q', '-t', '-A', '-F', '\t', '-v', 'ON_ERROR_STOP=1']

export class PsqlError extends Error {
  constructor(message, { sqlstate = null, stderr = '', sql = '' } = {}) {
    super(message)
    this.name = 'PsqlError'
    this.sqlstate = sqlstate
    this.stderr = stderr
    this.sql = sql
  }
}

function commandExists(bin) {
  return spawnSync('sh', ['-c', `command -v ${bin} >/dev/null 2>&1`]).status === 0
}

let planCache = null

/** 解析 psql 载体；结果进程内缓存（同一 run 里不重复探测）。 */
export function psqlPlan() {
  if (planCache) return planCache
  const custom = process.env.AP_LAB_PSQL?.trim()
  if (custom) {
    const [cmd, ...base] = custom.split(/\s+/)
    planCache = { cmd, base, where: 'AP_LAB_PSQL' }
    return planCache
  }
  if (commandExists('psql')) {
    planCache = { cmd: 'psql', base: [], where: 'PATH' }
    return planCache
  }
  if (commandExists('docker')) {
    const probe = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', PG_CONTAINER], { encoding: 'utf8' })
    if (probe.status === 0 && probe.stdout.trim() === 'true') {
      planCache = { cmd: 'docker', base: ['exec', '-i', PG_CONTAINER, 'psql'], where: `docker:${PG_CONTAINER}` }
      return planCache
    }
  }
  throw new Error(
    '找不到可用的 psql：装 postgresql-client，或设 AP_LAB_PSQL="docker exec -i <容器> psql"，或设 AP_LAB_PG_CONTAINER 指向运行中的 PG 容器',
  )
}

function spawn(sql, { db = DB, user = ADMIN_USER, vars = {} } = {}) {
  const plan = psqlPlan()
  const args = [...plan.base, ...PSQL_FLAGS, '-U', user, '-d', db]
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`)
  // \set VERBOSITY verbose：错误行带 SQLSTATE（形如 `ERROR:  42501: ...`），只读验收要贴它。
  return spawnSync(plan.cmd, args, {
    input: `\\set VERBOSITY verbose\n${sql}`,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env },
  })
}

function toError(res, plan, sql) {
  const stderr = res.stderr ?? ''
  // verbose 档的格式：`ERROR:  42501: permission denied for table doc`
  const m = stderr.match(/ERROR:\s+([0-9A-Z]{5}):/)
  const mark = m ? ` SQLSTATE=${m[1]}` : ''
  return new PsqlError(`SQL 执行失败（${plan.where}）${mark}\n${stderr.trim()}`, {
    sqlstate: m?.[1] ?? null,
    stderr,
    sql,
  })
}

/** 执行 SQL，非零退出即抛 PsqlError（带 sqlstate）。 */
export function runSql(sql, opts = {}) {
  const plan = psqlPlan()
  const res = spawn(sql, opts)
  if (res.error) throw new PsqlError(`psql 启动失败（${plan.where}）：${res.error.message}`, { sql })
  if (res.status !== 0) throw toError(res, plan, sql)
  return res.stdout ?? ''
}

/** 执行但**不抛错**：只读角色下必须失败的语句用它（返回 {ok, sqlstate, stderr}）。 */
export function runSqlExpectFailure(sql, opts = {}) {
  const plan = psqlPlan()
  const res = spawn(sql, opts)
  if (res.error) return { ok: false, sqlstate: null, stderr: res.error.message, status: null }
  const failed = res.status !== 0
  const m = (res.stderr ?? '').match(/ERROR:\s+([0-9A-Z]{5}):/)
  return { ok: !failed, sqlstate: m?.[1] ?? null, stderr: (res.stderr ?? '').trim(), status: res.status }
}

/** 取矩阵（每行拆成列）。SQL 里的列值不要含制表符/换行。 */
export function queryRows(sql, opts = {}) {
  return runSql(sql, opts)
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => line.split('\t'))
}

/** 取一行一列（无行返回 null）。 */
export function queryScalar(sql, opts = {}) {
  const rows = queryRows(sql, opts)
  return rows.length > 0 ? rows[0][0] : null
}

/** 取一行（无行返回 null）。 */
export function queryOne(sql, opts = {}) {
  const rows = queryRows(sql, opts)
  return rows.length > 0 ? rows[0] : null
}

/** 执行一个 .sql 文件（整份送进同一个 psql 会话，语句间不共享事务，除非文件自己 BEGIN）。 */
export function runFile(file, opts = {}) {
  return runSql(readFileSync(file, 'utf8'), opts)
}

/** 字符串字面量（单引号转义）。只用于脚本内部拼 SQL，输入都是本机可信数据。 */
export function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/** 标识符（双引号转义 + 形状校验）。 */
export function sqlIdent(name) {
  const s = String(name)
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw new Error(`非法标识符：${s}`)
  return `"${s}"`
}