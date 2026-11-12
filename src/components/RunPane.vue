<script setup lang="ts">
// 运行结果栏：事件日志 + 三个成本比值 + 错误/违约横幅。
// 三个 `data-testid`（event-log / cost-ratio / error-banner）与全部 data-* 属性逐字沿用 v5 的 App.vue：
// 门 3 的 `e2e:cost-render-matches-events`（现为静态门）与门 2b 的证据口径都读这些属性。
import { ref, watch } from 'vue'
import type { Ev } from '../runtime/schema'
import type { CostBreakdown } from '../runtime/cost'

const props = defineProps<{
  events: Ev[]
  cost: CostBreakdown | null
  violations: string[]
  errorText: string | null
  runId: number
  taskId?: string
  /** 三向联动：右栏 state 日志 / 中栏 chat 点中的那条事件在这一行上（再点一次事件日志反向联动） */
  linkedEventIndex: number | null
}>()

const emit = defineEmits<{ 'select-event': [eventIndex: number] }>()

const logRef = ref<HTMLElement | null>(null)

/**
 * 只有 message 事件可点：事件日志与消息数组的对应关系只在这类事件上成立
 * （其它类型的行点了也没有「联动目标」，勉强响应只会让人以为点了没反应）。
 * 父层 onSelectEvent 还会再按 type 判一次 —— 两侧都判，改坏一处也不会静默联动错。
 */
function onRowClick(event: Ev, index: number) {
  if (event.type === 'message') emit('select-event', index)
}

// 联动定位：别人点了某条消息，事件日志滚到对应行。SSR 没有 window，渲染期不碰它。
watch(
  () => props.linkedEventIndex,
  (index) => {
    if (index === null || typeof window === 'undefined') return
    const node = logRef.value?.querySelector<HTMLElement>(`[data-event-index="${index}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  },
)

/** 事件一行：`type` 一列 + 其余字段 k=v（与 v5 同一投影，别改顺序）。 */
function fields(event: Ev): string {
  return Object.entries(event)
    .filter(([key]) => key !== 'type')
    .map(([key, value]) => `${key}=${value}`)
    .join(' ')
}
</script>

<template>
  <div class="pane run-pane">
    <div class="run-head">
      <h2 class="run-title">运行结果</h2>
      <span class="run-count">{{ events.length }} 条事件</span>
    </div>

    <p v-if="cost" data-testid="cost-ratio" class="ratios">
      <!-- 每个比值元素都带 data-ratio + data-task-id：门 3（e2e:cost-render-matches-events）逐个重算并比对。
           三个数的分母各不相同，不许横向比较；mock 阶段一律标「未实测」，不是 token 倍数。 -->
      <span data-ratio="step" :data-task-id="taskId ?? ''" class="ratio">步进放大 ≈{{ cost.stepRatio }}×</span>
      <span v-if="cost.premiumRatio !== null" data-ratio="premium" :data-task-id="taskId ?? ''" class="ratio">
        对比单次直调 ≈{{ cost.premiumRatio }}×
      </span>
      <span data-ratio="work" :data-task-id="taskId ?? ''" class="ratio">
        空转 {{ cost.workRatio }}×（handoff {{ cost.handoffs }} / 调用 {{ cost.calls }}）
      </span>
    </p>

    <p v-if="violations.length || errorText" data-testid="error-banner" class="error-banner">
      {{ violations.length ? '契约违规：' + violations.join(' / ') : errorText }}
    </p>

    <p v-if="!events.length && !violations.length && !errorText" class="run-empty">
      还没跑过：点「运行」或「跑失效态」，这一页的事件流会逐条落到这里。
    </p>

    <!-- `data-event-index` = 事件在下标里的位置：右栏 state 日志点一行就按它回到这里。 -->
    <ol ref="logRef" data-testid="event-log" class="event-log" :data-run-id="runId">
      <li
        v-for="(event, i) in events"
        :key="i"
        :data-event-index="i"
        :class="{ 'is-linked': linkedEventIndex === i, 'is-clickable': event.type === 'message' }"
        @click="onRowClick(event, i)"
      >
        <code>{{ event.type }}</code>
        <span>{{ fields(event) }}</span>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.run-pane {
  /* 结果栏：标题/比值/横幅固定，事件日志在自己的滚动区里增长。
     面板本身也允许纵向滚动，窄屏（堆叠）下不至于把内容切掉。 */
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
}
.run-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
}
.run-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
}
.run-count {
  font: 13px ui-monospace, monospace;
  color: var(--muted);
}
.ratios {
  margin: 0 0 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
}
.ratio {
  font: 13px ui-monospace, monospace;
  color: var(--muted);
}
.error-banner {
  margin: 0 0 8px;
  color: #b3261e;
  font: 13px/1.6 ui-monospace, monospace;
  overflow-wrap: anywhere;
}
.run-empty {
  margin: 6px 0;
  color: var(--muted);
  font-size: 15px;
}
.event-log {
  margin: 0;
  padding: 0 0 8px;
  list-style: none;
  font: 13px/1.7 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.event-log li {
  display: flex;
  gap: 8px;
  padding: 2px 0;
  border-bottom: 1px dashed var(--line);
  min-width: 0;
}
.event-log code {
  color: var(--muted);
  flex: none;
}
.event-log span {
  min-width: 0;
  overflow-wrap: anywhere;
}
/* message 行可点（点它 → 三向联动）；其它行不给 pointer，免得以为点了能有反应。 */
.event-log li.is-clickable {
  cursor: pointer;
}
/* 联动高亮：描边 + 底色，与 chat / message 树同一套视觉（不用动画）。 */
.event-log li.is-linked {
  outline: 2px solid #2f6feb;
  outline-offset: -2px;
  background: rgba(47, 111, 235, 0.08);
}
/* 旧的三栏断点（1100px）随布局重构删除：现在栅格断点只有 1280px 一处（见 App.vue）。 */
</style>