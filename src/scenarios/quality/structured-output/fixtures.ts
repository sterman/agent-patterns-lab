// 本页三档，差异只来自 Fixture.llm 的返回（scenario.ts 与 prompt 完全不变）：
//   ok       → 干净 JSON（键名全小写）→ 校验通过 → 收尾
//   fail     → 带 ```json 围栏 → JSON.parse 抛错 → 语法层就崩（没有任何 guard 接住）
//   failDrift→ 可解析但键名漂移（Name / Skills）→ 字段校验拦下（语义层）
// 两档 fail 的 terminatedBy 相同（都是 error）：差异只在「坏在哪一层」——
// 这正是 A13 不能只看 terminatedBy 的原因。
import type { Fixture } from '../../../runtime/mock'

export const ok: Fixture = {
  llm: () => '{"name":"陈立","years":7,"skills":["Kafka","Flink","数仓建模"]}',
}

export const fail: Fixture = {
  // 格式漂移的落点之一：markdown 围栏。JSON.parse 直接抛错，页面只做具名包装、不做重试。
  // 这个模型的习惯是「先客套一句、再给围栏」，所以围栏前还有一行说明文字 —— 同样 parse 不了。
  // 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
  llm: () => '好的，候选人档案如下：\n```json\n{"name":"陈立","years":7}\n```',
}

export const failDrift: Fixture = {
  // 对照档：格式漂移的另一个落点 —— 能 parse，但键名首字母大写，语义层才看得见。
  llm: () => '{"Name":"陈立","Years":7,"Skills":["Kafka"]}',
}