// 本页专属 fixture：ok / failSilent 两态都由本页触发，不靠全局关键词兜底。
// 两档的差别不在输入是否合法 —— 都是普通的对话历史 —— 而在**会话长度**：
// 短会话（2 轮）读窗口装得下当下需要的那条；长会话（4 轮）里旧条目先把窗口占满，
// 当下需要的第 4 条读不到（hit=false）。这正是「没有淘汰策略」在长会话上的真实表现。
import type { Fixture } from '../../../runtime/mock'

const ARCHIVE = '你是客服会话归档器'
const ANSWER = '根据记忆回答：'

export const ok: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    if (prompt.startsWith(ARCHIVE)) return '问：回答要多长？|答：简短\n问：退货怎么处理？|答：7 天无理由'
    if (prompt.startsWith(ANSWER)) return '退货政策是 7 天无理由'
    if (prompt.includes('回答要多长')) return '偏好：回答要简短'
    if (prompt.includes('退货怎么处理')) return '退货政策：7 天无理由'
    return ''
  },
}

// silent 档：流程 completed，坏在「读窗口被旧记忆占满」——只有质量门看得见。
export const failSilent: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    if (prompt.startsWith(ARCHIVE))
      return '问：回答要多长？|答：简短\n问：在做什么项目？|答：agent 教程站点\n问：周报什么时候发？|答：周五\n问：退货怎么处理？|答：7 天无理由'
    if (prompt.startsWith(ANSWER)) {
      // 读窗口里只有前两条旧记忆 → 回答落在旧偏好上，与退货政策无关
      return '按偏好：回答要简短；项目：agent 教程站点 → 建议看周报汇总'
    }
    if (prompt.includes('回答要多长')) return '偏好：回答要简短'
    if (prompt.includes('在做什么项目')) return '项目：agent 教程站点'
    if (prompt.includes('周报什么时候发')) return '偏好：周报周五发'
    if (prompt.includes('退货怎么处理')) return '退货政策：7 天无理由'
    return ''
  },
}