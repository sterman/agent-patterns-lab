// 本页四档，差异只来自 Fixture.llm 的返回（scenario.ts 与问题输入完全不变）。
// 采样序号由 scenario.ts 写进 prompt（属于合法输入的一部分），fixture 只按 prompt 内容应答：
// 闭包里不许放计数器 —— 跨 run 复用会让同一档两次运行不同（门 5 直接红）。
import type { Fixture } from '../../../runtime/mock'

/** 从 prompt 里读出采样序号（纯函数：同 prompt 必得同一答案）。 */
const sampleIndex = (prompt: string) => Number(prompt.match(/采样 #(\d+)\//)?.[1] ?? 0)

export const ok: Fixture = {
  llm: () => '16',
}

export const fail: Fixture = {
  // 主档（model-flake）：第 2 票换了个答案 → 三票 2:1 分裂 → 投票不收敛。
  // 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
  llm: (prompt) => (sampleIndex(prompt) === 2 ? '17' : '16'),
}

export const failUnanimous: Fixture = {
  // 对照档：每次都同一答案 → 前两票一致 → 早停（2 次采样）→ 收尾。
  // 与主档的差异落在 terminatedBy / 采样次数 / guard.block / 输出字符数上。
  llm: () => '16',
}

export const failSilent: Fixture = {
  // silent 侧（相关样本）：三票都答「17」—— 同一个错答案被复述了几遍，投票器看到的是「全票一致」。
  // 投票本身不会报错（没有 vote-disagreement），流程 completed；错的东西只有质量门的独立算式看得见。
  // 「相关样本一致 → 假自信」比主档的 2:1 分裂更危险：分裂至少有声音，假共识没有。
  llm: () => '17',
}