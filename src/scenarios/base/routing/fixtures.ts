// 本页专属 fixture：ok / failSilent 两态都由本页触发，不靠全局关键词兜底。
// failSilent 是 silent 的专项档（档名不是通用档 "fail"）：流程会照常跑完，坏在分类这一步。
// 这里不写 expect 字段 —— 失效只由事件流证明，不靠 fixture 自己声明。
import type { Fixture } from '../../../runtime/mock'

const CLASSIFY = '你是客服中台的工单分流器'
const REFUND = '你在退款工单线'
const LOGISTICS = '你在物流线'
const TECH = '你在技术线'

// 抓到没覆盖的 prompt 就抛：宁可红在「fixture 没命中」，也不要悄悄落到兜底桩上假装绿。
const miss = (prompt: string): never => {
  throw new Error(`fixture:unmatched-prompt:${prompt.slice(0, 12)}`)
}

export const ok: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    // 分类器把「重复扣款退费」正确地派到退款工单线。
    if (prompt.startsWith(CLASSIFY)) return 'refund'
    if (prompt.startsWith(REFUND)) return '退款工单已建 ticket=T-1042'
    if (prompt.startsWith(LOGISTICS)) return '包裹 8 月 4 日已从杭州仓发出，当前在派送中。'
    if (prompt.startsWith(TECH)) return '请补充 App 版本与登录账号，我们按版本排查。'
    return miss(prompt)
  },
}

export const failSilent: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    // 分类器盯着「订单号」把退款诉求判成物流线：它自信地答了一个标签，没有任何报错。
    // 物流线的答复格式完全合法，只是少了这张工单必须有的退款工单号。
    if (prompt.startsWith(CLASSIFY)) return 'logistics'
    if (prompt.startsWith(REFUND)) return '退款工单已建 ticket=T-1042'
    if (prompt.startsWith(LOGISTICS)) return '已按订单号查件：包裹在派送中，详情见 App 我的订单。'
    if (prompt.startsWith(TECH)) return '请补充 App 版本与登录账号，我们按版本排查。'
    return miss(prompt)
  },
}