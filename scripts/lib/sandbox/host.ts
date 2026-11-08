// 门 4（docs/acceptance-gates.md §4）：node 侧的**可中断执行宿主**（最小实现）。
//
// 为什么需要它：`src/runtime/runner.ts` 的 `createRunner()` 是**同进程** setTimeout 兜底——
// 任务一旦同步阻塞（`for(;;){}` / `Atomics.wait`），主线程连事件循环都停了，定时器根本轮不上。
// 这里把任务挪进 `node:worker_threads` 的 Worker：计时在父线程，到点 `terminate()` 直接杀线程，
// 同步阻塞也拦得住（C1 / C2）。每次调用都是新 Worker，所以「坏了重建」天然成立（C3 / C4）。
//
// 本卡是**最小实现**，明确不做：内存上限、CPU 配额、权限隔离（fs/net 沙箱）、浏览器端 E2E。
// 也不新增依赖：`worker_threads` 是 Node stdlib。
//
// **为什么在 scripts/lib 而不是 src/**：门 7 `scope:no-server-runtime`
// （`tests/gate7-scope.test.ts`）的已签判据是「`src/**` 不 import 任何 node 内置模块
// （含 `worker_threads`）——运行期代码全是浏览器侧」。本文件是**只在 node 里跑**的宿主，
// 放进 `src/` 会把那条判据打红（实测见交付记录），且若被任何浏览器侧代码 import 就会把
// node 依赖拖进产物。放 `scripts/lib/`（本仓库 node 侧工具带）既不碰门 7，也不给浏览器图留后门。

import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

/** §4.2 的五个故障任务 + 一个正常任务（任务表在 tasks.mjs，worker 与变异实验共用）。 */
export type SandboxTask =
  | 'sandbox:ok'
  | 'sandbox:infinite-loop'
  | 'sandbox:sync-block'
  | 'sandbox:throws'
  | 'sandbox:never-resolves'
  | 'sandbox:emit-flood'

export type SandboxStatus = 'ok' | 'timeout' | 'error' | 'flood'
export type SandboxTerminatedBy = 'completed' | 'timeout' | 'error' | 'flood'

export interface SandboxOptions {
  /** 父线程侧的墙上预算，到点 terminate。默认 500ms。 */
  timeoutMs?: number
  /** 事件上限，父线程收到第 maxEvents 条即判 flood 并 terminate。默认 5。 */
  maxEvents?: number
}

export interface SandboxResult {
  task: string
  /** 判决：五类故障在返回值里可区分（不是「红了就算」）。 */
  status: SandboxStatus
  terminatedBy: SandboxTerminatedBy
  /** 父线程实际收到的事件条数（flood 时恰好等于 maxEvents）。 */
  events: number
  /** 1 = 任务交回的 Promise 一直没 settle（卡在 await）；0 = 没有挂起的 Promise。 */
  pending: number
  /** status='error' 时的错误文本（`sandbox:throws` 含 boom）。 */
  error?: string
  /** 从起 Worker 到判决的墙上时间。 */
  ms: number
  /** 这次 run 用掉的线程 id（每次调用都是新线程）。 */
  threadId: number
  /**
   * terminate() 兑现**且**线程确已退出。false = terminate 被拒或超宽限（异常路径），
   * 由 `settleWorker()` 兜底，保证判决照常 resolve 而不是挂死。
   */
  terminated: boolean
  /** terminate() 解出来的退出码（undefined = 没等到，属异常路径）。 */
  exitCode: number | undefined
}

const DEFAULT_TIMEOUT_MS = 500
const DEFAULT_MAX_EVENTS = 5
/** `settleWorker()` 的默认宽限：terminate 被拒 / 线程迟迟不退时最多再等这么久。 */
const DEFAULT_TERMINATE_GRACE_MS = 250

/** 进程内还活着的沙箱 worker。测试据此核验「不泄漏」。 */
const live = new Set<Worker>()

/** 进程内未终止的沙箱 worker 数（0 才算干净）。 */
export function liveSandboxWorkers(): number {
  return live.size
}

/** worker 实现文件的绝对路径（按路径加载，不经过 vite 转译，故实现是 `.mjs`）。 */
export function sandboxWorkerPath(): string {
  return fileURLToPath(new URL('./worker.mjs', import.meta.url))
}

