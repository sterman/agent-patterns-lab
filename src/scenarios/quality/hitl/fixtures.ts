// 本页专属 fixture：ok / failSilent 两态都由本页触发，不靠全局关键词兜底。
// 两档的请求完全一样（同一批 5 条操作，输入都合法），差别只在**审批人有没有逐条看**：
// ok 驳回那条会删掉保留期内备份的操作；failSilent 全部放行 —— 审批疲劳。
import type { Fixture } from '../../../runtime/mock'

export const ok: Fixture = {
  simulatedLatencyMs: 120,
  // 逐条看：只驳回「删除生产库 7 天前的备份」这一条（保留期 30 天）
  human: (question) => !question.includes('删除生产库'),
  llm: (prompt) => (prompt.startsWith('汇总审批结果') ? '已汇总，1 条驳回已回退' : ''),
}

// silent 档：请求一多就全部放行 —— 流程 completed，坏在「那条不该过的被过了」。
export const failSilent: Fixture = {
  simulatedLatencyMs: 120,
  human: () => true,
  llm: (prompt) => (prompt.startsWith('汇总审批结果') ? '已汇总，5 条全部放行' : ''),
}