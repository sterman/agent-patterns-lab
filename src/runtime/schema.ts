// 事件契约的唯一真源：schema.json。校验逻辑只读它，不另写一份枚举。
import raw from './events.schema.json'

export type Ev = { type: string; [k: string]: unknown }
export type TerminatedBy = 'completed' | 'timeout' | 'error' | 'aborted'

export interface Declared {
  agents?: string[]
  tools?: string[]
}

// ---- 消息域（v6 C2a）----
// 持久化消息数组的元素。role 枚举与 tool_calls 形状都登记在 events.schema.json 的 closures 里，
// 这里只做类型镜像 —— 校验时仍以 schema 为真源，不在代码里再写一份枚举。
export type Role = 'system' | 'user' | 'assistant' | 'tool'

export interface ToolCall {
  // 调用 id：tool 角色的消息靠它指回是哪一次调用（形状固定，不许自由加点）
  id: string
  name: string
  // 参数形状（排序后的键名，逗号分隔）—— 与 tool.call.argsShape 同一口径，不存原文参数
  argsShape: string
}

/** provider 层交给 runtime 的消息（seq 由 runtime 分配，页面的投影事件走另一条通道）。 */
export interface MessageRecord {
  role: Role
  content: string
  tool_calls?: ToolCall[]
  tool_call_id?: string
  name?: string
  // ---- loop 归属（v6 C2c）----
  // agent  = 产出该消息的 agent 名；顶层主 loop 固定 'main'，每次 handoff 后换成目标 agent。
  // loopId = loop 实例序号，从 0 起；每次 handoff 成功开新 id（回边 A→B→A 也拿新 id）。
  // 两者**必须同时出现或同时缺省**：缺省 = 老形态（平面消息，无归属），
  // 只出现一个就无法判断这条消息属于哪个 loop 实例（视图会把它错归到顶层）。
  agent?: string
  loopId?: number
}

/** 落库形态：消息事件 + 归一化后的关联字段（eventIndex 指回事件流，parentSeq 指回父消息）。 */
export interface Msg extends MessageRecord {
  seq: number
  eventIndex: number
  parentSeq: number | null
}

export type Recorder = (m: MessageRecord) => void
/**
 * 事件通道。`record` 是 runtime 侧的第二条通道（只发给 provider：mock / live）：
 * 走它的消息事件不占用户步数；页面拿到的 `ctx.emit` 上没有这条通道，
 * 且 emit 会拒绝投影类型（见 core.ts 的 projection-not-emittable）。
 */
export type Emit = ((e: Ev) => void) & { record?: Recorder }

export interface Trace {
  runId: number
  // 本次运行实际使用的步数上限；validate 比它，不比常量（常量比对是死断言）
  limit?: number
  events: Ev[]
  // 归一化后的消息数组（同一 Trace 里与 events 可互相定位：Msg.eventIndex ↔ 事件下标）
  messages?: Msg[]
  terminatedBy: TerminatedBy
  declared?: Declared
  // 只有主线程的超时桩会带：本次运行**实际用的**整页上限（ms）。
  // 页面显示「执行超时（ns）」必须读它 —— 再算一遍就会与真正生效的值漂移。
  timeoutMs?: number
}

const TYPES = Object.keys(raw.types)
const FIELDS = raw.types as Record<string, string[] | undefined>
export const MAX_STEPS: number = raw.maxSteps
export const TERMINATORS: string[] = raw.terminatedBy
// 投影事件：由 runtime/provider 产出、不占用户步数的事件类型（schema.json 是真源）。
// 步数计数与 emit 限流都排除它们 —— 否则 40 步预算会被投影提前吃光。
export const PROJECTIONS: string[] = (raw as { projections?: string[] }).projections ?? []
// 步数预算耗尽的唯一标识：runtime 用它发 guard.block、写错误消息，validate 用它判定 §1.1。
// 定义只此一处 —— 三处各写一份字符串，改一处就会静默半生效。
export const BUDGET_RULE = 'steps-over-max'

