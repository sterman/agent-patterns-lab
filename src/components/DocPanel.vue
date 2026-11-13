<script setup lang="ts">
// 场景说明面板：把当前页 `doc.md` 的正文渲染成可读文档。
//
// 三条硬约束（卡里写的，也是测试抓的点）：
//   ① 内容唯一来源 = registry 的 `doc`（`?raw` 打进包）；组件里**没有**任何说明文案的副本；
//   ② front-matter 不渲染（`verified:` / `fails_when:` / `sources:` 是门 6 的机器字段，不是说明）；
//   ③ 按二级标题分块 + 块内锚点导航 + 展开全部。
// 切块与渲染都是纯函数（src/render/docSections.ts / docRender.ts），这里只管折叠状态与锚点。
import { computed, ref } from 'vue'
import { renderDoc } from '../render/docRender'

const props = defineProps<{ doc: string; pageTitle: string }>()

const rendered = computed(() => renderDoc(props.doc))

/** 被折叠的块 id 集合（默认全部展开：用户抱怨的就是「缺说明」，不该再默认藏起来）。 */
const collapsed = ref<string[]>([])

const allExpanded = computed(() => rendered.value.blocks.every((b) => !collapsed.value.includes(b.id)))

function toggle(id: string) {
  collapsed.value = collapsed.value.includes(id) ? collapsed.value.filter((x) => x !== id) : [...collapsed.value, id]
}

function expandAll() {
  collapsed.value = []
}

function jumpTo(id: string) {
  // 锚点滚动只能走 scrollIntoView：三栏布局里滚动容器是 .pane，不是 window。
  document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}
</script>

<template>
  <div class="pane doc-panel" data-testid="doc-panel" data-region="doc">
    <div class="doc-head region-head">
      <h2 class="doc-title region-title">场景说明</h2>
      <button
        type="button"
        class="doc-expand"
        data-testid="doc-expand-all"
        :disabled="allExpanded"
        :title="allExpanded ? '所有分块都已展开' : '展开全部分块'"
        @click="expandAll"
      >
        {{ allExpanded ? '已全部展开' : '展开全部' }}
      </button>
    </div>

    <nav class="doc-nav" data-testid="doc-nav" aria-label="说明分块">
      <button
        v-for="block in rendered.blocks"
        :key="block.id"
        type="button"
        class="doc-chip"
        @click="jumpTo(block.id)"
      >
        {{ block.title }}
      </button>
    </nav>

    <div class="doc-body" data-testid="doc-body">
      <div v-if="rendered.preambleHtml" class="doc-md" v-html="rendered.preambleHtml" />
      <section v-for="block in rendered.blocks" :id="block.id" :key="block.id" class="doc-block">
        <button
          type="button"
          class="doc-block-head"
          :aria-expanded="!collapsed.includes(block.id)"
          @click="toggle(block.id)"
        >
          <span class="doc-block-title">{{ block.title }}</span>
          <span class="doc-block-mark" aria-hidden="true">{{ collapsed.includes(block.id) ? '+' : '−' }}</span>
        </button>
        <div v-show="!collapsed.includes(block.id)" class="doc-md doc-block-body" v-html="block.html" />
      </section>
    </div>
  </div>
</template>

<style scoped>
/* 面板填满 .doc-area：根是 flex column，标题/锚点固定、正文自己滚 —— 
   这样 B 线（说明区高度）拖动时是「容器变高/变矮」，而不是整页跟着长。 */
.doc-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  flex: 1;
}
.doc-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}
.doc-expand {
  /* 右侧附属位置由 .region-meta 的口径统一：这里显式 auto，标题不在时也不左漂。 */
  margin-left: auto;
  padding: 1px 10px;
  line-height: 1.5;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  cursor: pointer;
}
.doc-expand:disabled {
  opacity: 0.55;
  cursor: default;
}
.doc-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0 4px;
}
.doc-chip {
  padding: 3px 9px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  line-height: 1.5;
  cursor: pointer;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.doc-chip:hover {
  background: rgba(127, 127, 127, 0.12);
}
.doc-block {
  border-top: 1px solid var(--line);
  padding-top: 6px;
  margin-top: 10px;
  scroll-margin-top: 8px;
}
.doc-block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--fg);
  font-size: 15px;
  font-weight: 700;
  text-align: left;
  cursor: pointer;
}
.doc-block-mark {
  font: 13px ui-monospace, monospace;
  color: var(--muted);
}
/* 正文排版：15px 起、行高 1.7（宽屏长文读得住）；代码块自带横向滚动，绝不撑破栏宽。 */
/* 正文区：面板内唯一滚动容器（锚点 scrollIntoView 也滚这一层）。 */
.doc-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
}
.doc-md {
  font-size: 15px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.doc-md :deep(p) {
  margin: 8px 0;
}
.doc-md :deep(ul),
.doc-md :deep(ol) {
  margin: 8px 0;
  padding-left: 22px;
}
.doc-md :deep(li) {
  margin: 2px 0;
}
.doc-md :deep(h3) {
  margin: 14px 0 6px;
  font-size: 15px;
}
.doc-md :deep(code) {
  font: 13px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  background: rgba(127, 127, 127, 0.14);
  padding: 1px 4px;
  border-radius: 4px;
}
.doc-md :deep(pre) {
  overflow-x: auto;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
}
.doc-md :deep(pre code) {
  background: transparent;
  padding: 0;
}
/* 表格的横向滚动容器（内联代码之外唯一允许横向滚的东西）：表格自己不会滚，
   src/render/docRender.ts 把每个 <table> 包进来看起来像 .md-table 的 div，滚动发生在那层。 */
.doc-md :deep(.md-table) {
  overflow-x: auto;
  max-width: 100%;
}
/* 列宽跟内容走（table-layout:auto），不强制压缩到容器宽：宽表在浮层里横滚，而不是把词劈成两半。 */
.doc-md :deep(table) {
  border-collapse: collapse;
  table-layout: auto;
  min-width: max-content;
  width: 100%;
  font-size: 13px;
  line-height: 1.5;
}
.doc-md :deep(th),
.doc-md :deep(td) {
  border: 1px solid var(--line);
  padding: 6px 10px;
  word-break: normal;
  overflow-wrap: normal;
  vertical-align: top;
}
.doc-md :deep(a) {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.doc-md :deep(blockquote) {
  margin: 8px 0;
  padding: 2px 12px;
  border-left: 3px solid var(--line);
  color: var(--muted);
}
</style>