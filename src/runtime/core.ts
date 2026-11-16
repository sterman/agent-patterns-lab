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

/**
 * 单文件兼容入口的文件名：`execute({ code })` ≡ `execute({ files: { [DEFAULT_ENTRY]: code }, entry: DEFAULT_ENTRY })`。
 *
 * 为什么保留这条路径（而不是让所有调用方都改成 files）：门 4 的 node 宿主
 * （`scripts/lib/sandbox/`）与一批老测试直接吃字符串任务，若砍掉兼容路径，它们的
 * 故障指纹/事件流都得重录一遍，而重录出来的「不变」不再是「没变」的证据。
 */
export const DEFAULT_ENTRY = 'scenario.ts'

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

// AsyncFunction 的构造入口只取一次：每个文件都用同一张参数表包工厂。
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (exports: Record<string, unknown>, ...rest: unknown[]) => Promise<unknown>

export function transpile(src: string): string {
  return transform(src, { transforms: ['typescript', 'imports'] }).code
}

/**
 * 归一化文件 id：去掉开头的 `./`、折叠 `.` 与 `..`、抹掉多余的 `/`。
 *
 * `files` 的键与 `require` 的目标走**同一条**归一化 —— 键写成 `./lib/helpers.ts` 也认，
 * 引用写成 `./x/../helpers` 也落到同一个 id。越过根的 `..` 原样保留：它永远匹配不到
 * 任何文件，于是走 `module-not-allowed`，而不是被悄悄改写成别的路径。
 */
export function normalizePath(path: string): string {
  const out: string[] = []
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop()
      else out.push('..')
      continue
    }
    out.push(seg)
  }
  return out.join('/')
}

/** 相对请求（`./x` / `../x`）才走文件解析；其余一律是裸模块，只能命中 modules 白名单。 */
const RELATIVE_REQUEST = /^\.\.?(\/|$)/

/**
 * 相对请求 → 文件 id，基准是**引用方所在目录**（不是入口目录、也不是进程 cwd）。
 *
 * 兜底顺序固定：原样 → 补 `.ts` → 补 `/index.ts`。
 * sucrase 的 `imports` transform 会保留书写时的后缀（`'./other.ts'` 原样、`'./helpers'` 原样），
 * 所以两种写法都要能命中，顺序不能倒（先补后缀会让 `./helpers.ts` 变成 `helpers.ts.ts`）。
 */
export function resolveFileId(request: string, fromPath: string, ids: readonly string[]): string | null {
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : ''
  const base = normalizePath(dir ? `${dir}/${request}` : request)
  for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
    if (ids.includes(candidate)) return candidate
  }
  return null
}

/** execute 的公共部分：与源码形态无关的注入与预算。 */
export interface ExecuteContext {
  runId?: number
  createContext: (emit: Emit) => Record<string, unknown>
  now?: number
  seed?: number
  maxSteps?: number
  /**
   * 允许页面 import 的**裸模块**白名单（名字 → 导出对象）。
   * 只有名字在这里的 id 能拿到，其余裸 require 直接抛 `module-not-allowed:<id>`。
   * 框架页用它注入 @langchain/langgraph（浏览器侧是动态 import 出来的独立 chunk）。
   * 相对请求不走这张表：它只能命中 `files`。
   */
  modules?: Record<string, unknown>
}

/** 单文件形态：`code` 会被当成 `files[DEFAULT_ENTRY]`。 */
export interface SingleFileSource {
  code: string
}

/** 多文件形态：`entry` 必须是 `files` 里的一个键（归一化后）。 */
export interface MultiFileSource {
  files: Record<string, string>
  entry: string
}

/**
 * 两种源码形态二选一。写成 `Partial<A & B>` 是刻意的宽松：
 * worker 侧要原样透传消息字段（可能是 `{code}`，也可能是 `{files, entry}`），
 * 校验收敛在 `normalizeSource()` 一处，调用方不必各写一遍分支。
 */
export type ExecuteOptions = ExecuteContext & Partial<SingleFileSource & MultiFileSource>

/**
 * 主线程 → worker 的消息体。协议与 `ExecuteOptions` 的来源形态一致：
 * 单文件用 `code`，多文件用 `files` + `entry`，**只能出现一种**（由 `normalizeSource()` 兜底校验）。
 *
 * 定义在 core 而不是 worker-boot：两侧（runner 生产 / worker 消费）都要用它，
 * 而 worker-boot 有「模块加载即 fetch 配置」的副作用 —— 主线程不许为了一个类型把它拉进产物。
 */
