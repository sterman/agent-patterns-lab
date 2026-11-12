<script setup lang="ts">
// 应用外壳：头部（页名 / 状态 pill）+ 导航槽 + 横幅槽 + 三栏主体（说明 / 代码 / 运行结果）。
//
// 这里只摆**结构与槽位**，不持有业务状态：页名、状态、事件、代码都由 App.vue 传下来。
// 唯一的本地状态是窄屏（1100–1599px）下「说明抽屉」的开合。
//
// 栅格与断点写在 src/App.vue 的全局 <style> 里（单一真源，见那边的注释）：
//   ≥1600px 三栏 / 1100–1599px 两栏 + 说明抽屉 / <1100px 单栏堆叠。
import { ref } from 'vue'

defineProps<{
  section: string
  title: string
  status: string
  statusText: string
  terminatedBy: string | null
  runId: number
}>()

const docOpen = ref(false)
</script>

<template>
  <div class="shell">
    <header class="shell-head">
      <div class="shell-title">
        <span class="shell-section">{{ section }}</span>
        <h1>{{ title }}</h1>
      </div>
      <button
        type="button"
        class="doc-toggle"
        :aria-expanded="docOpen"
        aria-controls="doc-column"
        @click="docOpen = !docOpen"
      >
        {{ docOpen ? '收起说明' : '说明' }}
      </button>
      <!-- 既有测试钩子：状态语义与属性一字不改（data-state / data-terminated-by / data-run-id）。 -->
      <span
        data-testid="runner-status"
        :data-state="status"
        :data-terminated-by="terminatedBy ?? undefined"
        :data-run-id="runId"
        >{{ statusText }}</span
      >
    </header>

    <div class="shell-nav">
      <slot name="nav" />
    </div>

    <div class="shell-banners">
      <slot name="banners" />
    </div>

    <div class="shell-body">
      <aside id="doc-column" class="col col-doc" :class="{ 'is-open': docOpen }">
        <slot name="doc" />
      </aside>
      <section class="col col-code">
        <slot name="code" />
      </section>
      <section class="col col-run">
        <slot name="run" />
      </section>
    </div>
  </div>
</template>