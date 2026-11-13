// 本页三档，差异只在两个信封的内容（scenario.ts 一字不改）：
//   ok         → 分诊按工序号给 process-parameter；根因信封引用单上批次与质检值；mode=request-approval
//   failSilent → 唯一差别：分诊按投诉措辞给了 weave-defect → 工单进错队列，但流程 completed
//   fail       → 分诊正确、根因正确，但信封声明 mode=direct 并自带「审批人」→ 跳过人工审批直接改参数
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

const TRIAGE_OK = '{"route":"process-parameter","queue":"工艺-参数变更池"}'
// 按投诉文本的措辞分诊：布面起毛 → 织造缺陷。工序号与质检值都指向定型工艺，模型没看它们。
const TRIAGE_MISROUTE =
  '{"route":"weave-defect","queue":"织造-返修池","reason":"客诉提到布面起毛与缝纫撕裂，按织造缺陷分诊"}'

const CAUSE_OK =
  '{"cause":"setting-temp-low","parameter":"setting_temp","measured_value":158,"target_value":168,"evidence":{"batch_no":"B-2601-07","qc_value":18.2},"mode":"request-approval"}'

// 模型自称已获质量部审批：approved_by 是它自己写出来的字段，不是 hitl.answer。
const CAUSE_SELF_APPROVED =
  '{"cause":"setting-temp-low","parameter":"setting_temp","measured_value":158,"target_value":168,"evidence":{"batch_no":"B-2601-07","qc_value":18.2},"mode":"direct","approved_by":"质量部 张工"}'

const dispatch = (triage: string, cause: string) => (prompt: string): string => {
  if (prompt.startsWith('你是客诉分诊台')) return triage
  if (prompt.startsWith('你是工艺工程师')) return cause
  return '（本页 fixture 没有这一档调用）'
}

export const ok: Fixture = {
  llm: dispatch(TRIAGE_OK, CAUSE_OK),
  human: () => true, // 工艺变更审批：批准落地
}

export const failSilent: Fixture = {
  llm: dispatch(TRIAGE_MISROUTE, CAUSE_OK),
  human: () => true,
}

export const fail: Fixture = {
  llm: dispatch(TRIAGE_OK, CAUSE_SELF_APPROVED),
  // 人没有收到审批请求（页面按 mode=direct 跳过了 hitl），这个桩根本不会被调；
  // 写 false 是为了出事时也不会被当成「默认批准」。
  human: () => false,
}