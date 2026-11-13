<script setup lang="ts">
// 左侧场景树：按 section 分组列出 16 页，当前页高亮；窄屏时自己是左侧抽屉。
//
// 结构口径（与 App.vue 的全局栅格配套）：
//   · 桌面（≥1280px）：树常显在 .tree-col 里，只有分组标题可折叠，没有抽屉开关；
//   · 窄屏（<1280px）：.tree-col 是 fixed 覆盖层，本组件的面板（.scenario-tree-panel）用 transform 滑出/滑入，
//     开关按钮（data-testid="tree-toggle"）**不跟着面板滑走**，否则抽屉关着的时候就永远点不到它。
//     这也是为什么 transform 挂在 panel 上而不是整棵树：抽屉的把手必须留在视口里。
//
// 状态只在这里：抽屉开合（open）与折叠的分组（collapsed）。
// localStorage 读写走 src/ui/persist.ts（坏值/被禁用时静默回落默认，不让一个坏值把导航弄白）。
import { computed, onMounted, ref, watch } from 'vue'
import { buildTree } from '../ui/scenarioTree'
import { STORAGE_KEYS } from '../ui/splitLayout'
import { readNumber, readStringArray, writeNumber, writeStringArray } from '../ui/persist'

interface NavItem {
  id: string
  title: string
  section: string
}

const props = defineProps<{ items: NavItem[]; current: number }>()
const emit = defineEmits<{ select: [index: number] }>()

/** 分组 / 页号由纯函数算（判据在 src/ui/scenarioTree.ts，与单测同一份实现）。 */
const groups = computed(() => buildTree(props.items))

/** 窄屏抽屉开合。桌面上这个值没有视觉后果（panel 恒显示、开关 display:none）。 */
const open = ref(false)

/** 被折叠的 section 名。默认空数组 = 全部展开（用户抱怨的就是「找不到/看不见」，不该再默认藏）。 */
const collapsed = ref<string[]>([])

function toggleGroup(section: string) {
  collapsed.value = collapsed.value.includes(section)
    ? collapsed.value.filter((s) => s !== section)
    : [...collapsed.value, section]
  // 折叠状态跨刷新保留：用户折掉的组，下次进来还是折着的。
  writeStringArray(STORAGE_KEYS.treeCollapsed, collapsed.value)
}

/** 切页：页号来自 registry 下标，这里不改写、不排序。 */
function pick(index: number) {
  if (!Number.isInteger(index) || Number.isNaN(index)) return
  if (index === props.current) return
  emit('select', index)
}

onMounted(() => {
  collapsed.value = readStringArray(STORAGE_KEYS.treeCollapsed, [])
  // 页号恢复：只认 1..items.length 的整数页号，其余（0 / 负数 / 超界 / 小数 / 坏值）一律忽略。
  // 注意写回的是**页号**（+1），而 select 事件吃的是**下标**（-1）—— 这是两个不同的口径，别混。
  const pageNo = readNumber(STORAGE_KEYS.treeCurrent, props.current + 1)
  const valid = Number.isInteger(pageNo) && pageNo >= 1 && pageNo <= props.items.length
  if (valid && pageNo - 1 !== props.current) emit('select', pageNo - 1)
})

// 切页即记忆：任何来源的切页（树、隐藏 select、未来别处）都写同一份 key。
watch(
  () => props.current,
  (index) => writeNumber(STORAGE_KEYS.treeCurrent, index + 1),
)
</script>

