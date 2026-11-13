<script setup lang="ts">
// 右栏：上段是「实际持久化的 message 数组」（逐条一行，行首 #seq 号列，可展开看完整 JSON），
// 下段是「state / 记忆 / 行为」日志（memory diff + 读命中 + 守卫 + 人审 + 备注）。
//
// 数据同源：两个段都只吃 App.vue 传进来的 messages / events ——
//   · 上段不重新解析事件（不调 toMessages）、不自己拼消息；
//   · 复制按钮只转调 copyPayload（= serializeMessages），保证「屏幕上的 JSON」与「复制到的字节」是同一份。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Ev, Msg } from '../runtime/schema'
import { buildStateLog } from '../ui/stateLog'
import { LOOP_INDENT_PX, clip, copyPayload, messageGroups } from '../ui/messageView'

const props = defineProps<{
  messages: Msg[]
  events: Ev[]
  hasRun: boolean
  linkedSeq: number | null
}>()

const emit = defineEmits<{
  select: [seq: number]
  'select-event': [eventIndex: number]
}>()

// 行展开态按 seq 记（数组而非 Set：换数组必然触发更新）
const expanded = ref<number[]>([])
// loop 块的折叠态按 loopId 记（默认全部展开 —— 折叠是用户动作，不是默认视图）
const collapsedLoops = ref<number[]>([])
// 卸载标记：copy() 的 await 可能比 onBeforeUnmount 还晚返回，那时不能再建 timer（没人会清）。
let unmounted = false
const rootRef = ref<HTMLElement | null>(null)
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

// 平面列表 + loop 嵌套：user / assistant 仍是同级行（#seq 号列），
// 唯一的版面嵌套来自写入侧的 loop 归属（agent / loopId）—— 见 messageGroups 的注释。
// 「树形」不靠 parentSeq 缩进：parentSeq 只体现在单条 message 的 JSON 里（展开后看得见）。
const groups = computed(() => messageGroups(props.messages))
const parentLabel = (m: Msg) => (m.parentSeq === null ? '−' : String(m.parentSeq))
const jsonOf = (m: Msg) => JSON.stringify(m, null, 2)

const stateEntries = computed(() => buildStateLog(props.events))

function toggle(seq: number) {
  expanded.value = expanded.value.includes(seq)
    ? expanded.value.filter((x) => x !== seq)
    : [...expanded.value, seq]
}

/** loop 块折叠：按 loopId 记，与行展开态互不影响。 */
function toggleLoop(loopId: number) {
  collapsedLoops.value = collapsedLoops.value.includes(loopId)
    ? collapsedLoops.value.filter((x) => x !== loopId)
    : [...collapsedLoops.value, loopId]
}

/** 点行 = 展开/收起 + 通知父层做三向联动（两件事同时发生，不必分两次点）。 */
function onRow(seq: number) {
  toggle(seq)
  emit('select', seq)
}

/**
 * 剪贴板写入：优先 navigator.clipboard（安全上下文），失败回退到隐藏 textarea + execCommand。
 * 两处都做 typeof 守卫 —— 渲染期不碰 document，SSR 用例要能真渲染。
 */
async function writeClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 权限被拒 / 非安全上下文：落到下面的回退路径，不把错误抛给用户
    }
  }
  if (typeof document === 'undefined') return false
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}

async function copy() {
  const ok = await writeClipboard(copyPayload(props.messages))
  // await 期间组件可能已经卸载（切页 / 重跑）：此时既不能写 ref，也不能留下一个没人清的 timer。
  if (unmounted || !ok) return
  copied.value = true
  if (copiedTimer !== null) clearTimeout(copiedTimer)
  // 2 秒后复原：按钮文案只是「刚才复制成功了」的短暂回执，不是持久状态。
  copiedTimer = setTimeout(() => {
    copiedTimer = null
    copied.value = false
  }, 2000)
}

onBeforeUnmount(() => {
  unmounted = true
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
})

// 重跑后 seq 从 0 重排：按 seq 记的展开态必须一起清，否则「第 0 条展开」会复用上一轮的展开态。
// loopId 同理从 0 重排：折叠态一并清空（上一轮折起来的 loop #1 与这一轮的 loop #1 不是同一段）。
watch(
  () => props.messages,
  () => {
    expanded.value = []
    collapsedLoops.value = []
  },
)

