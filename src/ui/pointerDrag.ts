// 指针拖拽的小状态机：把 pointerdown / pointermove / pointerup 三段拆成可单独喂事件的纯逻辑。
//
// 为什么不用组件的 @pointermove：拖到分割线外面（甚至拖出窗口）时指针已经不在那个元素上了，
// 事件收不到、拖拽就会「黏住」。所以真正的监听挂在 window 上（见 SplitHandle.vue），
// 而「起止状态 + 位移」这一层放在这里 —— 它不碰 DOM，Node 侧可以只喂 {clientX, clientY} 验行为。
//
// 契约（SplitHandle 与单测共同依赖）：
//   · begin() 记 origin、active=true，并回调 onStart；
//   · move() 未 active 时返回 false 且**不回调**（松开后迟到的 pointermove 不许再改尺寸）；
//   · end() 幂等：未 active 时是 no-op（pointerup + pointercancel 可能都到，不该回调两次）。
export interface PointerLike {
  clientX: number
  clientY: number
}

export interface DragOpts {
  /** 拖拽轴：竖线只看 clientX，横线只看 clientY */
  axis: 'x' | 'y'
  onStart?: () => void
  /** 相对本次 begin 的累计位移（px），不是两次事件之间的增量 */
  onDelta: (delta: number) => void
  onEnd?: () => void
}

export interface DragHandleState {
  readonly active: boolean
  begin(e: PointerLike): void
  /** 返回本次 move 是否被消费（false = 没在拖，调用方可以据此决定要不要 preventDefault） */
  move(e: PointerLike): boolean
  end(): void
}

export function createPointerDrag(opts: DragOpts): DragHandleState {
  let origin = 0
  let active = false
  const coord = (e: PointerLike) => (opts.axis === 'x' ? e.clientX : e.clientY)

  return {
    get active() {
      return active
    },
    begin(e) {
      origin = coord(e)
      active = true
      opts.onStart?.()
    },
    move(e) {
      if (!active) return false
      opts.onDelta(coord(e) - origin)
      return true
    },
    end() {
      if (!active) return
      active = false
      opts.onEnd?.()
    },
  }
}