<template>
  <nav
    class="scenario-tree"
    data-testid="scenario-tree"
    data-region="tree"
    aria-label="场景树"
    :class="{ 'is-open': open }"
  >
    <div class="tree-bar region-head">
      <h2 class="region-title tree-heading">场景</h2>
      <span class="region-meta">{{ items.length }} 页</span>
      <button
        type="button"
        class="tree-toggle"
        data-testid="tree-toggle"
        :aria-expanded="open"
        aria-controls="scenario-tree-panel"
        @click="open = !open"
      >
        {{ open ? '收起' : '展开' }}
      </button>
    </div>

    <div id="scenario-tree-panel" class="scenario-tree-panel">
      <div v-for="group in groups" :key="group.section" class="tree-group" :data-section="group.section">
        <button
          type="button"
          class="tree-group-head"
          :aria-expanded="!collapsed.includes(group.section)"
          @click="toggleGroup(group.section)"
        >
          <span class="tree-group-name">{{ group.section }} · {{ group.entries.length }} 页</span>
          <span class="tree-group-mark" aria-hidden="true">{{ collapsed.includes(group.section) ? '+' : '−' }}</span>
        </button>

        <div v-show="!collapsed.includes(group.section)" class="tree-items">
          <button
            v-for="entry in group.entries"
            :key="entry.index"
            type="button"
            class="tree-item"
            :class="{ 'is-current': entry.index === current }"
            :data-page-no="entry.pageNo"
            :data-section="group.section"
            :aria-current="entry.index === current ? 'page' : undefined"
            @click="pick(entry.index)"
          >
            <span class="tree-no">{{ entry.pageNo }}</span>
            <span class="tree-sep" aria-hidden="true">·</span>
            <span class="tree-title">{{ entry.title }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 既有测试钩子（数据语义不变，位置从旧导航搬到这里）：视觉隐藏的兜底切换控件。 -->
    <select
      data-testid="scenario-select"
      class="tree-select"
      :value="current"
      tabindex="-1"
      aria-hidden="true"
      @change="pick(Number(($event.target as HTMLSelectElement).value))"
    >
      <option v-for="(item, i) in items" :key="item.id" :value="i">{{ item.title }}</option>
    </select>
  </nav>
</template>

<style scoped>
/* ── 窄屏（默认）：树 = 覆盖层抽屉，面板滑出，把手常驻 ─────────────────────── */
.scenario-tree {
  display: flex;
  flex-direction: column;
  /* 撑满容器（窄屏 = 抽屉宽度 min(300px,86vw)，桌面 = --tree-w）：
     否则 nav 会被内容挤成最大内容宽（实测 197px），抽屉比设计的窄。 */
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  /* 抽屉关着时整块覆盖层不许吃掉页面点击；可点区域只有把手与打开后的面板。 */
  pointer-events: none;
}
.tree-bar {
  /* 把手：位置脱离面板（面板滑走时它不动），否则抽屉关着就没有入口。 */
  position: fixed;
  top: 64px;
  left: 8px;
  z-index: 31;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  pointer-events: auto;
}
/* 标题的字号/字重/颜色由 App.vue 里那唯一一处标题规格给，这里只留不换行。 */
.tree-heading {
  white-space: nowrap;
}
.tree-toggle {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}
.scenario-tree-panel {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 52px 8px 12px;
  background: var(--bg);
  border-right: 1px solid var(--line);
  transform: translateX(-100%);
  transition: transform 0.22s ease;
  pointer-events: none;
}
.scenario-tree.is-open .scenario-tree-panel {
  transform: none;
  pointer-events: auto;
}

/* ── 树内部：分组与条目（两档共用） ───────────────────────────────────────── */
.tree-group + .tree-group {
  margin-top: 6px;
}
.tree-group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  cursor: pointer;
}
.tree-group-head:hover {
  background: rgba(127, 127, 127, 0.12);
}
.tree-group-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.tree-group-mark {
  font: 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  flex: none;
}
.tree-items {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.tree-item {
  display: flex;
  align-items: baseline;
  gap: 5px;
  width: 100%;
  padding: 5px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  line-height: 1.45;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}
.tree-item:hover {
  background: rgba(127, 127, 127, 0.12);
}
.tree-item.is-current {
  background: var(--fg);
  border-color: var(--fg);
  color: var(--bg);
  font-weight: 600;
}
.tree-no {
  flex: none;
  font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  opacity: 0.7;
}
.tree-sep {
  flex: none;
  opacity: 0.45;
}
.tree-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 视觉隐藏但保留在 DOM 里（既有 testid 不许删；分组按钮已是可访问入口）。 */
.tree-select {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  border: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ── 桌面（≥1280px）：树是常显栏，没有抽屉、没有开关 ─────────────────────── */
@media (min-width: 1280px) {
  .scenario-tree {
    height: 100%;
    pointer-events: auto;
  }
  .tree-bar {
    position: static;
    padding: 10px 12px;
    border: 0;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
  .tree-toggle {
    display: none;
  }
  .scenario-tree-panel {
    padding: 6px 8px 12px;
    transform: none;
    pointer-events: auto;
    border-right: 0;
  }
}
</style>