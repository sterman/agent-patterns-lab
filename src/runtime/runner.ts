// 主线程侧：超时即 terminate 并重建 worker，页面永不因用户代码卡死。
// 两种宿主各持自己的 worker：手写页（47 KB）与框架页（含 langgraph）互不拖累。
//
// 超时值按 provider 派生（v6 C4-fix，K2 把 live 档因子 4 → 8）：
//   mock 档 = MOCK_TIMEOUT_MS（5s）—— 老行为，快照/门 2b/手工基线都不受影响；
//   live 档 = demo.config.json 的 `timeoutMs`（单步上限）× LIVE_PAGE_TIMEOUT_FACTOR（整页）。
//
// 为什么实现成「整页上限」而不是「每次 llm 调用重置空闲计时器」：
//   计时器在主线程，而 llm 调用发生在 worker 内部。要按调用重置，就得先加一条
//   worker→main 的进度通道（新消息协议 + terminate 竞态 + 一整套新测试面）；收益只是把
//   6 次串行调用的页（durable-run / hitl）从 240s 最坏情形放宽。单步另有硬上限：provider 侧
//   `AbortSignal.timeout(timeoutMs)`。两个上限叠加 = 单步挂不过 timeoutMs，整页挂不过 timeoutMs × 8。
//
// 为什么因子是 8 而不是 4（K2 决策，评估 §A1 选项 (i)）：
//   最长页是 6 次**串行**调用，6 × 30s = 180s；因子 4 给出 120s < 180s —— 真模型慢时整页计时器
//   会先杀、报「执行超时」，而单步 AbortSignal 全程没错，症状指向错误的原因。8 × 30s = 240s
//   留出 33% 余量。它是一条集中常量，改一行即可，且写死断言钉住（tests/runtime-multifile.test.ts）。
import type { DemoConfig } from '../config'
import type { WorkerRequest } from './core'
import type { Trace } from './schema'

/** mock 档的整页上限：是为确定性 mock 设计的老值，也是缺配置（纯静态部署）时的基准档。 */
export const MOCK_TIMEOUT_MS = 5_000

/**
 * live 档整页上限 = 单步上限 × 这个倍数。
 *
 * 最长的一页是 6 次**串行**调用（durable-run / hitl）：6 × 30s = 180s，因子必须 > 6 才不误杀。
 * 原值 4（= 120s）在真模型慢时会把整页判成「执行超时」，而单步 AbortSignal 全程没错 —— 症状指向错误原因。
 * 现值 8 → 30s × 8 = 240s（余量 33%）。改这个数 = 改 live 档的整页预算，
 * 测试里有写死断言钉住（tests/runtime-multifile.test.ts）。
 */
export const LIVE_PAGE_TIMEOUT_FACTOR = 8

/**
 * 由配置派生整页上限。mock 档恒 5s（与 provider 无关地收紧，快速失败）；
 * live 档按 `timeoutMs` 放大 —— 真实模型每步 2.8–4.3s，5s 上限必然把整页判成 timeout。
 */
export function runnerTimeoutMs(config: Pick<DemoConfig, 'provider' | 'timeoutMs'>): number {
  return config.provider === 'live' ? config.timeoutMs * LIVE_PAGE_TIMEOUT_FACTOR : MOCK_TIMEOUT_MS
}

/**
 * 超时文案带**实际**上限（旧实现写死「5s」，live 档 120s 也报 5s）。
 * 5s / 120s 这类整秒值不带小数点，其余保留一位 —— 计数单位必须与页面显示的一致。
 */
export function timeoutMessage(ms: number): string {
  const sec = ms % 1000 === 0 ? String(ms / 1000) : (ms / 1000).toFixed(1)
  return `执行超时（${sec}s），worker 已终止并重建`
}

/**
 * run() 吃两种源码形态：
 *   · `string` —— 单文件（K2 之前的老调用方式；App.vue 与一批老测试仍在用）；
 *   · `{ files, entry }` —— 多文件（K3 起 App.vue 传栈的 `files` + `entry`）。
 *
 * 两者投递到 worker 的字段不同（`code` vs `files` + `entry`），worker 侧原样透传给 `execute`。
 */
