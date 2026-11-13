// 本页专属 fixture：ok / fail 两态都由本页触发，不靠全局关键词兜底。
// fail 的输入与任务都合法（同一份任务、同样的三个分支）—— 失败来自「模式不适配」，
// 不是「输入坏了」：导语分支拿不到事实分支的输出，是隐藏依赖被并行打断。
import type { Fixture } from '../../../runtime/mock'

const FACT = '你是运营数据助理'
const LEAD = '你是公众号编辑'
const CAPTION = '你是设计助理'

export const ok: Fixture = {
  simulatedLatencyMs: 120,
  // 三个分支收到的是同一批无状态 prompt；导语分支「碰巧」自带事实串，
  // 归并校验因此通过 —— 这正是隐藏依赖在 ok 档里看不出来的原因。
  llm: (prompt) => {
    if (prompt.startsWith(FACT)) return 'fact:复购率 42%'
    if (prompt.startsWith(LEAD)) return '导语：fact:复购率 42% 值得强调'
    if (prompt.startsWith(CAPTION)) return '配图：复购率近 6 个月走势折线图'
    return ''
  },
}

export const fail: Fixture = {
  simulatedLatencyMs: 120,
  // 事实分支照样给出事实；导语分支在并行里没拿到上游事实，写了一句泛泛的好话。
  // 分支的输出格式都合法，唯一的问题是导语里没有事实 —— 只有归并校验能看见。
  llm: (prompt) => {
    if (prompt.startsWith(FACT)) return 'fact:复购率 42%'
    if (prompt.startsWith(LEAD)) return '导语：本期表现不错'
    if (prompt.startsWith(CAPTION)) return '配图：复购率近 6 个月走势折线图'
    return ''
  },
}