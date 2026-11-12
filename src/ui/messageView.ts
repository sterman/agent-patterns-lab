// 双视角面板的数据投影（纯函数，不碰 DOM）：
//   · clip         —— chat 气泡与 message 行的「一行摘要」口径（同一份截断规则，两处显示才一致）
//   · depthOf      —— message 树的缩进层级（沿 parentSeq 数，树形状由 messages.ts 决定，这里只读）
//   · copyPayload  —— 复制按钮的**唯一出口**：直接转发 serializeMessages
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

/**
 * 沿 parentSeq 链向上数深度（根 = 0）。
 * 防环靠「最多 messages.length 步 + 访问集」双保险：父指针是数据里的普通字段，
 * 坏数据（互指、自指、指向不存在的 seq）不该让面板渲染卡死。
 */
export function depthOf(messages: Msg[], seq: number): number {
  const bySeq = new Map<number, Msg>()
  for (const m of messages) bySeq.set(m.seq, m)
  const start = bySeq.get(seq)
  if (!start) return 0

  const seen = new Set<number>([start.seq])
  let cur: Msg = start
  let depth = 0
  while (cur.parentSeq !== null && cur.parentSeq !== undefined) {
    if (depth >= messages.length) break
    const parent = bySeq.get(cur.parentSeq)
    // 父不可见（不在本页消息里）或成环：停在当前层，不把深度算成无限
    if (!parent || seen.has(parent.seq)) break
    seen.add(parent.seq)
    depth += 1
    cur = parent
  }
  return depth
}

/** 复制按钮的载荷：与右栏展开行看到的 JSON 逐字节相同（缩进 2 是 serializeMessages 的默认）。 */
export function copyPayload(messages: Msg[]): string {
  return serializeMessages(messages)
}