// 本页两档，差异只来自 Fixture.llm 的返回（scenario.ts 与任务卡完全不变）：
//   ok        → 任务有外部判据 → 外部校验把稿子补全 → 收尾
//   failSilent → 任务只有同源自评 → 自评第一次就给满分 → 稿子缺项却 completed（silent）
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

export const ok: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('任务卡：')) return '有'
    if (prompt.startsWith('写草稿：')) return '检查清单：回滚预案'
    return '检查清单：回滚预案、监控告警'
  },
}

export const failSilent: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('任务卡：')) return '没有'
    if (prompt.startsWith('写草稿：')) return '检查清单：回滚预案'
    if (prompt.startsWith('自评：')) return 'score=10'
    return '检查清单：回滚预案（改得更顺了）'
  },
}