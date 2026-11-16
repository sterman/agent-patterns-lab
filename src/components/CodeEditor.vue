<script setup lang="ts">
// 高亮编辑器（**异步 chunk**：本文件只被 CodePane 动态 import，入口 chunk 不含高亮库字节）。
//
// 依赖只用三个（门 7 白名单内，总数 ≤6）：
//   `codemirror`（basicSetup + 再导出 EditorView）/ `@codemirror/lang-javascript` / `@codemirror/theme-one-dark`。
// 为什么不用 5 个散包自己拼：行号在 `@codemirror/view`、括号匹配与默认高亮在 `@codemirror/language`、
// 自建主题还要 `@lezer/highlight` 的 tags —— 散拼会超出门 7 的 6 个名额；basicSetup 恰好把这些都带上。
//
// 主题：浅色 = basicSetup 自带的 defaultHighlightStyle（fallback），深色 = oneDark 整套（主题 + 高亮样式）。
// 跟随 `prefers-color-scheme`：切换时**重建视图**（文档内容取自 modelValue、光标位置保留），
// 这样不需要 @codemirror/state 的 Compartment（它在 `codemirror` 的再导出里没有）。
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorView, basicSetup } from 'codemirror'
import { javascript } from '@codemirror/lang-javascript'
import { oneDark } from '@codemirror/theme-one-dark'

const props = defineProps<{ modelValue: string; path?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const host = ref<HTMLDivElement | null>(null)
let view: EditorView | null = null
let media: MediaQueryList | null = null

function extensions(prefersDark: boolean) {
  return [
    // basicSetup 在 codemirror@6.0.2 里是**常量 Extension（数组）而不是函数** —— 别写成 basicSetup()。
    basicSetup,
    javascript({ typescript: true }),
    EditorView.theme({
      '&': { height: '100%', fontSize: '13px' },
      '.cm-scroller': {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        lineHeight: '1.65',
      },
      '.cm-content': { padding: '8px 0' },
      '&.cm-focused': { outline: 'none' },
      '.cm-gutters': { borderRight: '1px solid var(--line)', background: 'transparent' },
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) emit('update:modelValue', update.state.doc.toString())
    }),
    ...(prefersDark ? [oneDark] : []),
  ]
}

function mount(prefersDark: boolean, anchor = 0) {
  if (!host.value) return
  view?.destroy()
  view = new EditorView({
    doc: props.modelValue,
    selection: { anchor: Math.min(anchor, props.modelValue.length) },
    extensions: extensions(prefersDark),
    parent: host.value,
  })
}

function onScheme(event: MediaQueryListEvent) {
  mount(event.matches, view?.state.selection.main.head ?? 0)
}

onMounted(() => {
  media = window.matchMedia('(prefers-color-scheme: dark)')
  mount(media.matches)
  media.addEventListener('change', onScheme)
})

// 外部改内容（切页签 / 切页 / 重置）：把差异推回编辑器，光标留在文首。
// modelValue 由 CodePane 按「当前页签」取（files[path]），本组件不关心文件名，
// 只用 path 在宿主上标一下当前是哪份文件（浏览器排查时能直接看到，不参与逻辑）。
watch(
  () => props.modelValue,
  (value) => {
    if (!view) return
    if (value === view.state.doc.toString()) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: 0 } })
  },
)

onBeforeUnmount(() => {
  media?.removeEventListener('change', onScheme)
  media = null
  view?.destroy()
  view = null
})
</script>

<template>
  <div ref="host" class="cm-host" data-testid="code-editor" :data-path="path"></div>
</template>

<style scoped>
.cm-host {
  height: 100%;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}
</style>