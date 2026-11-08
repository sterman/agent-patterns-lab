// 本页四档，差异只来自 Fixture.llm 的返回（scenario.ts 与任务输入完全不变）：
//   ok            → 选 lookup（可核验）→ 收尾
//   fail          → 选 calculator（不可核验）→ 被校验拦下并中止（model-flake 主档）
//   failToolFlip  → 选 lookup（可核验）→ 收尾（对照档：同一 prompt、只换模型行为）
//   failLoop      → 永远给不出合法工具名 → 循环没有收敛判据 → 撞步数预算（mechanism 档）
import type { Fixture } from '../../../runtime/mock'
import type { TerminatedBy } from '../../../runtime/schema'

export const ok: Fixture = {
  llm: () => 'lookup',
}

export const fail: Fixture & { expect: { terminatedBy: TerminatedBy; marker: string } } = {
  // 同一个「选工具」prompt，这次模型选了 calculator：结果不带来源字段 → 不可核验 → 只这一档被拦下。
  llm: () => 'calculator',
  expect: { terminatedBy: 'error', marker: 'unverifiable-tool-result' },
}

export const failToolFlip: Fixture = {
  // 对照档：模型选了 lookup → 结果可核验 → 循环收尾（completed）。
  // 与 fail 的唯一差别是这一次选择 —— A13 要的正是这个「同输入、只换模型行为」的对照。
  llm: () => 'lookup',
}

export const failLoop: Fixture = {
  // mechanism 档：模型永远给不出合法工具名 → 循环没有收敛判据 → 撞 steps-over-max。
  // 证据按今天的事件流写：terminatedBy=error + note{contains:'steps-over-max'}（不是 guard.block，见 doc.md）。
  llm: () => '再想想',
}

export const expectOk = { terminatedBy: 'completed' as const, marker: 'marker:react 收尾 tool=lookup' }