/**
 * 等「terminate 的 Promise + exit 事件」，但**有界**：本函数一定会 resolve。
 *
 * 为什么不能直接 `Promise.all([w.terminate(), exited])`：`Promise.all` 是「要么全兑现、
 * 要么第一个拒绝」的短路语义 —— `terminate()` 一旦被拒，它就把整条链变成拒绝；而调用方
 * 拿到的是「永不 resolve 的判决 Promise」（若 reject 被吞）或者一个意外异常。两种情况都
 * 不该出现：判决函数必须无条件是「返回值」而不是「异常 / 挂起」。
 *
 * 语义：
 *   - terminate 兑现 **且** exit 到了 → `{ terminated: true, exitCode: <真退出码> }`（成功路径）
 *   - terminate 被拒 / exit 到了但 terminate 没兑现 / 超过 `graceMs` → `terminated: false`；
 *     `exitCode` 只在 exit **真的** resolve 过时给出（线程真退了就别谎报）
 *   - 超过 `graceMs`：不再等（宽限是有界的，不允许拿一个可能永不 settle 的 Promise 抵押阻塞）
 */
export async function settleWorker(
  w: { terminate(): Promise<number> },
  exited: Promise<number>,
  graceMs: number = DEFAULT_TERMINATE_GRACE_MS,
): Promise<{ terminated: boolean; exitCode: number | undefined }> {
  // allSettled：把「拒绝」降级成数据，不会漏成 unhandled rejection。
  const both = Promise.allSettled([w.terminate(), exited]).then(([terminated, exit]) => ({
    terminated: terminated.status === 'fulfilled' && exit.status === 'fulfilled',
    exitCode: exit.status === 'fulfilled' ? exit.value : undefined,
  }))

  // allSettled 只解决「拒绝」，不解决「永不 settle」：还得再加一个有界等待。
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<null>((res) => {
    timer = setTimeout(() => res(null), graceMs)
  })
  try {
    const outcome = await Promise.race([both, deadline])
    return outcome ?? { terminated: false, exitCode: undefined }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * 在一个新 Worker 里跑一个任务，返回判决对象。返回前 worker 一定已终止。
 *
 * 判别器（父侧唯一的判据来源）：
 *   - 收到第 maxEvents 条事件 → flood（上限先于超时）
 *   - 计时器先到 → timeout（再看 events / pending 区分忙循环、同步阻塞、卡在 await）
 *   - 收到 error 消息 → error
 *   - 收到 done 消息 → ok
 */
export async function runInSandbox(taskName: SandboxTask | string, opts: SandboxOptions = {}): Promise<SandboxResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxEvents = opts.maxEvents ?? DEFAULT_MAX_EVENTS
  const startedAt = performance.now()

  const worker = new Worker(sandboxWorkerPath(), { workerData: { taskName } })
  live.add(worker)
  const threadId = worker.threadId
  // 台账跟着「线程真的退出」走（exit 事件），不跟着某条代码路径走：
  // 没终止的 worker 永远不会从台账里消失 —— 这样 liveSandboxWorkers() 才是泄漏的判据，
  // 而不是「某行 terminate 被删了就会露馅」的自证。
  const exited = new Promise<number>((res) => {
    worker.once('exit', (code: number) => {
      live.delete(worker)
      res(code)
    })
  })

  let events = 0
  let pending = 0

  return new Promise<SandboxResult>((resolve) => {
    let settled = false

    const finish = (status: SandboxStatus, terminatedBy: SandboxTerminatedBy, extra: { error?: string } = {}) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // 判决之后不再听任何消息：terminate 期间可能有在途消息（尤其是 flood）。
      // （监听器里都有 settled 判据，故不在这里摘除监听 —— 摘掉会连台账的 exit 监听一起摘。）
      //
      // 返回前等 terminate() 且等到 exit 事件：exitCode 是「线程真的没了」的可核验证据。
      // 交给 settleWorker()：terminate 被拒 / 线程迟迟不退也必须收敛成返回值，不许挂死。
      void settleWorker(worker, exited).then(({ terminated, exitCode }) => {
        resolve({
          task: taskName,
          status,
          terminatedBy,
          events,
          pending,
          ms: Math.round(performance.now() - startedAt),
          threadId,
          terminated,
          exitCode,
          ...extra,
        })
      })
    }

    const timer = setTimeout(() => finish('timeout', 'timeout'), timeoutMs)

    worker.on('message', (m: { kind?: string; n?: number; events?: number; message?: string }) => {
      if (settled) return
      switch (m.kind) {
        case 'event':
          events = m.n ?? events + 1
          // 上限是父侧的判据：够数立刻 terminate，不多收一条。
          if (events >= maxEvents) finish('flood', 'flood')
          break
        case 'pending':
          pending = 1
          break
        case 'done':
          events = m.events ?? events
          finish('ok', 'completed')
          break
        case 'error':
          finish('error', 'error', { error: m.message })
          break
        default:
          break
      }
    })

    // worker 自身崩溃（未捕获异常 / 加载失败）：也收敛成 error，不把异常抛给调用方。
    worker.on('error', (err: Error) => finish('error', 'error', { error: err?.message ?? String(err) }))
    worker.on('exit', (code: number) => {
      if (!settled) finish('error', 'error', { error: `worker exited before verdict (code ${code})` })
    })
  })
}