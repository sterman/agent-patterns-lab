// 本页专属 fixture：ok / fail / failSilent 三档都由本页触发，不靠全局关键词兜底。
// 失败来自「模式不适配」，不是「输入坏了」（catalog §8）。
// 证据只认跑出来的事件流，这里不写任何 expect 字段（那是死规格源，门 6 不采信）。
import type { Fixture } from '../../../runtime/mock'

// 合同节选审出来的三条待复核条款（第一步的产出，第二步的输入）。
// 条号与条名必须与 scenario.ts 的 CLAUSE_SCAN 节选对得上，否则结构契约会假红。
const CLAUSES = '价格调价机制｜3.1\n交期与违约金｜5.4\n质量与换货｜7.2'

// ok 档：链走通 —— 盘点 3 条，每条意见都以条款名开头并带「要点说明」锚点，两道门都放行。
// 金值钉在测试里（tests/scenario-gates.test.ts 的 charRatio 用例），改这里就红。
export const ok: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    const m = prompt.match(/^条款：(.+)$/m)
    return m
      ? `${m[1]}——要点说明：违约金 0.3%/日 高于行业惯例，建议压到 0.1%/日并封顶合同额 5%。`
      : CLAUSES
  },
}

// fail 档 = mechanism：第二步没读懂第一步的输出 —— 格式完全合法、内容跑偏（没回填到对应条号下）。
// 意见不以条款名开头 → 结构契约破 → guard.block{checkpoint-failed} + terminatedBy=error。
// 同时每条也没有「要点说明」→ 质量门也在末尾记了证据（两处并存，不冲突）。
export const fail: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('条款：')) return '这份合同整体风险可控，但有几处表述需要注意，建议进一步沟通后再签。'
    return CLAUSES
  },
}

// failSilent 档 = silent：格式全对、每条都以自己的条款名开头，但内容是复读。
// 结构契约一路放行 → terminatedBy=completed，只有 guard.block{quality-gate:chapters-drift} 看得见。
export const failSilent: Fixture = {
  llm: (prompt) => {
    const m = prompt.match(/^条款：(.+)$/m)
    return m ? `${m[1]}——同一段话反复出现，但格式完全正确。` : CLAUSES
  },
}