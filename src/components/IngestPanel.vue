<script setup lang="ts">
// 增量导入入口（K10）：挂在状态面板区域里的**一条 dock**，不是第七个区域
// （没有区域属性、不借区域色 token、没有标题类）。
//
// 默认收缩成一行：容量规格 + 展开按钮。展开后才有数据集下拉、选文件、任务列表、文档计数。
// 全部走 async fetch：本组件不读文件内容（不 FileReader、不 arrayBuffer），
// 字节只在上传那一次交出去 —— 大文件不该在主线程里过一遍。
//
// 后端是**同步**接口：一次请求跑完解析→切块→向量化→写库才回，所以浏览器看不到中间态；
// 中间进度只能来自作业接口的轮询（runBatch 负责），任务行只在终态落定。
import { onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ACCEPT,
  MAX_BYTES,
  MAX_FILES,
  PIPE_TEXT,
  createIngestApi,
  formatSize,
  makeTasks,
  runBatch,
  taskLabel,
  validateSelection,
  type FileMeta,
  type IngestApi,
  type Rejected,
  type TaskItem,
} from './ingestModel'

// 全部 props 可选：SSR 用例只注入 initialTasks 就能验渲染，不必构造 api。
const props = withDefaults(
  defineProps<{
    api?: IngestApi
    initialTasks?: TaskItem[]
    startOpen?: boolean
    pollMs?: number
  }>(),
  { api: undefined, initialTasks: () => [], startOpen: false, pollMs: undefined },
)

const maxMb = MAX_BYTES / (1024 * 1024)

// 有初始任务（上次批次的回放）就直接展开：收缩态的意义是「没动静时只占一行」。
const open = ref(props.startOpen || props.initialTasks.length > 0)
const tasks = ref<TaskItem[]>(props.initialTasks.map((task) => ({ ...task })))
const rejected = ref<Rejected[]>([])
const datasets = ref<string[]>([])
const dataset = ref('')
const datasetError = ref<string | null>(null)
const docsLine = ref<string | null>(null)
const busy = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)

// 重试要保留**原文件引用**：runBatch 的 files 就是 blob 载体（真 File 天然满足 FileMeta）。
// 这份池子不进响应式系统（File 没有可观察字段，包成 proxy 只是白花钱）。
const pool: Record<string, FileMeta> = {}

let unmounted = false
let cancelFlag = false
let apiImpl: IngestApi | null = null
let pollTimer: ReturnType<typeof setTimeout> | null = null
let wakePoll: (() => void) | null = null

function apiOf(): IngestApi {
  if (props.api) return props.api
  if (!apiImpl) apiImpl = createIngestApi()
  return apiImpl
}

/**
 * 轮询用的 sleep：定时器句柄留在组件里，卸载时要能 clear（否则卸载后还有一次 tick）。
 * resolve 也一起收着 —— 清掉定时器后立刻放行，批次才不会挂在 await 上。
 */
function pollSleep(ms: number): Promise<void> {
  // 卸载后不再挂新定时器（否则会留下一个没人清的 timer）：立即放行，
  // 靠 runBatch 的轮询上限收敛；此刻 onUpdate 已被 unmounted 挡住，不会再写 ref。
  if (unmounted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    wakePoll = resolve
    pollTimer = setTimeout(() => {
      pollTimer = null
      wakePoll = null
      resolve()
    }, ms)
  })
}

async function loadDatasets() {
  if (datasets.value.length > 0 || datasetError.value !== null) return
  try {
    const list = await apiOf().datasets()
    if (unmounted) return
    datasets.value = list
    if (list.length === 0) datasetError.value = 'datasets-unavailable'
    else if (!dataset.value) dataset.value = list[0]
  } catch {
    // 数据集枚举不来不是致命错：只显示一个码，不让整个面板崩掉。
    if (!unmounted) datasetError.value = 'datasets-unavailable'
  }
}

function toggle() {
  open.value = !open.value
  if (open.value) void loadDatasets()
}

function pick() {
  inputRef.value?.click()
}

