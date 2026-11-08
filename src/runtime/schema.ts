// 事件契约的唯一真源：schema.json。校验逻辑只读它，不另写一份枚举。
import raw from './events.schema.json'

export type Ev = { type: string; [k: string]: unknown }
export type TerminatedBy = 'completed' | 'timeout' | 'error' | 'aborted'

export interface Declared {
  agents?: string[]
  tools?: string[]
}

export interface Trace {
  runId: number
  // 本次运行实际使用的步数上限；validate 比它，不比常量（常量比对是死断言）
  limit?: number
  events: Ev[]
  terminatedBy: TerminatedBy
  declared?: Declared
}

const TYPES = Object.keys(raw.types)
const FIELDS = raw.types as Record<string, string[] | undefined>
export const MAX_STEPS: number = raw.maxSteps
export const TERMINATORS: string[] = raw.terminatedBy
// 步数预算耗尽的唯一标识：runtime 用它发 guard.block、写错误消息，validate 用它判定 §1.1。
// 定义只此一处 —— 三处各写一份字符串，改一处就会静默半生效。
export const BUDGET_RULE = 'steps-over-max'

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
  const counted = events.filter((e, i) => !isRuntimeTail(e, i))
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
  return fails
}
