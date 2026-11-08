// 本页三档，差异只来自 Fixture.llm 的返回（scenario.ts 与 prompt 完全不变）：
//   ok       → 干净 JSON（键名全小写）→ 校验通过 → 收尾
//   fail     → 带 ```json 围栏 → JSON.parse 抛错 → 语法层就崩（没有任何 guard 接住）
//   failDrift→ 可解析但键名漂移（Title / Steps）→ 字段校验拦下（语义层）
// 两档 fail 的 terminatedBy 相同（都是 error）：差异只在「坏在哪一层」——
// 这正是 A13 不能只看 terminatedBy 的原因。
import type { Fixture } from '../../../runtime/mock'
import type { TerminatedBy } from '../../../runtime/schema'

export const ok: Fixture = {
  llm: () => '{"title":"发布清单","steps":["收集","校验","发布"]}',
}

export const fail: Fixture & { expect: { terminatedBy: TerminatedBy; marker: string } } = {
  // 格式漂移的落点之一：markdown 围栏。JSON.parse 直接抛错，页面只做具名包装、不做重试。
  llm: () => '```json\n{"title":"发布清单","steps":["收集"]}\n```',
  expect: { terminatedBy: 'error', marker: 'json-parse-failed' },
}

export const failDrift: Fixture = {
  // 对照档：格式漂移的另一个落点 —— 能 parse，但键名首字母大写，语义层才看得见。
  llm: () => '{"Title":"发布清单","Steps":["收集"]}',
}

export const expectOk = { terminatedBy: 'completed' as const, marker: 'marker:structured 一轮通过' }