<script setup lang="ts">
// 运行结果栏：事件日志 + 三个成本比值 + 错误/违约横幅。
// 三个 `data-testid`（event-log / cost-ratio / error-banner）与全部 data-* 属性逐字沿用 v5 的 App.vue：
// 门 3 的 `e2e:cost-render-matches-events`（现为静态门）与门 2b 的证据口径都读这些属性。
import type { Ev } from '../runtime/schema'
import type { CostBreakdown } from '../runtime/cost'

defineProps<{
  events: Ev[]
  cost: CostBreakdown | null
  violations: string[]
  errorText: string | null
  runId: number
  taskId?: string
}>()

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

    <ol data-testid="event-log" class="event-log" :data-run-id="runId">
      <li v-for="(event, i) in events" :key="i">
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
/* 旧的三栏断点（1100px）随布局重构删除：现在栅格断点只有 1280px 一处（见 App.vue）。 */
</style>