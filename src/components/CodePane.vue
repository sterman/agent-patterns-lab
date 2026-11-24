<script setup lang="ts">
// 代码栏：工具条（三个按钮，语义与 v5 一致）+ 文件页签 + 编辑区。
//
// 多文件（K3）：`files` 是「相对页目录的路径 → 源码原文」，`entry` 是入口文件名。
//   · 页签顺序 / 角色标注 / 编辑写回语义在 src/ui/codePanel.ts（纯函数，测试直接验）；
//     本组件只持有「现在停在哪一页签」这一个视图状态。
//   · 编辑不做就地修改：一律 emit('update:file', path, 新内容)，由 App.vue 回写它手里的
//     `files`（唯一真源）。运行态与编辑态隔离也归 App：runner 投递前会 structuredClone。
//
// 编辑区分两态，**首屏不背高亮库**（docs/acceptance-gates.md §7 体积段）：
//   · 异步 chunk 还没到 → 纯文本 textarea 占位（可编辑、可跑，和原来行为一致）；
//   · chunk 到达 → 换成高亮编辑器（CodeEditor.vue，独立 chunk），model-value 取当前页签那一份。
// chunk 拉不下来（离线/被打断）就留在占位态并在工具条上标「纯文本模式」——降级不白屏。
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue'
import { fileRole, orderedTabs } from '../ui/codePanel'

const props = defineProps<{
  files: Record<string, string>
  entry: string
  /** 初始停靠的页签（缺省 = 入口）。之后由组件内部切换，App 不持有它。 */
  activePath?: string
  running: boolean
  runtime: 'hand-written' | 'framework'
}>()
const emit = defineEmits<{
  'update:file': [path: string, value: string]
  run: []
  runFail: []
  reset: []
}>()

const loadEditor = () => import('./CodeEditor.vue')
const HighlightedEditor = defineAsyncComponent(loadEditor)
const editorReady = ref(false)
const editorFailed = ref(false)

onMounted(async () => {
  try {
    await loadEditor() // 预取：模块缓存命中后下面的 <component :is> 立刻可用
    editorReady.value = true
  } catch {
    editorFailed.value = true
  }
})

const tabs = computed(() => orderedTabs(props.files, props.entry))
// 初始值只认「真实存在的键」：坏 activePath 落到入口，而不是给出一个空白编辑器。
const picked = ref(props.activePath && props.activePath in props.files ? props.activePath : props.entry)
watch(tabs, (list) => {
  // 切页 / 重置后页签集合可能换掉（例如以后某页的依赖文件不同）：当前页签不在集合里就回入口。
  if (!list.includes(picked.value)) picked.value = list[0] ?? props.entry
})
/** 当前生效的页签（`picked` 在集合里的投影；集合为空时兜底入口）。 */
const currentPath = computed(() => (tabs.value.includes(picked.value) ? picked.value : (tabs.value[0] ?? props.entry)))
/** 当前页签的源码 —— 编辑器的 model-value。 */
const modelValue = computed(() => props.files[currentPath.value] ?? '')

function select(path: string) {
  picked.value = path
}

function onEdit(value: string) {
  emit('update:file', currentPath.value, value)
}

const modeLabel = computed(() => (editorFailed.value ? '纯文本模式' : editorReady.value ? '高亮模式' : '加载高亮中…'))

function onPlainInput(event: Event) {
  onEdit((event.target as HTMLTextAreaElement).value)
}
</script>

<template>
  <div class="pane code-pane" data-region="code">
    <div class="code-head region-head">
      <h2 class="region-title">代码</h2>
      <span class="code-label">
        <span class="code-mode" :data-mode="editorFailed ? 'plain' : editorReady ? 'highlight' : 'loading'">{{ modeLabel }}</span>
        <span v-if="runtime === 'framework'" class="code-runtime">框架栏</span>
      </span>
      <div class="code-actions">
        <button data-testid="run" type="button" :disabled="running" @click="emit('run')">运行</button>
        <button data-testid="run-fail" type="button" :disabled="running" @click="emit('runFail')">跑失效态</button>
        <button data-testid="reset" type="button" @click="emit('reset')">重置</button>
      </div>
    </div>

    <!-- 文件页签：入口第一、其余字典序（顺序与角色都来自 src/ui/codePanel.ts，模板不另写判据）。 -->
    <div class="code-tabs" data-testid="code-tabs" role="tablist" aria-label="代码文件">
      <button
        v-for="path in tabs"
        :key="path"
        type="button"
        role="tab"
        data-testid="code-tab"
        class="code-tab"
        :class="{ 'is-active': path === currentPath }"
        :data-path="path"
        :aria-selected="path === currentPath ? 'true' : 'false'"
        @click="select(path)"
      >
        <span class="code-tab-name">{{ path }}</span>
        <span class="code-tab-role" :data-role="fileRole(path, entry)">{{ fileRole(path, entry) }}</span>
      </button>
    </div>

    <div class="code-body">
      <HighlightedEditor
        v-if="editorReady"
        :model-value="modelValue"
        :path="currentPath"
        @update:model-value="onEdit"
      />
      <textarea
        v-else
        data-testid="code-editor"
        class="code-plain"
        :value="modelValue"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        @input="onPlainInput"
      />
    </div>
  </div>