interface Closure {
  optional?: string[]
  roles?: string[]
  toolCallFields?: string[]
}
// 字段闭集只对**登记在 closures 里**的类型生效：老类型一字未改（v6 C2a 的向后兼容约束）。
const CLOSURES = (raw as { closures?: Record<string, Closure> }).closures ?? {}
export const MESSAGE_ROLES: string[] = CLOSURES.message?.roles ?? []
const MESSAGE_OPTIONAL: string[] = CLOSURES.message?.optional ?? []
const TOOL_CALL_FIELDS: string[] = CLOSURES.message?.toolCallFields ?? []

/** message 事件 / Msg 共用的一份形状校验（返回违规码清单）。 */
export function messageShapeFails(e: Record<string, unknown>): string[] {
  const fails: string[] = []
  if (typeof e.seq !== 'number' || !Number.isInteger(e.seq)) fails.push('message-seq-number')
  if (!MESSAGE_ROLES.includes(String(e.role))) fails.push(`message-role-enum:${String(e.role)}`)
  if (typeof e.content !== 'string') fails.push('message-content-string')
  // ---- loop 归属三判据（v6 C2c）----
  // 三条各自独立（不写成 else-if 链）：一条消息可以同时犯「成对」与「取值非法」两个错，
  // 合并成链就只剩第一个错误码，定位时要再猜一次。
  const hasAgent = e.agent !== undefined
  const hasLoopId = e.loopId !== undefined
  // ① 成对：agent 与 loopId 必须同时出现或同时缺省（缺省 = 老形态，合法）。
  //    只给一个 = 这条消息「属于某个 loop」这件事说不清：视图会把它当顶层行，事件流却带着半个归属。
  if (hasAgent !== hasLoopId) fails.push('message.loop-fields-paired')
  // ② agent 取值：非空字符串（agent 名）。空串会被 String(e.agent) 变成 ''，视图里 loop 标题就剩「loop #N · 」。
  if (hasAgent && (typeof e.agent !== 'string' || e.agent.length === 0)) fails.push('message.agent-invalid')
  // ③ loopId 取值：非负整数（loop 实例序号从 0 起）。'-1' / '0'（字符串）/ 1.5 都不是「第几个实例」。
  if (hasLoopId && (typeof e.loopId !== 'number' || !Number.isInteger(e.loopId) || e.loopId < 0)) {
    fails.push('message.loop-id-invalid')
  }
  if (e.tool_calls !== undefined) {
    if (!Array.isArray(e.tool_calls)) fails.push('tool-calls-shape')
    else
      for (const tc of e.tool_calls as Record<string, unknown>[]) {
        const call = tc ?? {}
        for (const k of Object.keys(call)) if (!TOOL_CALL_FIELDS.includes(k)) fails.push(`tool-call-field-closed:${k}`)
        for (const f of TOOL_CALL_FIELDS) {
          if (!(f in call)) fails.push(`tool-call-field-required:${f}`)
          else if (typeof call[f] !== 'string') fails.push(`tool-call-field-string:${f}`)
        }
      }
  }
  return fails
}

/**
 * 消息数组 ↔ 事件流的互相定位不变量（只对带 messages 的 trace 生效）。
 * 判据：条数相同、seq 稠密递增、每条消息都能按 eventIndex 取到**同一个** message 事件。
 */
export function validateMessages(events: Ev[], messages: Msg[]): string[] {
  const fails: string[] = []
  const allowed = new Set([...(FIELDS.message ?? []), ...MESSAGE_OPTIONAL])
  const msgEvents = events.filter((e) => e.type === 'message')
  if (messages.length !== msgEvents.length) fails.push(`message-event-count:${messages.length}/${msgEvents.length}`)
  messages.forEach((m, i) => {
    for (const k of Object.keys(m)) if (!allowed.has(k)) fails.push(`message-field-closed:${k}`)
    fails.push(...messageShapeFails(m as unknown as Record<string, unknown>))
    if (m.seq !== i) fails.push(`message-seq-dense:${m.seq}!=${i}`)
    const ev = events[m.eventIndex]
    if (!ev || ev.type !== 'message') fails.push(`message-event-link:${i}`)
    else if (ev.seq !== m.seq || ev.role !== m.role || ev.content !== m.content) fails.push(`message-event-mismatch:${i}`)
  })
  return fails
}

