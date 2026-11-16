// 本页两档，差异只来自 Fixture.llm 的返回（scenario.ts 与问题输入完全不变）：
//   ok        → 检索计划指向 contract-review 并带上业务名词 → 命中种子条款 → 答案不含数字 → 有据
//   failSilent → 检索词只有「差旅报销」→ 种子块里没有「30」这个数 → 答案仍写「30 天」→ 无据作答（silent）
// 数据面（ctx.retrieve）在 mock 档走确定性桩：块文本固定，query 只回声 —— 快照与金值钉得住。
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

export const ok: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('把问题改写成检索计划：')) return '{"dataset":"contract-review","query":"差旅报销 提交时限"}'
    return '结论：按制度条款办理。'
  },
}

export const failSilent: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('把问题改写成检索计划：')) return '{"dataset":"contract-review","query":"差旅报销"}'
    // 检索结果里没有「30」，答案却给了「30 天」—— 结论不是检索支持出来的。
    return '结论：30 天内提交。'
  },
}