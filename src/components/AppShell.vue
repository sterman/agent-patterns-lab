<script setup lang="ts">
// 应用外壳：只摆**结构与槽位**，不持业务状态。
//
// 布局（栅格与断点的唯一真源在 src/App.vue 的全局 <style>）：
//   header              页名 + 状态 pill
//   .shell-stack        技术栈选择器条（K4；**不是区域**，没有 data-region / --region-tint）
//   .shell-banners      页级横幅（U6 / U7）
//   .shell-main         ≥1280px 横向：树 | A线 | 主区；窄屏纵向（树变抽屉）
//     aside.tree-col           左侧场景树（slot: tree）
//     SplitHandle which="a"    竖线（slot: split-a）
//     .main-col
//       section.doc-area       场景说明，默认高 34%（slot: doc）
//       SplitHandle which="b"  横线（slot: split-b）
//       .bottom-row            三栏等分（slot: code / chat / state，线是 split-c / split-d）
//
// 槽位全是空的占位容器：尺寸由 App.vue 通过 CSS 变量（--tree-w / --doc-h / --w-code…）驱动，
// 组件本身不测量、不监听，也不藏任何「说明抽屉」的开合状态（抽屉状态在 ScenarioTree 内部）。
defineProps<{
  section: string
  title: string
  status: string
  statusText: string
  terminatedBy: string | null
  runId: number
}>()
</script>

<template>
  <div class="shell">
    <header class="shell-head region-head" data-region="header">
      <div class="shell-title">
        <span class="shell-section">{{ section }}</span>
        <h1 class="page-title">{{ title }}</h1>
      </div>
      <!-- 既有测试钩子：状态语义与属性一字不改（data-state / data-terminated-by / data-run-id）。 -->
      <span
        data-testid="runner-status"
        :data-state="status"
        :data-terminated-by="terminatedBy ?? undefined"
        :data-run-id="runId"
        >{{ statusText }}</span
      >
    </header>

    <!-- 技术栈选择器条（K4 需求②）：不是第七个区域 —— 不加 data-region / --region-tint。 -->
    <div class="shell-stack"><slot name="stack" /></div>

    <!-- 横幅槽必须在主体之前：两条横幅是「页面级告警」，滚到三栏上面才看得见。 -->
    <div class="shell-banners">
      <slot name="banners" />
    </div>

    <div class="shell-main">
      <aside class="tree-col"><slot name="tree" /></aside>
      <slot name="split-a" />
      <div class="main-col">
        <section class="doc-area"><slot name="doc" /></section>
        <slot name="split-b" />
        <div class="bottom-row">
          <section class="cell cell-code"><slot name="code" /></section>
          <slot name="split-c" />
          <section class="cell cell-chat"><slot name="chat" /></section>
          <slot name="split-d" />
          <section class="cell cell-state"><slot name="state" /></section>
        </div>
      </div>
    </div>
  </div>
</template>