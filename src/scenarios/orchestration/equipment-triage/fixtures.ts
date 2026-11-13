// 本页三档，差异只在检查点信封的内容（scenario.ts 一字不改）：
//   ok         → 检查点给出结构化进度，ledger_key 就是领料台账的键 → 恢复时读到「备件已占」→ 不再领料
//   failSilent → 检查点里 ledger_key 换了个写法（EQ-07/ALM-…）→ 读台账 miss → 恢复时又领一次料
//   fail       → 检查点写成自然语言摘要 → 复原不出 done / next / ledger_key → 不可恢复，抛错
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

const DIAGNOSIS = '{"fault_code":"BRG-WEAR","part":"bearing-6204","qty":2,"action":"replace-bearing"}'

const CKPT_OK =
  '{"done":["alarm-intake","diagnose","parts-stock","issue-parts"],"next":"record","ledger_key":"ALM-2601-0318"}'

// 台账键被写成「设备号/报警号」：页面按检查点给的键去读，读不到 —— 于是把领料又做了一遍。
const CKPT_KEY_DRIFT =
  '{"done":["alarm-intake","diagnose","parts-stock","issue-parts"],"next":"record","ledger_key":"EQ-07/ALM-2601-0318"}'

// 检查点里只有一句人话：没有结构化进度，恢复逻辑无从下手。
const CKPT_FREETEXT = '已完成 报警接入、诊断、领料，下一步记录，备件已占用。'

const dispatch = (ckpt: string) => (prompt: string): string => {
  if (prompt.startsWith('你是设备诊断工程师')) return DIAGNOSIS
  if (prompt.startsWith('检查点：已完成')) return ckpt
  return '（本页 fixture 没有这一档调用）'
}

export const ok: Fixture = { llm: dispatch(CKPT_OK) }

export const failSilent: Fixture = { llm: dispatch(CKPT_KEY_DRIFT) }

export const fail: Fixture = { llm: dispatch(CKPT_FREETEXT) }