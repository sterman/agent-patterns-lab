// 本页专属 fixture：ok / fail 两态都由本页触发，不靠全局关键词兜底。
// 两档的工单都是**合法**的（catalog §8）：ok 用旧系统订单号，fail 用现行订单号。
// 失败不是输入坏了，是闸门里的规则定义停留在旧格式 —— 于是它拦下了一个完全合法的请求。
import type { Fixture } from '../../../runtime/mock'

export const ok: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    // 旧系统格式，恰好符合那条过期规则 → 闸门放行
    if (prompt.startsWith('抽取工单字段')) return 'order_id=ORD-1024'
    if (prompt.startsWith('受理退款')) return '已受理'
    return ''
  },
}

export const fail: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    // 现行格式（升级后的合法订单号）→ 过期规则不认识它，误判为非法
    if (prompt.startsWith('抽取工单字段')) return 'order_id=A-2024'
    if (prompt.startsWith('受理退款')) return '已受理'
    return ''
  },
}