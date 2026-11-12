<script setup lang="ts">
// 场景导航：按 `section` 分组（基础构建块 / 编排与协作 / 组合与进阶），当前页高亮。
// 分组顺序与组内顺序都取自 registry 的数组顺序（= docs/pattern-catalog.md 的页号），这里不排序、不硬编码分组名。
//
// `data-testid="scenario-select"` 仍然保留（卡里的硬要求：既有 testid 一个不许删）。
// 它现在是视觉隐藏的兜底控件：可见的切换入口是上面的分组按钮，两者走同一个 pick()。
import { computed } from 'vue'

interface NavItem {
  id: string
  title: string
  section: string
}

const props = defineProps<{ items: NavItem[]; current: number }>()
const emit = defineEmits<{ select: [index: number] }>()

const groups = computed(() => {
  const out: { section: string; entries: { index: number; title: string }[] }[] = []
  props.items.forEach((item, index) => {
    let group = out.find((g) => g.section === item.section)
    if (!group) {
      group = { section: item.section, entries: [] }
      out.push(group)
    }
    group.entries.push({ index, title: item.title })
  })
  return out
})

function pick(index: number) {
  if (index === props.current || Number.isNaN(index)) return
  emit('select', index)
}
</script>

<template>
  <nav class="scenario-nav" aria-label="场景列表">
    <div v-for="group in groups" :key="group.section" class="nav-group">
      <span class="nav-group-label">{{ group.section }}</span>
      <button
        v-for="entry in group.entries"
        :key="entry.index"
        type="button"
        class="nav-item"
        :class="{ 'is-current': entry.index === current }"
        :aria-current="entry.index === current ? 'page' : undefined"
        @click="pick(entry.index)"
      >
        <span class="nav-no">{{ entry.index + 1 }}</span>
        <span class="nav-title">{{ entry.title }}</span>
      </button>
    </div>

    <!-- 既有测试钩子（数据语义不变）：改页 = 切 current + 重置代码，由 App.vue 的 selectScenario 承担。 -->
    <select
      data-testid="scenario-select"
      class="nav-select"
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
.scenario-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 18px;
  min-width: 0;
}
.nav-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.nav-group-label {
  font-size: 12px;
  color: var(--muted);
  letter-spacing: 0.04em;
  padding-right: 2px;
  white-space: nowrap;
}
.nav-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
  max-width: 100%;
}
.nav-item:hover {
  background: rgba(127, 127, 127, 0.12);
}
.nav-item.is-current {
  background: var(--fg);
  border-color: var(--fg);
  color: var(--bg);
  font-weight: 600;
}
.nav-no {
  font: 11px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  opacity: 0.7;
}
.nav-title {
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 视觉隐藏但保留在 DOM 里（既有 testid 不许删；不做屏读重复入口，分组按钮已可访问）。 */
.nav-select {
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
</style>