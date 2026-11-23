<script setup lang="ts">
// 一条分割线：pointer 拖拽 + 键盘微调 + 双击 / Home 复位。
//
// 这个组件**不持尺寸状态**：它只把「相对拖拽起点的累计位移」emit 给 App.vue，
// 由 App.vue 用 src/ui/splitLayout.ts 的纯函数换算出新的树宽 / 说明区高度 / 三栏权重。
// 这样四条线共用一套换算，尺寸也不再散落在四份组件状态里。
//
// 事件锚在 window 上的理由：拖到线外面（甚至拖出窗口）时指针已不在本元素上，@pointermove 收不到，
// 拖拽会「黏住」。begin 时 add、end 时 remove —— 不拖的时候 window 上没有任何监听。
// 所有 window/document 访问都带 typeof 守卫：SSR（createSSRApp + renderToString）会渲染本组件，
// 那边没有 window，不能在 setup / 渲染期碰它。
import { computed, onBeforeUnmount, ref } from 'vue'
import { createPointerDrag, type DragHandleState } from '../ui/pointerDrag'

type Which = 'a' | 'b' | 'c' | 'd'

const props = defineProps<{ which: Which; orientation: 'vertical' | 'horizontal' }>()
const emit = defineEmits<{ start: []; move: [delta: number]; end: []; reset: [] }>()

/** 键盘微调步长（px 或 百分点，由 App.vue 的换算决定量纲）。 */
const STEP = 16

/**
 * testid 走**字面量表**而不是 `'split-' + which` 拼串：
 * 构建产物里必须能逐个搜到 `split-a`…`split-d` 这几个字节（tests/ui-shell.test.ts 判入口 chunk），
 * 拼串只留下 `split-` 前缀，产物层判据就搜不到了。
 */
const TESTIDS: Record<Which, string> = { a: 'split-a', b: 'split-b', c: 'split-c', d: 'split-d' }
const NAMES: Record<Which, string> = {
  a: '场景树与主区',
  b: '场景说明与下方三栏',
  c: '代码栏与聊天栏',
  d: '聊天栏与 message 栏',
}

const testid = computed(() => TESTIDS[props.which])
const label = computed(() => `${NAMES[props.which]}之间的分隔线，可拖拽，方向键微调，双击或 Home 复位`)
const dragging = ref(false)

let drag: DragHandleState | null = null
let pointerId: number | null = null

function bodyElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return document.body ?? null
}

/** 拖拽期的全局样式：光标保持在手型上、并且禁掉选区（否则拖过文字会选中一大片蓝色）。 */
function setBodyDragging(on: boolean) {
  const body = bodyElement()
  if (!body) return
  body.style.cursor = on ? (props.orientation === 'horizontal' ? 'row-resize' : 'col-resize') : ''
  body.classList.toggle('is-splitting', on)
}

function detach() {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointermove', onWindowMove)
  window.removeEventListener('pointerup', onWindowUp)
  window.removeEventListener('pointercancel', onWindowUp)
}

function onWindowMove(e: PointerEvent) {
  drag?.move(e)
}

function onWindowUp() {
  drag?.end()
}

function onPointerDown(e: PointerEvent) {
  // 只认主键（右键/中键不启动拖拽，避免"按住右键就调布局"）。
  if (e.button !== 0) return
  e.preventDefault()
  const target = e.currentTarget as Element | null
  try {
    // 指针捕获：拖出元素甚至拖出窗口时事件仍回到本元素；不支持时靠 window 监听兜底。
    if (target && 'setPointerCapture' in target && e.pointerId !== undefined) {
      ;(target as Element).setPointerCapture(e.pointerId)
      pointerId = e.pointerId
    }
  } catch {
    // 捕获失败不影响拖拽（window 监听已经够用）。
  }

  drag = createPointerDrag({
    axis: props.orientation === 'horizontal' ? 'y' : 'x',
    onStart: () => {
      dragging.value = true
      setBodyDragging(true)
      emit('start')
    },
    onDelta: (delta) => emit('move', delta),
    onEnd: () => {
      dragging.value = false
      setBodyDragging(false)
      detach()
      emit('end')
    },
  })
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onWindowMove)
    window.addEventListener('pointerup', onWindowUp)
    window.addEventListener('pointercancel', onWindowUp)
  }
  drag.begin({ clientX: e.clientX, clientY: e.clientY })
}

