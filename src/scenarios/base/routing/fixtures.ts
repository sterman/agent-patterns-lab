// 本页专属 fixture：ok / failSilent 两态都由本页触发，不靠全局关键词兜底。
// failSilent 是 silent 的专项档（档名不是通用档 "fail"）：流程会照常跑完，坏在分类这一步。
// 这里不写 expect 字段 —— 失效只由事件流证明，不靠 fixture 自己声明。
import type { Fixture } from '../../../runtime/mock'

const CLASSIFY = '分类：'
const BILLING = '账单：开退款工单'
const SUPPORT = '客服：回常见问题'

// 抓到没覆盖的 prompt 就抛：宁可红在「fixture 没命中」，也不要悄悄落到兜底桩上假装绿。
const miss = (prompt: string): never => {
  throw new Error(`fixture:unmatched-prompt:${prompt.slice(0, 12)}`)
}

export const ok: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    if (prompt.startsWith(CLASSIFY)) return 'billing'
    if (prompt === BILLING) return '退款工单已建 ticket=T-1042'
    if (prompt === SUPPORT) return '这是常见问题：账单类请求请到账单页自助提交，客服这边只能转述流程。'
    return miss(prompt)
  },
}

export const failSilent: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    // 分类器把「重复扣款怎么退」判成客服类：它自信地答了一个标签，没有任何报错。
    if (prompt.startsWith(CLASSIFY)) return 'support'
    if (prompt === BILLING) return '退款工单已建 ticket=T-1042'
    if (prompt === SUPPORT) return '这是常见问题：账单类请求请到账单页自助提交，客服这边只能转述流程。'
    return miss(prompt)
  },
}