// 消息域投影：把事件流里的 `message` 事件归一化成「可持久化的消息数组」。
// 纯函数、不碰 DOM —— 双视角面板的「持久化结构」直接调 serializeMessages 出 JSON。
import type { Ev, Msg, Role } from './schema'

// 父指针的语义（决定这棵树怎么长）：
//   assistant 是对**上一次请求**的回复        → 父 = 最近一条 user
//   user（人工通道的回答）是在回答**挂着的那条 system 提示** → 父 = 最近的 system，用掉即清
//   其余（system / tool）都挂在此前最近一条 assistant 上 → 父 = 最近一条 assistant
// 这样「一问一答」自然成链，人工通道问/答各挂各的，不会塌成一条直线。
const NONE: { system: number | null; user: number | null; assistant: number | null } = {
  system: null,
  user: null,
  assistant: null,
}

export function toMessages(events: Ev[]): Msg[] {
  const out: Msg[] = []
  const last = { ...NONE }
  events.forEach((e, eventIndex) => {
    if (e.type !== 'message') return
    const role = e.role as Role
    let parentSeq: number | null = null
    if (role === 'assistant') parentSeq = last.user
    else if (role === 'user') {
      parentSeq = last.system ?? last.assistant
      last.system = null
    } else if (role === 'system') parentSeq = last.assistant
    else if (role === 'tool') parentSeq = last.assistant

    const msg: Msg = { seq: e.seq as number, role, content: String(e.content), eventIndex, parentSeq }
    if (e.tool_calls !== undefined) msg.tool_calls = e.tool_calls as Msg['tool_calls']
    if (e.tool_call_id !== undefined) msg.tool_call_id = String(e.tool_call_id)
    if (e.name !== undefined) msg.name = String(e.name)
    // loop 归属：事件上带了才复制（两个键都不写 = 老形态消息对象逐字节不变，手写 Msg 的老用例不受影响）。
    if (e.agent !== undefined) msg.agent = String(e.agent)
    if (e.loopId !== undefined) msg.loopId = Number(e.loopId)
    out.push(msg)
    if (role === 'system' || role === 'user' || role === 'assistant') last[role] = msg.seq
  })
  return out
}

/**
 * 序列化为 JSON 字符串（纯函数：同输入必同输出，不依赖 DOM / 时钟 / 随机）。
 * 默认缩进 2 —— 双视角面板要展示「实际持久化的结构」，可读性优先。
 */
export function serializeMessages(messages: Msg[], space = 2): string {
  return JSON.stringify(messages, null, space)
}