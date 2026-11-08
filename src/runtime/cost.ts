// 成本口径的唯一实现：页面与测试共用这一个函数，避免"测试自己算一遍自己"。
// 只算字符比，且分母钉死为「本页第一次调用」——不同分母的倍数不许横向比较。
import type { Ev } from './schema'

export interface CostSnapshot {
  calls: number
  promptChars: number
  outputChars: number
  charRatio: number
}

/**
 * 一个 ratio 装不下三件事（catalog §7.6 / acceptance-gates §6.1），所以三个数分开命名：
 *   stepRatio    步进放大：Σ字符 / 本页第一次调用的字符和（这个模式内部越走越贵吗）
 *   premiumRatio 该不该用：Σ字符 / 同任务单次直调的字符和（fixture 声明 oneshot；没声明就是 null）
 *   workRatio    空转：handoff 次数 / max(1, llm.call 次数)（catalog §9.2 的 spinRatio）
 * 三个数的分母各不相同，**不许横向比较**；页面元素按 data-ratio 逐个标注（门 3 会读）。
 */
export interface CostBreakdown extends CostSnapshot {
  stepRatio: number
  premiumRatio: number | null
  workRatio: number
  handoffs: number
}

/** 单次直调基线：由 fixture 声明（确定性、可快照），不来自实时测量。 */
export interface OneshotBaseline {
  promptChars: number
  outputChars: number
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const round1 = (n: number) => Math.round(n * 10) / 10

export function costRatio(events: Ev[]): CostSnapshot {
  const calls = events.filter((e) => e.type === 'llm.call')
  const results = events.filter((e) => e.type === 'llm.result')
  const promptChars = calls.reduce((a, e) => a + num(e.promptChars), 0)
  const outputChars = results.reduce((a, e) => a + num(e.outputChars), 0)
  const base = num(calls[0]?.promptChars) + num(results[0]?.outputChars)
  const charRatio = base > 0 ? round1((promptChars + outputChars) / base) : 0
  return { calls: calls.length, promptChars, outputChars, charRatio }
}

/**
 * 三个数一次算齐。stepRatio 与 charRatio 是同一个数（同一个公式），
 * 保留别名是为了让页面按名字取 —— 页面上的每个数字都要能追到是哪个 ratio（§6.1 第 6 条）。
 */
export function costBreakdown(events: Ev[], oneshot?: OneshotBaseline): CostBreakdown {
  const base = costRatio(events)
  const oneshotChars = num(oneshot?.promptChars) + num(oneshot?.outputChars)
  const premiumRatio = oneshotChars > 0 ? round1((base.promptChars + base.outputChars) / oneshotChars) : null
  const handoffs = events.filter((e) => e.type === 'handoff').length
  const workRatio = round1(handoffs / Math.max(1, base.calls))
  return { ...base, stepRatio: base.charRatio, premiumRatio, workRatio, handoffs }
}
