// 本页三档，差异只来自 Fixture.llm 的返回（scenario.ts 与任务卡完全不变）：
//   ok        → 任务有外部判据 → 外部校验把稿子补全 → 收尾
//   failSilent → 任务只有同源自评 → 自评第一次就给满分 → 稿子缺项却 completed（silent）
//   fail      → 同源自评且永不判通过 → 改写没有终点 → 撞步数预算（mechanism）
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

// fail（mechanism）：同场景、同输入，只把「自评」换成永不判通过 —— 它自己不知道什么叫「够了」。
// 判据永远不满足 ⇒ 改写没有终点 ⇒ 唯一的刹车是运行时的步数预算（40 事件）。
// 证据形态（§1.1）：terminatedBy=error + guard.block{rule:'steps-over-max'}（预算耗尽留的类型化
// 证据由 runtime 直接 events.push，不经过 emit —— emit 自己就是限流器，见 core.ts）。
export const fail: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('任务卡：')) return '没有'
    if (prompt.startsWith('写草稿：')) return '检查清单：回滚预案'
    if (prompt.startsWith('自评：')) return 'score=4'
    return '检查清单：回滚预案（改得更顺了）'
  },
}