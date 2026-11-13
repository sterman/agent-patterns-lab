// 浏览器沙箱与 node 测试共用同一份执行核心：转译 + 注入 ctx + 收事件。
import { transform } from 'sucrase'
import { toMessages } from './messages'
import {
  BUDGET_RULE,
  MAX_STEPS,
  PROJECTIONS,
  type Declared,
  type Emit,
  type Ev,
  type MessageRecord,
  type TerminatedBy,
  type Trace,
} from './schema'

export { validate, MAX_STEPS, BUDGET_RULE, TERMINATORS, PROJECTIONS, validateMessages, MESSAGE_ROLES } from './schema'
export { toMessages, serializeMessages } from './messages'
export type { Declared, Ev, TerminatedBy, Trace, Msg, MessageRecord, Recorder, Role, ToolCall } from './schema'

export const DEFAULT_NOW = 1700000000000
export const DEFAULT_SEED = 42

// 语义变更（必须写进每页 doc）：用户代码里的 Date / Math / performance 是注入物。
// 用真 Date 子类而不是普通对象：new Date()、Date.parse、Date.UTC、instanceof 全部照常工作，
// 只把「读当前时刻」这一点换成注入值——否则正常代码会以 TypeError 的形式假红。
function fakeDate(now: number): DateConstructor {
  return class FakeDate extends Date {
    constructor(...args: unknown[]) {
      super(...(args.length ? (args as []) : [now]))
    }
    static now(): number {
      return now
    }
  } as unknown as DateConstructor
}

// 固定种子线性同余：同 seed 同序列，跨 seed 必然不同 → 差分门能咬住。
function fakeMath(seed: number): Math {
  let s = seed >>> 0
  const m = Object.create(Math) as Math & { random: () => number }
  m.random = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  return m
}

const fakePerformance = { now: () => 0, timeOrigin: 0 } as unknown as Performance

export function transpile(src: string): string {
  return transform(src, { transforms: ['typescript', 'imports'] }).code
}

