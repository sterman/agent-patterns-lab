<script setup lang="ts">
// 中栏 chat 视图：把持久化消息数组按「人读得懂的对话」摆一遍（只读 props，不再解析事件流）。
//
// 数据同源的判据：本组件不认识 Ev，只认识 Msg —— 条数、角色、内容全部来自 App.vue 传进来的
// messages，所以「chat 有几条」与「message 树有几行」永远一起变（任何一侧自造数据都会当场对不上）。
//
// 四种角色的摆法（窄列 470px 设计）：
//   system    → 通栏灰条小字（它不是「对话」，是设定）
//   user      → 右对齐气泡，最大宽 86%
//   assistant → 左对齐气泡，带 tool_calls 时下方挂徽标行
//   tool      → 折叠卡：标题行「<工具名> · 输出 N 字」，点标题行展开/收起
import { ref, watch } from 'vue'
import type { Msg } from '../runtime/schema'

const props = defineProps<{
  messages: Msg[]
  hasRun: boolean
  linkedSeq: number | null
}>()

const emit = defineEmits<{ select: [seq: number] }>()

/** 超过这个字符数才给「展开/收起」按钮（气泡默认只露 9 行）。 */
const LONG = 200

// 展开态按 seq 记：数组而不是 Set —— ref 里换数组一定触发更新，不必赌集合代理的响应式细节。
const expandedBubbles = ref<number[]>([])
const openTools = ref<number[]>([])
const rootRef = ref<HTMLElement | null>(null)

const isLong = (m: Msg) => Array.from(m.content).length > LONG
/** tool 折叠卡的标题行：工具名取 msg.name（缺省 'tool'），N 是输出字符数（与 isLong / clip 同一口径：按字符，不按 UTF-16 码元）。 */
const toolTitle = (m: Msg) => `${m.name ?? 'tool'} · 输出 ${Array.from(m.content).length} 字`
const has = (list: number[], seq: number) => list.includes(seq)
const without = (list: number[], seq: number) => list.filter((x) => x !== seq)

function toggleBubble(seq: number) {
  expandedBubbles.value = has(expandedBubbles.value, seq)
    ? without(expandedBubbles.value, seq)
    : [...expandedBubbles.value, seq]
}

function toggleTool(seq: number) {
  openTools.value = has(openTools.value, seq) ? without(openTools.value, seq) : [...openTools.value, seq]
}

