// 联动高亮的「到点自动熄灭」控制器：点一条消息/一个事件 → 三处同时高亮，2 秒后一起淡出。
//
// 为什么单独一个模块而不是写在 App.vue 里：
//   「重复 set 只保留最后一次」「dispose 幂等且之后不再回调」是两条容易写错的判据，
//   抽成不碰 DOM 的纯计时器对象后，用 fake timers 就能逐条钉住（不用挂载组件）。
import type { Ev } from '../runtime/schema'

export interface LinkHighlight {
  /** 开始/重置计时：重复调用只保留最后一次（连点不会提前熄灭） */
  set(): void
  /** 立即清掉高亮并取消计时 */
  clear(): void
  /** 卸载时调用：幂等，之后 set 不再复活计时器 */
  dispose(): void
}

export function createLinkHighlight(ms: number, onClear: () => void): LinkHighlight {
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  return {
    set() {
      if (disposed) return
      cancel()
      timer = setTimeout(() => {
        // 先摘掉句柄再回调：回调里若再 set，不会清到一个已经烧完的定时器。
        timer = null
        if (disposed) return
        onClear()
      }, ms)
    },
    clear() {
      cancel()
    },
    dispose() {
      if (disposed) return
      disposed = true
      cancel()
    },
  }
}

/** 点一行时的联动目标：事件日志里高亮哪一行（必填）+ chat / message 树点亮哪条消息（可空）。 */
export interface LinkTarget {
  eventIndex: number
  seq: number | null
}

/**
 * 点任意事件行 / state 日志行时的联动目标：**任何事件都能高亮它自己所在的行**；
 * 只有 message 事件才有 seq（chat 与 message 树按 seq 索引）。
 *
 * 为什么要这条判据：state 日志的每一行都带 eventIndex，点它就应该回到事件日志里对应那行；
 * 早先的实现「非 message 事件直接 return」，于是 state 行是死交互（cursor:pointer 骗人）。
 * 越界下标返回 null：没什么可高亮的，别静默点亮别处。
 */
export function linkTargetOf(events: Ev[], index: number): LinkTarget | null {
  const ev = events[index]
  if (!ev) return null
  return { eventIndex: index, seq: ev.type === 'message' ? Number(ev.seq) : null }
}