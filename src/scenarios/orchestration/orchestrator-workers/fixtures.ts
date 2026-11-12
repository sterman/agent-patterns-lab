// 本页专属 fixture：ok / fail 两态都由本页触发，不靠全局关键词兜底。
// 两档拿到的是**同一份任务**（复购率下滑的三段式复盘），输入完全合法（catalog §8）：
// 差别只在「行动」那一段有没有建立在「原因」的结论上 —— 这正是分派前拆不清的子任务关系。
import type { Fixture } from '../../../runtime/mock'

const PLAN = '现象\n原因\n行动'
const PLAN_PROMPT = '你是运营总监的周会助理'

export const ok: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    if (prompt.startsWith(PLAN_PROMPT)) return PLAN
    if (prompt.startsWith('子任务：现象')) return '复购率 42%'
    if (prompt.startsWith('子任务：原因')) return '交付慢'
    // 行动段用上了原因段的结论（「交付慢」）→ 归并契约通过
    if (prompt.startsWith('子任务：行动')) return '针对交付慢 提速'
    return ''
  },
}

export const fail: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    if (prompt.startsWith(PLAN_PROMPT)) return PLAN
    if (prompt.startsWith('子任务：现象')) return '复购率 42%'
    if (prompt.startsWith('子任务：原因')) return '交付慢'
    // 行动段是并行分派出去的，拿不到原因段的输出：写了一句泛泛的「加强沟通」。
    // 格式合法、内容也像样 —— 只有归并契约能看见它与原因段脱节。
    if (prompt.startsWith('子任务：行动')) return '加强沟通'
    return ''
  },
}