/** 「合并重试结果」：保留原 id / 名字 / 数据集（id 是 pool 的键，重试不换身份）。 */
function mergeAt(base: TaskItem[], at: number, one: TaskItem[]): TaskItem[] {
  const incoming = one[0]
  const old = at >= 0 ? base[at] : undefined
  if (!incoming || !old) return base
  const next = [...base]
  next[at] = { ...incoming, id: old.id, name: old.name, size: old.size, dataset: old.dataset }
  return next
}

async function start(files: FileMeta[]) {
  if (files.length === 0) return
  const ds = dataset.value
  const created = makeTasks(files, ds)
  created.forEach((task, index) => {
    pool[task.id] = files[index]
  })
  tasks.value = created
  docsLine.value = null
  busy.value = true
  cancelFlag = false
  try {
    const final = await runBatch({
      dataset: ds,
      files,
      api: apiOf(),
      pollMs: props.pollMs,
      cancelled: () => cancelFlag || unmounted,
      sleep: pollSleep,
      onUpdate: (next) => {
        if (!unmounted) tasks.value = next
      },
    })
    if (!unmounted) tasks.value = final
  } finally {
    if (!unmounted) {
      busy.value = false
      await refreshDocs(ds)
    }
  }
}

async function onPick(event: Event) {
  const input = event.target as HTMLInputElement
  const picked = Array.from(input.files ?? [])
  // 清空 value：同一个文件再选一次也要触发 change
  input.value = ''
  if (picked.length === 0) return

  const metas: FileMeta[] = picked.map((file) => ({ name: file.name, size: file.size, type: file.type }))
  const selection = validateSelection(metas)
  rejected.value = selection.rejected
  if (selection.accepted.length === 0) return

  // accepted 保序且是 metas 的子序列：按同一份 metas 反查下标，真 File 与 meta 一一对应。
  const files = selection.accepted.map((meta) => picked[metas.indexOf(meta)] as unknown as FileMeta)
  await start(files)
}

/** 只重试这一个文件（其余行原样留着）。 */
async function retry(task: TaskItem) {
  const file = pool[task.id]
  if (!file) return
  const at = tasks.value.findIndex((item) => item.id === task.id)
  busy.value = true
  cancelFlag = false
  try {
    const done = await runBatch({
      dataset: task.dataset || dataset.value,
      files: [file],
      api: apiOf(),
      pollMs: props.pollMs,
      cancelled: () => unmounted,
      sleep: pollSleep,
      onUpdate: (next) => {
        if (!unmounted) tasks.value = mergeAt(tasks.value, at, next)
      },
    })
    if (!unmounted) tasks.value = mergeAt(tasks.value, at, done)
  } finally {
    if (!unmounted) busy.value = false
  }
}

function cancel() {
  // 只立旗标：在飞的那次请求照旧跑完（后端可能已经写了一半），到文件边界才收手。
  cancelFlag = true
}

async function refreshDocs(name: string) {
  if (!name) return
  try {
    const res = await apiOf().documents(name)
    if (unmounted) return
    const latest = res.documents[0]
    docsLine.value = `数据集 ${name} 现有 ${res.total} 篇${latest ? `（最新：${latest.title}…）` : ''}`
  } catch {
    // 清单读不到只影响这一行（码就一个稳定值，不把后端原文写上来）
    if (!unmounted) docsLine.value = `数据集 ${name} 的文档清单暂不可读（documents-unavailable）`
  }
}

onMounted(() => {
  if (open.value) void loadDatasets()
})

onBeforeUnmount(() => {
  // 卸载 = 关闸：旗标先行，定时器清掉并放行，之后任何回调都不再写 ref。
  unmounted = true
  cancelFlag = true
  if (pollTimer !== null) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
  if (wakePoll) {
    wakePoll()
    wakePoll = null
  }
})
</script>