// 联动定位：中栏/事件日志点了某条，右树滚到对应行。SSR 没有 window，渲染期也不碰它。
watch(
  () => props.linkedSeq,
  (seq) => {
    if (seq === null || typeof window === 'undefined') return
    const node = rootRef.value?.querySelector<HTMLElement>(`[data-seq="${seq}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  },
)
</script>

<template>
  <div ref="rootRef" class="pane msg-pane" data-region="msg">
    <!-- ── 上段：message 数组 ────────────────────────────────────────────── -->
    <!-- 标题行固定在顶部（不随内容滚走）：标题 + 条数 + 复制在 .msg-head，滚动只发生在 .msg-body。 -->
    <div class="msg-head region-head">
      <h2 class="msg-title region-title">message 数组</h2>
      <span class="msg-count region-meta">{{ messages.length }} 条</span>
      <button data-testid="copy-messages" type="button" class="copy-btn" @click="copy">
        {{ copied ? '已复制' : '复制 JSON' }}
      </button>
    </div>

    <div class="msg-body">
      <p v-if="!hasRun" class="msg-empty">先运行一次</p>
      <p v-else-if="messages.length === 0" class="msg-empty">该 page 无消息域产出</p>

      <!-- 平面列表 + loop 块：行模板只有一份（.msg-row），loop 归属只决定三件事 ——
           块头（loop #N · agent）、行内缩进恰好一级（12px，内联样式）、可折叠。
           顶层 group 用 display:contents 让它的行在版面上与平面列表完全等价（零缩进、同一列）。
           行数仍必须等于 messages.length（逐条渲染，不按根节点过滤）。 -->
      <ul v-else data-testid="message-json" class="msg-list">
        <li
          v-for="(g, gi) in groups"
          :key="`${g.loopId ?? 'top'}-${g.agent ?? '-'}-${gi}`"
          class="msg-group"
          :class="g.loopId === null ? 'is-top' : 'loop-block'"
          :data-loop-id="g.loopId ?? undefined"
          :data-agent="g.agent ?? undefined"
        >
          <button
            v-if="g.loopId !== null"
            type="button"
            class="loop-head"
            :aria-expanded="!collapsedLoops.includes(g.loopId)"
            @click="toggleLoop(g.loopId)"
          >
            <span class="loop-label">loop #{{ g.loopId }} · {{ g.agent }}</span>
          </button>
          <!-- 折叠用 v-show：默认展开时不写 display:none（SSR 端只留一个空 style=""），折叠态才写 -->
          <ul v-show="g.loopId === null || !collapsedLoops.includes(g.loopId)" class="group-rows">
            <li
              v-for="m in g.messages"
              :key="m.seq"
              :data-seq="m.seq"
              class="msg-row"
              :class="{ 'is-linked': m.seq === linkedSeq }"
              :style="{ paddingLeft: g.loopId === null ? '0px' : `${LOOP_INDENT_PX}px` }"
            >
              <!-- tool 行在所属块内再嵌一层：只有 class 是条件式的，行标记仍只有这一份 -->
              <div :class="m.role === 'tool' ? 'tool-block' : undefined">
                <div v-if="m.role === 'tool'" class="tool-title">tool: {{ m.name ?? '-' }}</div>
                <button type="button" class="row-head" @click="onRow(m.seq)">
                  <span class="row-index">#{{ m.seq }}</span>
                  <span class="row-role">{{ m.role }}</span>
                  <span class="row-parent">parent {{ parentLabel(m) }}</span>
                  <span class="row-arrow">→</span>
                  <span class="row-text">{{ clip(m.content, 40) }}</span>
                </button>
                <pre v-if="expanded.includes(m.seq)" class="row-json">{{ jsonOf(m) }}</pre>
              </div>
            </li>
          </ul>
        </li>
      </ul>

      <!-- ── 下段：state / 记忆 / 行为 ─────────────────────────────────────── -->
      <h3 class="state-title">state / 记忆 / 行为</h3>
      <div data-testid="state-log" class="state-log">
        <!-- 空态两档：「没跑过」与「跑过但这轮没有 state 变化」是两句话，混着说就是假话。 -->
        <p v-if="!hasRun" class="state-empty">先运行一次</p>
        <p v-else-if="stateEntries.length === 0" class="state-empty">本次运行没有 state 变化</p>
        <button
          v-for="(entry, i) in stateEntries"
          :key="`${entry.eventIndex}-${i}`"
          type="button"
          class="state-row"
          :data-kind="entry.kind"
          :data-event-index="entry.eventIndex"
          @click="emit('select-event', entry.eventIndex)"
        >
          {{ entry.text }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.msg-pane {
  /* 标题行固定、内容自己滚：滚动只发生在 .msg-body。 */
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* 唯一滚动容器：上段 message 行 + 下段 state 日志都在这一层里竖排。 */
.msg-body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.msg-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding-bottom: 0;
  margin-bottom: 4px;
  min-width: 0;
}

/* 标题的字号/字重由 App.vue 里那唯一一处标题规格给；这里只留盒子。 */
.msg-title {
  margin: 0;
}

.msg-count {
  font: 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--muted);
}

.copy-btn {
  padding: 1px 10px;
  line-height: 1.5;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}

.msg-empty {
  margin: 6px 0;
  color: var(--muted);
  font-size: 15px;
}

/* 上段列表：紧凑行（13px 等宽），行内不换行靠 text-overflow 省略 */
.msg-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.msg-row {
  min-width: 0;
  border-radius: 4px;
}

/* ── loop 分组（v6 C2c）────────────────────────────────────────────────
   缩进只有一档：行元素的内联 padding-left（0px 顶层 / 12px 块内）。
   块的容器、块头、tool 嵌套都**不许**再加 padding-left / margin-left，
   否则回边重入的页会叠出 24px / 36px —— 那一档缩进没有任何语义。 */
.msg-group {
  min-width: 0;
}

/* 顶层 group 不参与版面：display:contents 让它的行与平面列表等价（零缩进、同一列） */
.msg-group.is-top {
  display: contents;
}

.loop-block {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

/* 块内行容器：只负责竖排 + 1px 间隙，不加缩进 */
.group-rows {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

/* 块头：左边框 + 底色标出 loop 边界，文案里带 loopId 与 agent（不靠颜色表达归属） */
.loop-head {
  display: block;
  width: 100%;
  padding: 2px 6px;
  border: 0;
  border-left: 3px solid var(--line);
  border-radius: 4px;
  background: var(--panel);
  color: var(--muted);
  font: 13px / 1.7 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}

.loop-label {
  color: var(--muted);
}

/* tool 行在所属块内再嵌一层：左边框 + 底色，不额外加缩进（所以缩进永远只有一级） */
.tool-block {
  border-left: 3px solid var(--line);
  border-radius: 4px;
  background: var(--panel);
  min-width: 0;
}

.tool-title {
  padding: 1px 6px;
  color: var(--muted);
  font: 13px / 1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

/* 联动高亮：与 chat 侧同一套视觉（描边 + 底色） */
.msg-row.is-linked {
  outline: 2px solid #2f6feb;
  outline-offset: 1px;
  background: rgba(47, 111, 235, 0.08);
}

.row-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  width: 100%;
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: var(--fg);
  font: 13px / 1.7 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}

/* 号列：#<seq> 固定宽度 + 等宽字体（继承 .row-head），所有行的 # 落在同一条竖线上 */
.row-index {
  flex: none;
  width: 2.4em;
  color: var(--muted);
}

.row-role {
  flex: none;
  color: var(--muted);
}

.row-parent {
  flex: none;
  color: var(--muted);
}

.row-arrow {
  flex: none;
  color: var(--muted);
}

.row-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 展开态：完整 JSON（换行保留，长 token 强制断行，不把栏撑宽） */
.row-json {
  margin: 0 4px 4px;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--panel);
  font: 13px / 1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 18em;
  overflow: auto;
}

.state-title {
  margin: 8px 0 0;
  font-size: 15px;
  font-weight: 700;
}

.state-log {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  padding-bottom: 8px;
}

.state-empty {
  margin: 4px 0;
  color: var(--muted);
  font-size: 15px;
}

.state-row {
  display: block;
  width: 100%;
  padding: 2px 6px;
  border: 0;
  border-left: 3px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--muted);
  font: 13px / 1.7 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  text-align: left;
  cursor: pointer;
  overflow-wrap: anywhere;
}

/* 三色 diff：added 绿 / modified 琥珀 / removed 红（浅色一套，深色在下面覆盖）。
   命中与未命中不靠颜色区分（read-* 走中性灰，hit=true/false 在文案里）。 */
.state-row[data-kind='added'] {
  color: #1b6b2f;
  border-left-color: #1b6b2f;
  background: rgba(27, 107, 47, 0.08);
}

.state-row[data-kind='modified'] {
  color: #8a5a00;
  border-left-color: #c08a00;
  background: rgba(192, 138, 0, 0.1);
}

.state-row[data-kind='removed'] {
  color: #a3231b;
  border-left-color: #a3231b;
  background: rgba(163, 35, 27, 0.08);
}

@media (prefers-color-scheme: dark) {
  .state-row[data-kind='added'] {
    color: #7fd39a;
    border-left-color: #7fd39a;
    background: rgba(127, 211, 154, 0.12);
  }
  .state-row[data-kind='modified'] {
    color: #e6bb62;
    border-left-color: #e6bb62;
    background: rgba(230, 187, 98, 0.12);
  }
  .state-row[data-kind='removed'] {
    color: #f08a80;
    border-left-color: #f08a80;
    background: rgba(240, 138, 128, 0.12);
  }
}
</style>