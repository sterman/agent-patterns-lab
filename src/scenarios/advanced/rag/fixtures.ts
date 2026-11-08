// 本页两档，差异只来自 Fixture.llm 的返回（scenario.ts 与问题输入完全不变）：
//   ok        → 检索词带上「30 天」→ 检索结果含这个数字 → 答案有据 → 收尾
//   failSilent → 检索词只有「差旅报销」→ 检索结果不含任何数字 → 答案照样写「30 天」→ 无据作答（silent）
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

export const ok: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('把问题改写成检索词：')) return '差旅报销 提交时限 30 天'
    return '结论：30 天内提交。'
  },
}

export const failSilent: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('把问题改写成检索词：')) return '差旅报销'
    // 检索结果里没有任何数字，答案却给了「30 天」—— 结论不是检索支持出来的。
    return '结论：30 天内提交。'
  },
}