export interface WorkerRequest extends Partial<SingleFileSource>, Partial<MultiFileSource> {
  runId: number
  /** fixture 只传 key：fixture 里是函数，过不了 structured clone。 */
  fixtureKey?: string
  tone?: 'ok' | 'fail'
}

/** 归一化源码形态；两种都不成立时抛错（在 try 内，收敛成 `error:` 终止）。 */
function normalizeSource(opts: ExecuteOptions): MultiFileSource {
  if (opts.files || opts.entry) {
    if (!opts.files || !opts.entry) throw new Error('invalid-source:files-and-entry-required')
    return { files: opts.files, entry: opts.entry }
  }
  if (typeof opts.code === 'string') return { files: { [DEFAULT_ENTRY]: opts.code }, entry: DEFAULT_ENTRY }
  throw new Error('invalid-source:code-or-files+entry')
}

export async function execute(opts: ExecuteOptions): Promise<Trace> {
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
    const source = normalizeSource(opts)
    const modules = opts.modules ?? {}
    // 键先归一化一次：以后每次 require 只在 id 集合里查，不再文本比对原始键。
    const files = new Map<string, string>()
    for (const [path, text] of Object.entries(source.files)) files.set(normalizePath(path), text)
    const entry = normalizePath(source.entry)
    const ids = [...files.keys()]

    // 模块缓存（CJS 语义）：
    //   · **求值前**入表 —— 回边（循环依赖）拿到的是「已建但未求值」的 exports，即半求值的 `{}`；
    //   · 不追求与 ESM 循环依赖同义，只追求**可预测**：同一次 run 里同一路径永远只有一份 exports。
    const cache = new Map<string, { exports: Record<string, unknown> }>()
    // 每个模块体的 promise：async 工厂的同步段先跑完（顶层 require 就在这一段里），
    // 首个 await 之后的收口统一在这里等 —— 这是「require 保持同步语义」的全部原因。
    const running: Promise<unknown>[] = []

    function evaluate(id: string): Record<string, unknown> {
      const hit = cache.get(id)
      if (hit) return hit.exports
      const text = files.get(id)
      if (text === undefined) throw new Error(`module-not-allowed:${id}`)
      const mod = { exports: {} as Record<string, unknown> }
      cache.set(id, mod)
      // 每个文件各过一遍同一个 transpile：`imports` transform 已把 ESM 的 import 改写成
      // `require('./x')`、export 改写成 `exports.x = …`，因此**不需要新打包器**。
      const js = transpile(text)
      const factory = new AsyncFunction(
        'exports',
        'module',
        'require',
        '__filename',
        'Date',
        'Math',
        'performance',
        js,
      )
      running.push(factory(mod.exports, mod, makeRequire(id), id, FD, FM, fakePerformance))
      return mod.exports
    }

    function makeRequire(fromPath: string) {
      // `id` 是**书写原样**：错误码里带的是它，不是归一化后的路径（否则用户看不出自己写了什么）。
      return (id: string): unknown => {
        if (RELATIVE_REQUEST.test(id)) {
          const resolved = resolveFileId(id, fromPath, ids)
          // 语义扩张（K2）：从「不在 modules 白名单」扩成「不在 files **且**不在 modules」。
          // 但不许放开成任意 require —— 相对请求只认 files，裸请求只认白名单。
          if (resolved === null) throw new Error(`module-not-allowed:${id}`)
          return evaluate(resolved)
        }
        if (!(id in modules)) throw new Error(`module-not-allowed:${id}`)
        return modules[id]
      }
    }

    // 遮蔽窗口必须同时覆盖「模块求值」与「函数调用」两段：
    // 只包求值的话，globalThis.Date 在真正执行时已经恢复成真时钟（实测过，别拆开）。
    g.Date = FD
    g.Math = FM
    g.performance = fakePerformance

    evaluate(entry)
    // 逐批收口：模块体里的 top-level await（以及暂停后才触发的 require）会在前一批完成后
    // 追加新条目，所以用 while 而不是一次 Promise.all。语法/运行期错误从这里以拒绝的形式出来。
    while (running.length > 0) await Promise.all(running.splice(0))

    // 入口的导出以**缓存里那份**为准：页面若写 `module.exports = …`，引用会被换掉。
    const exp = cache.get(entry)?.exports ?? {}
    if (Array.isArray(exp.agents)) declared.agents = exp.agents
    if (Array.isArray(exp.tools)) declared.tools = exp.tools
    // `export default` 必须在**入口**：依赖文件没有 default 不算错，入口没有才是错。
    if (typeof exp.default !== 'function') throw new Error('missing-default-export:run')
    await (exp.default as (ctx: Record<string, unknown>) => Promise<unknown>)(opts.createContext(emit))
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