export type RunSource = string | { files: Record<string, string>; entry: string }

export interface Runner {
  run(source: RunSource, fixtureKey?: string, tone?: 'ok' | 'fail', framework?: boolean): Promise<Trace>
  dispose(): void
}

type Kind = 'hand' | 'framework'

/**
 * Runner 眼里的 worker 只这三件事：投递、终止、两个回调。
 * 单独抽成接口是为了让「超时计时器」能在 node 测试里被验（注入假 Worker，配 fake timer，不真等 5s）。
 */
export interface RunnerWorker {
  postMessage(message: unknown): void
  terminate(): void
  onmessage: ((e: MessageEvent) => void) | null
  onerror: ((e: unknown) => void) | null
}

export interface RunnerDeps {
  /** 测试注入点；浏览器里缺省按 kind 起真 Worker（两条独立 chunk）。 */
  boot?: (kind: Kind) => RunnerWorker
}

function browserBoot(kind: Kind): RunnerWorker {
  return (
    kind === 'framework'
      ? new Worker(new URL('./worker-framework.ts', import.meta.url), { type: 'module' })
      : new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  ) as unknown as RunnerWorker
}

export function createRunner(
  // 数字 = 固定上限；函数 = **每次 run 求值**（配置是异步读到的，调度器不能把它钉死在启动那一刻）。
  timeoutMs: number | (() => number) = MOCK_TIMEOUT_MS,
  deps: RunnerDeps = {},
): Runner {
  const boot = deps.boot ?? browserBoot
  const workers: Record<Kind, RunnerWorker | null> = { hand: null, framework: null }
  let seq = 0

  function stub(runId: number, terminatedBy: 'timeout' | 'error', timeoutMs?: number): Trace {
    return {
      runId,
      events: [
        { type: 'run.start', runId },
        { type: 'note', text: `terminated: ${terminatedBy}` },
        { type: 'run.end', terminatedBy },
      ],
      terminatedBy,
      // 终局桩没有 provider 参与，消息域为空数组（不是 undefined）：UI 侧不必区分「没有消息」与「字段缺失」。
      messages: [],
      // 超时桩带上**主线程真正用的**上限：页面据此显示秒数，不靠再算一遍（算两遍就会漂）。
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }
  }

  return {
    run(source: RunSource, fixtureKey?: string, tone?: 'ok' | 'fail', framework?: boolean): Promise<Trace> {
      seq += 1
      const runId = seq
      const kind: Kind = framework ? 'framework' : 'hand'
      const limitMs = typeof timeoutMs === 'function' ? timeoutMs() : timeoutMs
      const w = (workers[kind] ??= boot(kind))
      // 运行中编辑不得影响在飞的 run：克隆发生在**投递之前**，且是本次调用内的同步快照。
      // 之后调用方再改自己手上的 `files[...]`，worker 收到的仍是这一份 —— postMessage 的
      // 序列化时机由浏览器实现决定，靠它当「快照」是把语义押在实现细节上。
      const payload: WorkerRequest =
        typeof source === 'string'
          ? { code: source, runId, fixtureKey, tone }
          : { files: structuredClone(source.files), entry: source.entry, runId, fixtureKey, tone }
      return new Promise<Trace>((resolve) => {
        const timer = setTimeout(() => {
          w.terminate()
          workers[kind] = null
          resolve(stub(runId, 'timeout', limitMs))
        }, limitMs)
        w.onmessage = (e: MessageEvent) => {
          clearTimeout(timer)
          resolve(e.data as Trace)
        }
        w.onerror = () => {
          clearTimeout(timer)
          w.terminate()
          workers[kind] = null
          resolve(stub(runId, 'error'))
        }
        w.postMessage(payload)
      })
    },
    dispose() {
      workers.hand?.terminate()
      workers.framework?.terminate()
      workers.hand = null
      workers.framework = null
    },
  }
}