function onKeyDown(e: KeyboardEvent) {
  const vertical = props.orientation === 'vertical'

  /**
   * 方向键微调要「先重抓基线、再发位移」，所以这里两步一起做，绝不能只发 move。
   *
   * 为什么：App.vue 的基线只在 start 事件里抓（onSplitStart 记下当时的尺寸），
   * 而 move 给的位移是**相对本次起点**的累计量，App.vue 永远按「基线 + 位移」算绝对值。
   * 只发 move 就会沿用上一次 pointerdown 时抓的旧基线 —— 实测双击复位把树宽拉回 260 之后
   * 按一次 ArrowRight，旧基线还停在 300，于是算出 300 + 16 = 316 而不是 260 + 16 = 276（跳 56）。
   * 每次按键先 start，基线就等于当前尺寸，微调才是可靠的 ±STEP。
   */
  const nudge = (delta: number) => {
    emit('start')
    emit('move', delta)
  }

  if (e.key === 'Home') {
    e.preventDefault()
    // 复位是绝对赋值（回默认值），不经过基线，所以这里**不能**发 start。
    emit('reset')
    return
  }
  // 竖线用左右键、横线用上下键：方向与线的可见位移一致（左/上 = 变小）。
  if (vertical && e.key === 'ArrowLeft') {
    e.preventDefault()
    nudge(-STEP)
  } else if (vertical && e.key === 'ArrowRight') {
    e.preventDefault()
    nudge(STEP)
  } else if (!vertical && e.key === 'ArrowUp') {
    e.preventDefault()
    nudge(-STEP)
  } else if (!vertical && e.key === 'ArrowDown') {
    e.preventDefault()
    nudge(STEP)
  }
}

function onDoubleClick() {
  emit('reset')
}

onBeforeUnmount(() => {
  detach()
  if (pointerId !== null) pointerId = null
  if (dragging.value) setBodyDragging(false)
})
</script>

<template>
  <!--
    role=separator + tabindex=0 + aria-orientation：键盘与屏读都能识别这是一条可调的分隔。
    data-divides 说明它分的是「列」(column) 还是「行」(row)，与 aria-orientation 一一对应：
    竖线分开左右两列（aria-orientation=vertical），横线分开上下两行（horizontal）。
    注意本组件**不写 display**：窄屏隐藏 / 桌面显示由 App.vue 的全局样式按断点决定
    （组件里写 display 会因 scoped 选择器权重更高而让窄屏的 display:none 失效）。
  -->
  <div
    :data-testid="testid"
    role="separator"
    :aria-orientation="orientation"
    :aria-label="label"
    :data-divides="orientation === 'horizontal' ? 'row' : 'column'"
    tabindex="0"
    class="split"
    :class="[`split-${which}`, { 'is-dragging': dragging }]"
    @pointerdown="onPointerDown"
    @keydown="onKeyDown"
    @dblclick="onDoubleClick"
  ></div>
</template>

<style scoped>
.split {
  flex: 0 0 var(--split-hit);
  position: relative;
  background: transparent;
  touch-action: none;
  cursor: col-resize;
  /* 让线的可点区域覆盖整条边，视觉上仍然只有中间 2px 的高亮。 */
  align-self: stretch;
  z-index: 5;
}
.split-b {
  cursor: row-resize;
}
.split::after {
  content: '';
  position: absolute;
  background: var(--fg);
  opacity: 0;
  transition: opacity 0.12s ease;
}
.split-a::after,
.split-c::after,
.split-d::after {
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
}
.split-b::after {
  left: 0;
  right: 0;
  top: 50%;
  /* 静止态就有一条实线：与 A/C/D 的静态边界同宽同色（--split-w / --split-color）。
     A/C/D 的静态线来自相邻格的 border-right/border-left，B 两侧是 flex 兄弟格、桌面段
     把 doc-area 的 border-bottom 与 .cell 的 border-top 都归零了，所以静态线只能由自己给。
     2px / --fg 留给 hover / 拖拽 / 键盘聚焦（加深），静止不可透明。 */
  height: var(--split-w);
  background: var(--split-color);
  opacity: 1;
  transform: translateY(-50%);
}
/* hover / 拖拽 / 键盘聚焦：在静态线之上加深一档（2px + --fg）—— 可选项，静止已有 1px 实线。 */
.split-b:hover::after,
.split-b.is-dragging::after,
.split-b:focus-visible::after {
  height: 2px;
  background: var(--fg);
}
.split:hover::after,
.split.is-dragging::after,
.split:focus-visible::after {
  opacity: 1;
}
.split:focus-visible {
  outline: 2px solid var(--fg);
  outline-offset: -2px;
}
</style>