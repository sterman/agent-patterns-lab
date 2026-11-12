// 右栏下段的「state / 记忆 / 行为」日志：把事件流里与状态变化相关的几类事件折成一行行摘要。
//
// memory 的 diff 判据：**只有紧跟快照之前那条 memory.write 的 key 才是被（重新）写入的键**。
//   src/runtime/core.ts:95-99 是这条判据的唯一依据：emit 收到 memory.write 时先 push 事件，
//   紧接着 push 一条 state.snapshot —— 所以每条快照都能在历史上看到「它是被哪一次写触发的」，
//   被重写的键就写在 events[i-1].key 里。
//   → 不在上一条快照里 = added；
//   → 在上一条快照里且等于 triggerKey = modified（覆盖写；这是唯一能证明「又写了一次」的证据）；
//   → 在上一条快照里但**不是** triggerKey = 这次没有任何变化，不出行（否则每条快照都会把全量键
//     重复报一遍 modified，日志被无变化的行淹没）；
//   → 上一条有、这一条没有 = removed（真实 runtime 的键集只增不减，但 diff 函数要能处理任意输入）。
//
// 纯函数、不碰 DOM：三色 diff 的判定必须能在 Node 侧单测，而不是埋进组件的模板里。
import type { Ev } from '../runtime/schema'

export type StateLogKind = 'added' | 'modified' | 'removed' | 'read-hit' | 'read-miss' | 'guard' | 'hitl' | 'note'

export interface StateLogEntry {
  kind: StateLogKind
  /** memory 相关的键（added / modified / removed / read-* 才有） */
  key?: string
  text: string
  /** 原始事件下标：点这一行要能把事件日志定位到同一处 */
  eventIndex: number
}

/** 快照里的 memory 字段是 string[]（schema 契约），坏数据一律当空集，不让面板抛。 */
function keysOf(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : []
}

export function buildStateLog(events: Ev[]): StateLogEntry[] {
  const out: StateLogEntry[] = []
  // 上一条快照的键集：第一条与空集比（所以首次写入一律是 added，不是 modified）。
  let prev: string[] = []

  events.forEach((e, eventIndex) => {
    if (e.type === 'state.snapshot') {
      const memory = keysOf(e.memory)
      const prevSet = new Set(prev)
      const nextSet = new Set(memory)
      // 快照由紧挨着它的那次写触发（core.ts:95-99）；没有前置写（首条 / 手工构造）就没有 triggerKey。
      const trig = events[eventIndex - 1]
      const triggerKey = trig?.type === 'memory.write' ? String(trig.key) : null

      for (const key of memory) {
        if (!prevSet.has(key)) {
          out.push({ kind: 'added', key, text: `state.snapshot added key=${key}`, eventIndex })
        } else if (key === triggerKey) {
          out.push({ kind: 'modified', key, text: `state.snapshot modified key=${key}`, eventIndex })
        }
        // 两边都在且不是 triggerKey：本次没有变化，不产出条目。
      }
      for (const key of prev) {
        if (!nextSet.has(key)) out.push({ kind: 'removed', key, text: `state.snapshot removed key=${key}`, eventIndex })
      }
      prev = memory
      return
    }

    if (e.type === 'memory.read') {
      // 命中与否进文案而不是只靠颜色：颜色在深色/浅色与色盲下都可能丢信息。
      const hit = e.hit === true
      out.push({
        kind: hit ? 'read-hit' : 'read-miss',
        key: String(e.key),
        text: `memory.read key=${String(e.key)} hit=${hit}`,
        eventIndex,
      })
      return
    }

    if (e.type === 'guard.block') {
      out.push({ kind: 'guard', text: `guard.block rule=${String(e.rule)}`, eventIndex })
      return
    }

    if (e.type === 'hitl.ask') {
      out.push({ kind: 'hitl', text: `hitl.ask question=${String(e.question)}`, eventIndex })
      return
    }

    if (e.type === 'note') {
      out.push({ kind: 'note', text: `note ${String(e.text)}`, eventIndex })
    }
  })

  return out
}