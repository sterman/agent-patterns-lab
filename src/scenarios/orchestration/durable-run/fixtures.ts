// 本页两档，差异只来自 Fixture.llm 的返回（scenario.ts 与任务输入完全不变）：
//   ok   → 检查点写成 {"done":[…],"next":"…"} → 复原得出 → 从断点续跑 → 收尾
//   fail → 检查点写成一句自由文本（「fetch 已完成」）→ 复原不出 → 整轮重跑 → 状态不可恢复
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

const CHECKPOINTS: Record<string, string> = {
  '': '{"done":["fetch"],"next":"draft"}',
  fetch: '{"done":["fetch"],"next":"draft"}',
  'fetch/draft': '{"done":["fetch","draft"],"next":"review"}',
  'fetch/draft/review': '{"done":["fetch","draft","review"],"next":"end"}',
}

export const ok: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('写正文：')) return '发布说明：三项改动、一条已知问题'
    if (prompt.startsWith('校对：')) return '校对通过'
    const done = prompt.match(/已完成 ([^。]*)。/)?.[1] ?? ''
    return CHECKPOINTS[done] ?? CHECKPOINTS.fetch
  },
}

export const fail: Fixture = {
  // 对照的坏法：检查点存的是「人读得懂、机器读不懂」的摘要 —— 框架会原样交出它，
  // 但页面复原不出已完成哪几步，只能整轮重跑。
  llm: (prompt) => {
    if (prompt.startsWith('写正文：')) return '发布说明：三项改动、一条已知问题'
    if (prompt.startsWith('校对：')) return '校对通过'
    return 'fetch 已完成'
  },
}