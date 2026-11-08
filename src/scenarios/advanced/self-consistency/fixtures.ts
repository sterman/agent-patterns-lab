// 本页三档，差异只来自 Fixture.llm 的返回（scenario.ts 与问题输入完全不变）。
// 采样序号由 scenario.ts 写进 prompt（属于合法输入的一部分），fixture 只按 prompt 内容应答：
// 闭包里不许放计数器 —— 跨 run 复用会让同一档两次运行不同（门 5 直接红）。
import type { Fixture } from '../../../runtime/mock'
import type { TerminatedBy } from '../../../runtime/schema'

/** 从 prompt 里读出采样序号（纯函数：同 prompt 必得同一答案）。 */
const sampleIndex = (prompt: string) => Number(prompt.match(/采样 #(\d+)\//)?.[1] ?? 0)

export const ok: Fixture = {
  llm: () => '16',
}

export const fail: Fixture & { expect: { terminatedBy: TerminatedBy; marker: string } } = {
  // 主档：第 2 票换了个答案 → 三票 2:1 分裂 → 投票不收敛。
  // 「相关样本一致 → 假自信」是这页最要命的失效，但它属于 silent 侧（见卡里的 U13），本页先演示可观测的分裂。
  llm: (prompt) => (sampleIndex(prompt) === 2 ? '17' : '16'),
  expect: { terminatedBy: 'error', marker: 'vote-disagreement' },
}

export const failUnanimous: Fixture = {
  // 对照档：每次都同一答案 → 前两票一致 → 早停（2 次采样）→ 收尾。
  // 与主档的差异落在 terminatedBy / 采样次数 / guard.block / 输出字符数上。
  llm: () => '16',
}

export const expectOk = { terminatedBy: 'completed' as const, marker: 'marker:self-consistency 票=16×2' }