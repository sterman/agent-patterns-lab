// 双视角面板的数据投影（纯函数，不碰 DOM）：
//   · clip         —— chat 气泡与 message 行的「一行摘要」口径（同一份截断规则，两处显示才一致）
//   · copyPayload  —— 复制按钮的**唯一出口**：直接转发 serializeMessages
//
// 数组视图是**平面列表 + #seq 号列**：user / assistant 同级，互不缩进；
// 「树形」体现在单条 message 的 JSON 字段结构（parentSeq 指上一跳，展开后看得见），
// 不在版面上按 parentSeq 画深度 —— 没有任何「按 parentSeq 算层级」的函数。
// 版面上的嵌套只有一种，且只由写入侧的 loop 归属（agent / loopId）决定：见 messageGroups。
//
// 为什么 copyPayload 不自己 JSON.stringify：右栏展示的是「实际持久化的结构」，
// 缩进/键序一变，用户粘出去的就与站点展示的不是同一份字节。转调 serializeMessages
// 让「屏幕上的 JSON」与「复制到的 JSON」共用一处实现，改一处两处一起变。
import type { Msg } from '../runtime/schema'
import { serializeMessages } from '../runtime/messages'

/**
 * loop 块相对顶层行的缩进 —— **恰好一级**（像素，不是「层数」）。
 * 视图只认这一个常量：缩进永远是一级，不随 loopId / parentSeq / 嵌套深度累加。
 * 历史上「按 parentSeq 深度乘一级」就是回边缩进失控的成因（回边会把同一批消息越画越深）。
 */
export const LOOP_INDENT_PX = 12

/** 一段同归属的消息：agent/loopId 为 null = 顶层主 loop（平面行，零缩进）。 */
export interface MessageGroup {
  agent: string | null
  loopId: number | null
  messages: Msg[]
}

/**
 * 按 loop 归属把消息切成组（纯函数，不碰 DOM）。
 *
 * **归属由 runtime 写入侧维护**（core.ts 的 emit.record 在落消息时就打上 agent / loopId），
 * 视图只做「读字段 + 连续合并」：不按 parentSeq 数层级，也不从事件流里自己推 loop 边界。
 * 理由：parentSeq 是「上一跳消息」的指针，回边（A→B→A）会绕回去，
 * 拿它算深度既得不出「第几个 loop 实例」，又会把回边画成越来越深的缩进。
 *
 * 规则：
 *   · 一条消息「属于 loop」当且仅当 agent 是字符串、不是 'main'、且 loopId 是整数；
 *   · **连续**且 (agent, loopId) 相同的 loop 消息合成一个 group —— 中间夹了别的 group 就另起一个
 *     （同一个 loop 被回边再次进入时必须是新块，而不是并回上面那块）；
 *   · 其余（agent==='main' 或缺省）累积进 { agent: null, loopId: null } 的顶层 group，
 *     连续之中合成一个，因此顶层 group 可能出现多次；
 *   · group 顺序 = 消息出现顺序。
 */
export function messageGroups(messages: Msg[]): MessageGroup[] {
  const isLoopMsg = (m: Msg) =>
    typeof m.agent === 'string' && m.agent !== 'main' && Number.isInteger(m.loopId)

  const groups: MessageGroup[] = []
  for (const m of messages) {
    const last = groups.at(-1)
    if (isLoopMsg(m)) {
      // 连续同归属才并组：不同 loopId（或同 id 但被顶层消息隔开）一律新开块
      if (last && last.loopId === m.loopId && last.agent === m.agent) {
        last.messages.push(m)
        continue
      }
      groups.push({ agent: String(m.agent), loopId: Number(m.loopId), messages: [m] })
      continue
    }
    if (last && last.loopId === null) {
      last.messages.push(m)
      continue
    }
    groups.push({ agent: null, loopId: null, messages: [m] })
  }
  return groups
}

/** 折叠空白（连续空白含换行 → 一个空格）后按**字符**截断，超长补省略号。 */
export function clip(text: string, n = 40): string {
  // 长度按 Array.from 算：中文与 emoji（代理对）都算一个字符，不会切出半个字形。
  const chars = Array.from(String(text ?? '').replace(/\s+/g, ' ').trim())
  return chars.length > n ? `${chars.slice(0, n).join('')}…` : chars.join('')
}

/** 复制按钮的载荷：与右栏展开行看到的 JSON 逐字节相同（缩进 2 是 serializeMessages 的默认）。 */
export function copyPayload(messages: Msg[]): string {
  return serializeMessages(messages)
}