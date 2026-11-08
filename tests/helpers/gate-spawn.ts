// 门 6 CLI 的统一子进程封装：tests/ 里唯一允许出现 `spawnSync` 的地方。
//
// 为什么需要它（t_b9e695c3）：这些端到端用例每条都串 1–3 次真 CLI（单次空载 0.74s、
// 21 文件满载最差约 3.6s）。没有自身上限时，子进程真挂住只能耗到 vitest 的用例预算，
// 而且看不到 `status` / `signal` / `error.code`，排查又得从「猜」开始。
//
// 30s 的依据：满载实测最差约 3.6s 的 8 倍余量。真挂住时 spawnSync 会杀掉子进程
// （`status=null`、`signal='SIGTERM'`），用例照常红在原有断言上，诊断随失败消息输出。
//
// 返回对象同时保留两套字段名：`code` / `out` / `err` 是本 helper 的接口；
// `status` / `stdout` / `stderr` 是 spawnSync 的旧名，保留是为了让既有断言（读
// `r.status` / `r.stdout`）逐字不动 —— 本卡只加上限与诊断，不改任何判据。
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

/** 子进程上限（毫秒）。单次门 6 满载最差约 3.6s，这里留 8 倍余量。 */
export const GATE_SPAWN_TIMEOUT_MS = 30_000

/** 本仓门 6 CLI 的默认路径（调用方要测副本仓时用 `script` 覆盖）。 */
const DEFAULT_SCRIPT = resolve(import.meta.dirname, '../..', 'scripts/verify-docs.mjs')

export type GateSpawnOptions = {
  /** 被测 CLI 的绝对路径；默认本仓 `scripts/verify-docs.mjs`。 */
  script?: string
  /** 子进程工作目录；不传则继承本进程。 */
  cwd?: string
  /** 子进程环境变量；不传则继承本进程。 */
  env?: NodeJS.ProcessEnv
  /** 覆盖上限，仅供反证实验（把上限调到 1ms 看红）；默认 {@link GATE_SPAWN_TIMEOUT_MS}。 */
  timeoutMs?: number
}

export type GateRun = {
  /** 退出码；被信号杀掉或没跑起来时为 null。 */
  code: number | null
  /** 子进程 stdout（不含诊断）。 */
  out: string
  /** 子进程 stderr + 末尾一行 `[gate-diag] …`。 */
  err: string
  /** 兼容 spawnSync 旧名，恒等于 `code`。 */
  status: number | null
  /** 兼容 spawnSync 旧名，恒等于 `out`。 */
  stdout: string
  /** 兼容 spawnSync 旧名，恒等于 `err`。 */
  stderr: string
}

/** 从 `error` 字段取诊断片段：没有 error 时给 `null`，字段形态保持稳定好 grep。 */
const errorPart = (error: unknown): string => {
  const e = error as NodeJS.ErrnoException | undefined
  const code = e?.code ?? 'null'
  return ` error.code=${code}${e?.message ? ` error.message=${e.message}` : ''}`
}

/**
 * 跑一次门 6 CLI：带 30s 上限，并在 `err` 末尾附一行诊断。
 *
 * @param args 传给 CLI 的参数（不含 node / 脚本路径）
 * @param opts 脚本路径、工作目录、环境变量、上限覆盖
 */
export function gateSpawn(args: string[], opts: GateSpawnOptions = {}): GateRun {
  const { script = DEFAULT_SCRIPT, cwd, env, timeoutMs = GATE_SPAWN_TIMEOUT_MS } = opts
  const started = Date.now()
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGTERM',
  })
  // 诊断（不改判据）：子进程为什么没给出退出码必须能在失败消息里看见 ——
  // status=null 时 signal/error.code 才是真因（被信号杀？EAGAIN？还是压根没跑起来）。
  const diag = `\n[gate-diag] status=${r.status} signal=${r.signal}${errorPart(r.error)} elapsedMs=${
    Date.now() - started
  }`
  const out = r.stdout ?? ''
  const err = (r.stderr ?? '') + diag
  return { code: r.status, out, err, status: r.status, stdout: out, stderr: err }
}