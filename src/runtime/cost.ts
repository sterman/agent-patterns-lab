// 成本口径的唯一实现：页面与测试共用这一个函数，避免"测试自己算一遍自己"。
// 只算字符比，且分母钉死为「本页第一次调用」——不同分母的倍数不许横向比较。
import type { Ev } from './schema'

export interface CostSnapshot {
  calls: number
  promptChars: number
  outputChars: number
  charRatio: number
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function costRatio(events: Ev[]): CostSnapshot {
  const calls = events.filter((e) => e.type === 'llm.call')
  const results = events.filter((e) => e.type === 'llm.result')
  const promptChars = calls.reduce((a, e) => a + num(e.promptChars), 0)
  const outputChars = results.reduce((a, e) => a + num(e.outputChars), 0)
  const base = num(calls[0]?.promptChars) + num(results[0]?.outputChars)
  const charRatio = base > 0 ? Math.round(((promptChars + outputChars) / base) * 10) / 10 : 0
  return { calls: calls.length, promptChars, outputChars, charRatio }
}