</template>

<style scoped>
.code-pane {
  /* 编辑区自己管滚动（CodeMirror 内部滚动），栏本身不再滚：两套滚动条会互相打架。
     flex column + height:100%：父格（.code-stack 的 grid 行）给多高就占多高，不再用视口高度硬算。 */
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding-bottom: 8px;
}
.code-label {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  font: 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--muted);
}
/* 页签条：一条独立横带，不参与 .code-head 的左右分布（三个按钮仍贴右）。
   单行 + 横向滚动（与编辑器习惯一致）：文件多了折行会吃掉编辑区高度，这里只滚不换行。
   flex: none 是**收缩根源的修复**：.code-pane 是纵向 flex，本元素带 overflow-y:hidden，
   自动最小尺寸解析为 0，一旦可收缩就会被 flex:1 的 .code-body 压到 8px（页签内容被切掉）。
   不可收缩 + 由内容撑高，换字体/换缩放都不会再塌（不写死 px 高度）。 */
.code-tabs {
  display: flex;
  flex-wrap: nowrap;
  flex: none;
  gap: 4px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 8px;
  overflow-x: auto;
  overflow-y: hidden;
  min-width: 0;
  scrollbar-width: thin;
}
.code-tab {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  /* 不参与压缩：挤压交给容器横向滚动，别把文件名压成省略号 */
  flex: 0 0 auto;
  max-width: 100%;
  padding: 3px 8px;
  border: 1px solid var(--line);
  border-radius: 7px 7px 0 0;
  background: transparent;
  color: var(--muted);
  font: 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  cursor: pointer;
}
/* 选中态：反相填充 —— 底色 = 正文字色，文字 = 画布色，再加粗一档。三个信号同时给，不只靠底色。
   旧版只把底色从 --bg 挪到 --panel（#ffffff → #fbfbfd，浅色下只差 4 级灰），
   与未选中页签几乎同色，用户反馈「不明显」就是这条机制。
   反相填充把选中/未选中的明度差拉到极限（选中底色对画布：浅色 17.01:1、深色 14.55:1；
   文字对选中底色同值，见 App.vue 的 token 注释），
   且与「运行」按钮（.code-actions button[data-testid='run'] 同为 --fg 填充）用同一套强调语汇。
   border 跟着底色走：几何不变（仍 1px、仍 29px 高），页签条总高不受影响。 */
.code-tab.is-active {
  border-color: var(--tab-active-bg);
  color: var(--tab-active-fg);
  background: var(--tab-active-bg);
  font-weight: 600;
}
/* 未选中页签的 hover：只提一档（描边 → --line-strong、底色 → --panel、文字 → --fg）。
   必须明显弱于选中态的反相填充，否则 hover 会被误读成「已选中」。 */
.code-tab:not(.is-active):hover {
  border-color: var(--tab-hover-border);
  background: var(--tab-hover-bg);
  color: var(--fg);
}
.code-tab-name {
  max-width: 24ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.code-tab-role {
  /* 角色标注比文件名弱一档：入口/依赖是辅助信息，不抢当前页签的视觉权重。 */
  padding: 0 4px;
  border: 1px solid var(--line);
  border-radius: 999px;
  font-size: 13px;
  opacity: 0.85;
}
.code-tab.is-active .code-tab-role {
  /* 选中页签的文字色已翻成画布色，角色胶囊的描边必须跟着 currentColor 走，
     否则在反相填充上看不见（旧值 --fg 与底色同色）。 */
  border-color: currentColor;
}
.code-mode[data-mode='highlight'] {
  color: #2e7d32;
}
.code-mode[data-mode='plain'] {
  color: #b3261e;
}
.code-runtime {
  padding: 1px 7px;
  border: 1px solid var(--line);
  border-radius: 999px;
}
.code-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  /* 右侧附属信息（三个按钮）统一贴右：.region-meta 的口径，不靠 justify-content 抢。 */
  margin-left: auto;
}
.code-actions button {
  padding: 5px 14px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  cursor: pointer;
}
.code-actions button[data-testid='run'] {
  background: var(--fg);
  border-color: var(--fg);
  color: var(--bg);
}
.code-actions button:disabled {
  opacity: 0.55;
  cursor: default;
}
.code-body {
  /* 窄屏兜底（父级高度不定时也有可用高度）；桌面由 grid 行 + flex:1 接管，见下面的断点。 */
  height: min(64vh, 520px);
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}
.code-plain {
  display: block;
  width: 100%;
  height: 100%;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  color: var(--fg);
  font: 13px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  resize: none;
  tab-size: 2;
}
/* 与全局栅格同一个断点（App.vue 的 @media (min-width: 1280px)）：桌面上高度由栅格决定。 */
@media (min-width: 1280px) {
  .code-body {
    height: auto;
  }
}
</style>