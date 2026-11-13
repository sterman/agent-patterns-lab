<script setup lang="ts">
// 代码栏：工具条（三个按钮，语义与 v5 一致）+ 编辑区。
//
// 编辑区分两态，**首屏不背高亮库**（docs/acceptance-gates.md §7 体积段）：
//   · 异步 chunk 还没到 → 纯文本 textarea 占位（可编辑、可跑，和原来行为一致）；
//   · chunk 到达 → 换成高亮编辑器（CodeEditor.vue，独立 chunk）。
// chunk 拉不下来（离线/被打断）就留在占位态并在工具条上标「纯文本模式」——降级不白屏。
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'

const props = defineProps<{ code: string; running: boolean; runtime: 'hand-written' | 'framework' }>()
const emit = defineEmits<{
  'update:code': [value: string]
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

const modeLabel = computed(() => (editorFailed.value ? '纯文本模式' : editorReady.value ? '高亮模式' : '加载高亮中…'))

function onPlainInput(event: Event) {
  emit('update:code', (event.target as HTMLTextAreaElement).value)
}
</script>

<template>
  <div class="pane code-pane" data-region="code">
    <div class="code-head region-head">
      <h2 class="region-title">代码</h2>
      <span class="code-label">
        scenario.ts
        <span class="code-mode" :data-mode="editorFailed ? 'plain' : editorReady ? 'highlight' : 'loading'">{{ modeLabel }}</span>
        <span v-if="runtime === 'framework'" class="code-runtime">框架栏</span>
      </span>
      <div class="code-actions">
        <button data-testid="run" type="button" :disabled="running" @click="emit('run')">运行</button>
        <button data-testid="run-fail" type="button" :disabled="running" @click="emit('runFail')">跑失效态</button>
        <button data-testid="reset" type="button" @click="emit('reset')">重置</button>
      </div>
    </div>

    <div class="code-body">
      <HighlightedEditor
        v-if="editorReady"
        :model-value="props.code"
        @update:model-value="emit('update:code', $event)"
      />
      <textarea
        v-else
        data-testid="code-editor"
        class="code-plain"
        :value="props.code"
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