export async function execute(opts: {
  code: string
  runId?: number
  createContext: (emit: Emit) => Record<string, unknown>
  now?: number
  seed?: number
  maxSteps?: number
  // 允许页面 import 的模块白名单：只有名字在这里的 id 能拿到，其余 require 直接抛错。
  // 框架页用它注入 @langchain/langgraph（浏览器侧是动态 import 出来的独立 chunk）。
  modules?: Record<string, unknown>
}): Promise<Trace> {
  const runId = opts.runId ?? 1
  const limit = opts.maxSteps ?? MAX_STEPS
  const fakeNow = opts.now ?? DEFAULT_NOW
  const seed = opts.seed ?? DEFAULT_SEED
  const events: Ev[] = []
  const projectionTypes = new Set(PROJECTIONS)
  // 用户步数：只数经过 emit 的事件（投影事件不占预算，§1.3）。run.start 与旧口径一样占一格。
  let steps = 0
  // 消息域：seq 由 runtime 分配（页面拿不到分配权），保证「稠密且与事件顺序一致」。
  let msgSeq = 0
  let snapSeq = 0
  const memoryKeys = new Set<string>()
  // §1.1 schema:budget-exhaustion-typed：预算耗尽必须留类型化证据，且只留一条。
  // 用标志位而不是「反正 throw 一次」——页面若把 emit 包在 try/catch 里继续跑，
  // 每次再 emit 都会重新走到这里，没有标志位就会重复记账。
  let budgetBlocked = false
  // ---- loop 归属（v6 C2c）：唯一注入点 ----
  // 为什么注入在**通道端点**（emit 与 emit.record）而不是每个 record 调用点：
  //   record 的调用点分散在 provider 里（mock 的 llm 一处、tool 一处、human 两处、live provider 两处…），
  //   逐处手写「当前 agent / loopId」必然漏写一处，而漏一处就是同一条消息流里有的带归属、有的不带 ——
  //   契约的成对判据会把它抓成红，视图会把漏的那条错归到顶层。端点在所有调用点的**下游且唯一**，
  //   页面与 provider 都不需要知道 loop 这回事（scenario.ts 零改动）。
  // 语义：agent = 当前 loop 的 owner（顶层主 loop 固定 'main'），loopId = loop 实例序号（从 0 起）。
  const loop = { agent: 'main', loopId: 0 }
  const emit = ((e: Ev) => {
    // 投影事件只能由 runtime 产出：页面用 emit 发它们就等于给自己开一条不计步数的通道。
    if (projectionTypes.has(e.type)) throw new Error(`projection-not-emittable:${e.type}`)
    if (steps >= limit) {
      // 这一行的 emit **本身就是限流器**：此刻步数已到上限，经 emit 发证据会立刻再抛一次，
      // 所以证据必须直接 push 进 events（与 catch 分支写 note 同一先例）。
      if (!budgetBlocked) {
        budgetBlocked = true
        events.push({ type: 'guard.block', rule: BUDGET_RULE })
      }
      throw new Error(`${BUDGET_RULE}:${limit}`)
    }
    steps += 1
    events.push(e)
    // handoff 是 loop 边界的唯一信号：只有**落库成功**的那次交接才换 owner、开新 id。
    // 回边（schedule→quote→schedule）因此天然拿到新 id，不靠 parentSeq 数层级；
    // 被上面 throw 掉的 handoff（预算耗尽）没进 events，也就不算一次交接。
    if (e.type === 'handoff') {
      loop.agent = String(e.to)
      loop.loopId += 1
    }
    // 记忆写入的副作用由 runtime 记账：页面自己 emit memory.write 也照样派生快照。
    if (e.type === 'memory.write') {
      memoryKeys.add(String(e.key))
      events.push({ type: 'state.snapshot', seq: snapSeq++, memory: [...memoryKeys] })
    }
  }) as Emit
  // provider 侧的落库通道：只交给 ctx 工厂（mock / live），不挂在页面能拿到的 ctx 上。
  // 归属在这里**统一注入**：agent/loopId 放在展开之后，provider 传什么都盖不掉当前上下文。
  emit.record = (m: MessageRecord) => {
    events.push({ type: 'message', seq: msgSeq++, ...m, agent: loop.agent, loopId: loop.loopId })
  }
  events.push({ type: 'run.start', runId })
  steps = 1

  let terminatedBy: TerminatedBy = 'completed'
  const declared: Declared = {}
  const g = globalThis as unknown as Record<string, unknown>
  const saved = { Date: g.Date, Math: g.Math, performance: g.performance }
  const FD = fakeDate(fakeNow)
  const FM = fakeMath(seed)

  try {
    const js = transpile(opts.code)
    const AsyncFunction = Object.getPrototypeOf(async function () {})
      .constructor as new (...args: string[]) => (exports: Record<string, unknown>, ...rest: unknown[]) => Promise<unknown>
    const modules = opts.modules ?? {}
    const requireShim = (id: string) => {
      if (!(id in modules)) throw new Error(`module-not-allowed:${id}`)
      return modules[id]
    }
    const exp: Record<string, any> = {}

    // 遮蔽窗口必须同时覆盖「模块求值」与「函数调用」两段：
    // 只包求值的话，globalThis.Date 在真正执行时已经恢复成真时钟（实测过，别拆开）。
    g.Date = FD
    g.Math = FM
    g.performance = fakePerformance
    await new AsyncFunction('exports', 'Date', 'Math', 'performance', 'require', js)(exp, FD, FM, fakePerformance, requireShim)

    if (Array.isArray(exp.agents)) declared.agents = exp.agents
    if (Array.isArray(exp.tools)) declared.tools = exp.tools
    if (typeof exp.default !== 'function') throw new Error('missing-default-export:run')
    await exp.default(opts.createContext(emit))
  } catch (err) {
    terminatedBy = 'error'
    events.push({ type: 'note', text: `error: ${(err as Error).message}` })
  } finally {
    g.Date = saved.Date
    g.Math = saved.Math
    g.performance = saved.performance
  }

  events.push({ type: 'run.end', terminatedBy })
  // 消息域归一化放在收尾之后：事件流已定稿，messages 与 events 的下标一一可查。
  const messages = toMessages(events)
  return { runId, limit, events, messages, terminatedBy, declared }
}
