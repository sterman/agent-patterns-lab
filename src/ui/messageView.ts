// 双视角面板的数据投影（纯函数，不碰 DOM）：
//   · clip         —— chat 气泡与 message 行的「一行摘要」口径（同一份截断规则，两处显示才一致）
//   · copyPayload  —— 复制按钮的**唯一出口**：直接转发 serializeMessages
//
// 数组视图是**平面列表 + #seq 号列**：user / assistant 同级，互不缩进；
// 「树形」体现在单条 message 的 JSON 字段结构（parentSeq 指上一跳，展开后看得见），
// 不在版面上画层级，所以这里没有「按深度算层级」的函数。
//
// 为什么 copyPayload 不自己 JSON.stringify：右栏展示的是「实际持久化的结构」，
// 缩进/键序一变，用户粘出去的就与站点展示的不是同一份字节。转调 serializeMessages
// 让「屏幕上的 JSON」与「复制到的 JSON」共用一处实现，改一处两处一起变。
import type { Msg } from '../runtime/schema'
import { serializeMessages } from '../runtime/messages'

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