// 联动定位：右栏点了某条消息，中栏滚到对应气泡。SSR 里没有 window，也不该在渲染期碰它。
watch(
  () => props.linkedSeq,
  (seq) => {
    if (seq === null || typeof window === 'undefined') return
    const node = rootRef.value?.querySelector<HTMLElement>(`[data-seq="${seq}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  },
)

// 重跑后 seq 从 0 重排：按 seq 记的展开态必须一起清，否则「第 0 条展开」会复用上一轮的展开态。
watch(
  () => props.messages,
  () => {
    expandedBubbles.value = []
    openTools.value = []
  },
)
</script>

<template>
  <div ref="rootRef" class="pane chat-pane" data-testid="chat-log" data-region="chat">
    <!-- 标题行固定在顶部（不随消息滚走）：标题 + 条数在 .chat-head，滚动只发生在 .chat-body。 -->
    <div class="chat-head region-head">
      <h2 class="region-title">对话</h2>
      <span class="region-meta">{{ messages.length }} 条</span>
    </div>

    <div class="chat-body">
      <!-- 空态两档：没跑过 ≠ 跑过但这页没有消息域产出。两句话都必须真（不许造假数据顶上）。 -->
      <p v-if="!hasRun" class="chat-empty">先运行一次</p>
      <p v-else-if="messages.length === 0" class="chat-empty">该 page 无消息域产出</p>

      <ol v-else class="chat-list">
        <li
          v-for="m in messages"
          :key="m.seq"
          :data-seq="m.seq"
          :data-role="m.role"
          class="chat-item"
          :class="[`role-${m.role}`, { 'is-linked': m.seq === linkedSeq }]"
          @click="emit('select', m.seq)"
        >
          <!-- system：通栏灰条（设定不是对话，不套气泡） -->
          <p v-if="m.role === 'system'" class="sys-bar">{{ m.content }}</p>

          <!-- tool：折叠卡（输出可能很长，默认只露标题行） -->
          <div v-else-if="m.role === 'tool'" class="tool-card">
            <button type="button" class="tool-head" @click.stop="toggleTool(m.seq)">
              <span class="tool-title">{{ toolTitle(m) }}</span>
              <span class="tool-toggle">{{ has(openTools, m.seq) ? '收起' : '展开' }}</span>
            </button>
            <pre v-if="has(openTools, m.seq)" class="tool-body">{{ m.content }}</pre>
          </div>

          <!-- user / assistant：气泡 -->
          <template v-else>
            <div class="bubble" :class="`bubble-${m.role}`">
              <p class="bubble-text" :class="{ clipped: isLong(m) && !has(expandedBubbles, m.seq) }">{{ m.content }}</p>
              <button v-if="isLong(m)" type="button" class="bubble-more" @click.stop="toggleBubble(m.seq)">
                {{ has(expandedBubbles, m.seq) ? '收起' : '展开' }}
              </button>
            </div>
            <div v-if="m.tool_calls?.length" class="tool-calls">
              <span v-for="tc in m.tool_calls" :key="tc.id" class="tool-pill">{{ tc.name }}</span>
            </div>
          </template>
        </li>
      </ol>
    </div>
  </div>
</template>

<style scoped>
.chat-pane {
  /* 标题行固定、内容自己滚：滚动只发生在 .chat-body（页面级横向/纵向滚动都是零）。 */
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* 唯一的滚动容器：消息条数不定，滚动发生在栏内。 */
.chat-body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.chat-empty {
  margin: 6px 0;
  color: var(--muted);
  font-size: 15px;
}

.chat-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.chat-item {
  min-width: 0;
  border-radius: 8px;
  cursor: pointer;
}

/* 联动高亮：描边 + 底色，不用动画（动画在长列表里会廉价地同时跳很多个）。 */
.chat-item.is-linked {
  outline: 2px solid #2f6feb;
  outline-offset: 2px;
  background: rgba(47, 111, 235, 0.08);
}

/* system：通栏灰条，小字 */
.sys-bar {
  margin: 0;
  padding: 6px 10px;
  border-radius: 6px;
  background: rgba(127, 127, 127, 0.1);
  color: var(--muted);
  font: 13px / 1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  overflow-wrap: anywhere;
}

/* user / assistant 共用气泡底，靠对齐与底色区分 */
.bubble {
  position: relative;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  max-width: 100%;
  min-width: 0;
}

.role-user {
  display: flex;
  justify-content: flex-end;
}

.bubble-user {
  max-width: 86%;
  background: rgba(47, 111, 235, 0.1);
  border-color: rgba(47, 111, 235, 0.35);
}

.role-assistant {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.bubble-assistant {
  background: var(--panel);
}

.bubble-text {
  margin: 0;
  font-size: 15px;
  line-height: 1.65;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* 长文本：默认只露约 9 行（行高 1.65 × 15px ≈ 24.75px，15em = 225px ≈ 9 行），展开后取消高度限制
   （数量级靠「展开」按钮显式选择，而不是默认刷屏）。 */
.bubble-text.clipped {
  max-height: 15em;
  overflow: hidden;
}

.bubble-more {
  margin-top: 4px;
  padding: 2px 8px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  cursor: pointer;
}

/* assistant 的 tool_calls 徽标行 */
.tool-calls {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}

.tool-pill {
  padding: 1px 8px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--muted);
  font: 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

/* tool 折叠卡 */
.tool-card {
  border: 1px dashed var(--line);
  border-radius: 8px;
  background: var(--panel);
  overflow: hidden;
}

.tool-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  background: transparent;
  color: var(--fg);
  font: 13px / 1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  text-align: left;
  cursor: pointer;
  overflow-wrap: anywhere;
}

.tool-title {
  font-weight: 700;
  overflow-wrap: anywhere;
}

.tool-toggle {
  margin-left: auto;
  color: var(--muted);
}

.tool-body {
  margin: 0;
  padding: 0 10px 8px;
  max-height: 12em;
  overflow: auto;
  font: 13px / 1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>