// 返回违规清单；空数组 = 通过。断言名与 dt-qa 的勾选表同名。
// declared 来自场景模块的 `export const agents/tools`，缺声明即视为「没有可用的目标」。
export function validate(trace: Trace, declared: Declared = {}): string[] {
  const fails: string[] = []
  const { events, terminatedBy } = trace
  const agents = declared.agents ?? []
  const tools = declared.tools ?? []
  for (const e of events) {
    if (!TYPES.includes(e.type)) fails.push(`types-in-whitelist:${e.type}`)
  }
  for (const e of events) {
    for (const f of FIELDS[e.type] ?? []) {
      if (!(f in e)) fails.push(`field-required:${e.type}.${f}`)
    }
  }
  // 新类型的字段闭集（v6 C2a）：未登记的可选字段一律红 —— 「多存一点」不能靠随手加字段实现。
  for (const e of events) {
    const closure = CLOSURES[e.type]
    if (!closure) continue
    const allowed = new Set(['type', ...(FIELDS[e.type] ?? []), ...(closure.optional ?? [])])
    for (const k of Object.keys(e)) if (!allowed.has(k)) fails.push(`field-closed:${e.type}.${k}`)
  }
  for (const e of events) {
    if (e.type === 'message') fails.push(...messageShapeFails(e))
    if (e.type === 'state.snapshot' && !Array.isArray(e.memory)) fails.push('state-snapshot:memory-array')
  }
  if (events[0]?.type !== 'run.start') fails.push('first-start-last-end:head')
  if (events.at(-1)?.type !== 'run.end') fails.push('first-start-last-end:tail')
  const last = (events.at(-1)?.terminatedBy ?? terminatedBy) as string
  if (!TERMINATORS.includes(last)) fails.push('terminated-by-enum')
  const limit = trace.limit ?? MAX_STEPS
  // 计数口径：runtime 自己写的收尾（run.end + error note + §1.1 补的那条预算证据）不算用户步数，
  // 否则超限运行会既报「超限」又报「违反上限」，两条互相打架。
  // 预算证据靠**位置**认（紧贴在 runtime 的 error note 之前），不靠 rule 字符串：页面自己 emit
  // 同名 rule 的事件照旧计入步数，免得「写个同名事件」就能多要一步。
  const isRuntimeTail = (e: Ev, i: number) => {
    if (e.type === 'run.end') return true
    if (e.type === 'note' && String(e.text).startsWith('error:')) return true
    if (e.type !== 'guard.block' || e.rule !== BUDGET_RULE) return false
    const next = events[i + 1]
    return next?.type === 'note' && String(next.text).startsWith(`error: ${BUDGET_RULE}`)
  }
  // 投影事件（message / state.snapshot）是 runtime 对已有的调用事实做的落库投影，
  // 不是用户又走了一步：它们不进步数，否则 40 步预算会被消息域提前吃光（见 §1.3）。
  const counted = events.filter((e, i) => !isRuntimeTail(e, i) && !PROJECTIONS.includes(e.type))
  if (counted.length > limit) fails.push('steps-under-max')
  // §1.1 schema:budget-exhaustion-typed：因步数上限终止的 trace 必须留下类型化证据。
  // 判据绑「预算耗尽」这件事（runtime 的 error note 点明 steps-over-max），不绑 terminatedBy=error：
  // 用户代码自己抛异常同样是 error，那类 trace 不该被逼着造一条 guard.block。
  const budgetExhausted = events.some((e) => e.type === 'note' && String(e.text).includes(BUDGET_RULE))
  if (budgetExhausted && !events.some((e) => e.type === 'guard.block' && e.rule === BUDGET_RULE)) {
    fails.push('budget-exhaustion-typed')
  }
  // 这条测的是 API 契约：execute 拒绝调用方传非默认上限。
  // 「页面偷偷调大」由 scenario:no-maxsteps-in-source 静态门负责（见 tests/scenario-gates.test.ts）。
  if (trace.limit !== undefined && trace.limit !== MAX_STEPS) fails.push(`limit-override-rejected:${trace.limit}`)
  for (const e of events) {
    if (e.type === 'handoff' && !agents.includes(e.to as string)) {
      fails.push(`handoff-target-exists:${String(e.to)}`)
    }
    if (e.type === 'tool.call' && !tools.includes(e.tool as string)) {
      fails.push(`tool-name-declared:${String(e.tool)}`)
    }
  }
  if (trace.messages) fails.push(...validateMessages(events, trace.messages))
  return fails
}