<template>
  <div class="ingest-dock">
    <!-- 收缩态就是这一行：规格 + 展开按钮（不是区域标题，15px 正文档） -->
    <div class="dock-head">
      <span class="dock-title">增量导入</span>
      <span class="dock-hint">pdf/docx/md/txt · ≤{{ maxMb }}MB · ≤{{ MAX_FILES }} 个</span>
      <button
        type="button"
        class="dock-btn dock-toggle"
        data-testid="ingest-toggle"
        :aria-expanded="open ? 'true' : 'false'"
        @click="toggle"
      >
        {{ open ? '收起' : '展开' }}
      </button>
    </div>

    <div v-if="open" class="dock-body">
      <div class="dock-row">
        <label class="dock-label" for="ingest-dataset">数据集</label>
        <select id="ingest-dataset" v-model="dataset" class="dock-select" data-testid="ingest-dataset">
          <option v-for="name in datasets" :key="name" :value="name">{{ name }}</option>
        </select>
        <button type="button" class="dock-btn" @click="pick">选择文件</button>
        <button v-if="busy" type="button" class="dock-btn" data-testid="ingest-cancel" @click="cancel">取消</button>
        <!-- 隐藏的文件框：accept 与 guard 的扩展名白名单同源（ACCEPT 常量） -->
        <input
          ref="inputRef"
          type="file"
          multiple
          hidden
          :accept="ACCEPT"
          data-testid="ingest-input"
          @change="onPick"
        />
      </div>

      <p v-if="datasetError" class="dock-note">{{ datasetError }}</p>

      <!-- 被拒的文件逐条给原因（码在括号里，方便对照后端稳定码） -->
      <ul v-if="rejected.length > 0" class="dock-rejected" data-testid="ingest-rejected">
        <li v-for="(item, index) in rejected" :key="`${item.name}-${index}`">
          {{ item.name }}：{{ item.message }}（{{ item.code }}）
        </li>
      </ul>

      <ul v-if="tasks.length > 0" class="dock-tasks" data-testid="ingest-tasks">
        <li v-for="task in tasks" :key="task.id" class="dock-task" :data-task-state="task.state" :data-task-id="task.id">
          <span class="task-name">{{ task.name }}</span>
          <span class="task-meta">{{ formatSize(task.size) }}</span>
          <span class="task-meta">{{ task.dataset }}</span>
          <span class="task-state">{{ taskLabel(task) }}</span>
          <span v-if="task.state === 'uploading'" class="task-pipe">{{ PIPE_TEXT }}</span>
          <span v-if="task.state === 'done' && task.chunks !== undefined" class="task-num">{{ task.chunks }} 块</span>
          <button v-if="task.state === 'failed'" type="button" class="dock-btn" @click="retry(task)">重试</button>
        </li>
      </ul>

      <p v-if="docsLine" class="dock-note" data-testid="ingest-docs">{{ docsLine }}</p>
    </div>
  </div>
</template>

<style scoped>
/* 一条 dock：flex:none + 上限高度，让状态面板的三段仍占着剩下的全部高度。
   样式按「底色 / 横排 / 控件 / 列表」四组收拢：首屏 gz 预算只有 12 KB（K7 已用 8.6 KB），
   装饰性规则一律并进通用选择器，不单独立块。 */
.ingest-dock {
  flex: none;
  min-width: 0;
  max-height: 46%;
  overflow-y: auto;
  padding: 6px 10px;
  /* 同区域内的分隔用细线；区域边界才用 --line-strong */
  border-top: 1px solid var(--line);
  background: var(--panel);
}

.dock-head,
.dock-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.dock-row {
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dock-title {
  font-weight: 700;
  white-space: nowrap;
}

.dock-hint {
  min-width: 0;
  font: var(--font-code) / 1.6 ui-monospace, monospace;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dock-toggle {
  margin-left: auto;
}

.dock-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
  min-width: 0;
}

/* 三个小控件共用一套外壳 */
.dock-label,
.dock-select,
.dock-btn {
  font-size: 13px;
  color: var(--fg);
}

.dock-label {
  color: var(--muted);
}

.dock-select,
.dock-btn {
  padding: 1px 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: transparent;
}

.dock-select {
  max-width: 14em;
  background: var(--bg);
}

.dock-btn {
  padding: 1px 10px;
  cursor: pointer;
  white-space: nowrap;
}

/* 拒绝提示 / 任务列表 / 文档计数行：同一种紧凑竖排 */
.dock-rejected,
.dock-tasks,
.dock-note {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  font-size: 13px;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.dock-task {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  font-size: var(--font-code);
  line-height: 1.7;
}

.task-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 状态文案（taskLabel）是主信号，其余四列是次级信息 */
.task-meta,
.task-pipe,
.task-num,
.task-state {
  flex: none;
  color: var(--muted);
}

.task-state {
  color: var(--fg);
}
</style>
