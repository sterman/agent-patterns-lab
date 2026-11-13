// 本页三档，差异只在 llm 信封的内容（scenario.ts 一字不改）：
//   ok         → card-revise 换缸 B07 + 台账/交接次数都读得回来 → 产能不重锁，恰好 2 轮收敛
//   failSilent → 唯一差别：台账写成自由文本 `"ops_done": "已锁产能"`（不是数组）→
//                复原当空台账 → 重入把产能锁再做一遍 → completed + 质量门（副作用做了双份）
//   fail       → 模型没改到冲突字段（卡仍是 A12）且 `"attempt": "第 2 次"`（读不回数字）→
//                冲突永不解决 + 回边上限永不生效 → 两个 loop 互相踢到 40 步预算耗尽（mechanism）
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

// 信封 A：card-draft 出的 v1 工艺卡（dye_lot=A12，ΔE 0.8 超阈 0.5，冲突源）
const DRAFT_A12 =
  '{"card":{"quote_id":"Q-2311","order_id":"ORD-2311","fabric":"天丝混纺","dye_lot":"A12","machine":"M3","unit_price_cny":46,"lead_time_days":21},"ops_done":[],"attempt":1}'

// 信封 B（ok）：换缸 B07（ΔE 0.3 达标）、交期 +3 天；台账与 attempt 都是**可解析的结构化值**
const REVISE_OK =
  '{"card":{"quote_id":"Q-2311","order_id":"ORD-2311","fabric":"天丝混纺","dye_lot":"B07","machine":"M3","unit_price_cny":46,"lead_time_days":24},"ops_done":["capacity-lock"],"attempt":2}'

// 信封 C（failSilent）：卡同样换成 B07（冲突已解决），唯一差别是台账被写成**自由文本摘要**——
// 页面按「读不回来就当空台账」复原，重入时产能被锁第二次
const REVISE_LOST_LEDGER =
  '{"card":{"quote_id":"Q-2311","order_id":"ORD-2311","fabric":"天丝混纺","dye_lot":"B07","machine":"M3","unit_price_cny":46,"lead_time_days":24},"ops_done": "已锁产能", "attempt":2}'

// 信封 D（fail）：模型嘴上说改了、卡**仍是 A12**（冲突字段没动），attempt 写成自由文本
// 「第 2 次」——复原读不回数字、当 0，回边上限永不生效，两个 loop 互踢到预算耗尽
const REVISE_PINGPONG =
  '{"card":{"quote_id":"Q-2311","order_id":"ORD-2311","fabric":"天丝混纺","dye_lot":"A12","machine":"M3","unit_price_cny":46,"lead_time_days":21},"ops_done":["capacity-lock"],"attempt":"第 2 次"}'

const SUMMARY = '订单 ORD-2311：天丝混纺衬衫 800 件，面料在册，缸别按标准色打样，要求交期 21 天。'

/** 三个调用点按 prompt 前缀分派；revise 信封由每档自己给。 */
const dispatch = (revise: string) => (prompt: string): string => {
  if (prompt.startsWith('读订单规格：')) return SUMMARY
  if (prompt.startsWith('出工艺卡：')) return DRAFT_A12
  if (prompt.startsWith('改工艺卡：')) return revise
  return '（本页 fixture 没有这一档调用）'
}

export const ok: Fixture = {
  llm: dispatch(REVISE_OK),
  human: () => true, // 回边处人审：接受换缸 B07 重排
}

export const failSilent: Fixture = {
  llm: dispatch(REVISE_LOST_LEDGER),
  human: () => true,
}

export const fail: Fixture = {
  llm: dispatch(REVISE_PINGPONG),
  human: () => true, // 人每次都批，但改出来的卡没解决冲突 → 踢皮球
}
