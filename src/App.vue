<script setup lang="ts">
// 编排层：持有全部业务状态（当前页 / 代码 / 事件 / 状态 / 成本），把槽位分给五个组件。
// 组件只负责呈现，判据都在 src/runtime/** 与 src/render/**（本卡不改这两个目录的既有语义）。
import { computed, onBeforeUnmount, ref } from 'vue'
import { scenarios } from './registry'
import { DEFAULT_CONFIG, loadConfig, type DemoConfig } from './config'
import { createRunner, runnerTimeoutMs, timeoutMessage } from './runtime/runner'
import { validate, type Ev } from './runtime/schema'
import { costBreakdown, type CostBreakdown } from './runtime/cost'
import { bannersFor, frontOfDoc } from './render/banners'
import AppShell from './components/AppShell.vue'
import ScenarioNav from './components/ScenarioNav.vue'
import DocPanel from './components/DocPanel.vue'
import CodePane from './components/CodePane.vue'
import RunPane from './components/RunPane.vue'

const current = ref(0)
const scenario = computed(() => scenarios[current.value])
const initialCode = computed(() => scenario.value.code)
const code = ref(scenarios[0].code)
const events = ref<Ev[]>([])
const status = ref<'idle' | 'running' | 'terminated' | 'error'>('idle')
const terminatedBy = ref<string | null>(null)
const runId = ref(0)
const violations = ref<string[]>([])
const errorText = ref<string | null>(null)
const cost = ref<CostBreakdown | null>(null)
// 超时上限按 provider 派生（v6 C4-fix）：mock 档 5s（老行为）、live 档 demo.config.json 的 timeoutMs × 4。
//
// 主线程为什么要自己读一次配置：计时器在主线程（worker 挂住只能由它 terminate），
// 而 worker 内部要拿配置选 provider —— 两处各读一次同一份 170 字节静态文件，
// 换来的是「页面计时器与 worker 行为同源」，不必为超时值新增一条 worker→main 消息。
//
// 失败处理：配置非法时**不抢跑**执行 —— worker 会在 createContext 处抛错并落 `note{error: …}`，
// 页面看得见原因；这里退回默认档（mock 5s），只影响计时器迟早，不影响诊断。
const runtimeConfig = ref<DemoConfig>(DEFAULT_CONFIG)
void loadConfig()
  .then((loaded) => {
    runtimeConfig.value = loaded
  })
  .catch(() => {
    /* 见上面的说明：错误由 worker 侧同一份配置的加载结果负责呈现 */
  })
// 上限在**每次点运行**时求值（传函数而不是数字）：配置是异步读到的，
// 若在 setup 时就把值钉死，配置到达之前的第一次 live 运行会被按 5s 误判成超时。
const runner = createRunner(() => runnerTimeoutMs(runtimeConfig.value))

// 页级横幅（U6 stale / U7 author-estimate）：判据与文案都在 src/render/banners.ts，
// 这里只负责「当前页的 front-matter 是哪一份」。当前页的 doc.md 由 registry 以 ?raw 打包进来，
// 所以横幅跟着导航切页，不需要任何运行时请求。
// 横幅留在 App.vue 而不是挪进组件：tests/banners.test.ts 的相接层断言逐字钉住本文件的
// `data-testid` 与 `bannersFor` 导入（只有产物字节里真有这两段，才算「真的接线」）。
const banners = computed(() => bannersFor(frontOfDoc(scenario.value.doc)))
// 两条横幅各取一个具名 computed：模板里就能各自挂一个字面量 data-testid，
// 删掉任意一段渲染都会被 tests/banners.test.ts 的静态断言抓出来（「函数在、没接线」也算红）。
const staleBanner = computed(() => banners.value.find((b) => b.id === 'stale') ?? null)
const authorEstimateBanner = computed(() => banners.value.find((b) => b.id === 'author-estimate') ?? null)

const statusText = computed(() => {
  if (status.value === 'running') return 'running'
  if (status.value === 'terminated') return `terminated:${terminatedBy.value}`
  return status.value
})

const navItems = computed(() => scenarios.map((s) => ({ id: s.id, title: s.title, section: s.section })))

async function run(tone: 'ok' | 'fail' = 'ok') {
  status.value = 'running'
  events.value = []
  violations.value = []
  errorText.value = null
  terminatedBy.value = null
  cost.value = null
  const trace = await runner.run(code.value, scenario.value.id, tone, scenario.value.runtime === 'framework')
  runId.value = trace.runId
  events.value = trace.events
  terminatedBy.value = trace.terminatedBy
  status.value = trace.terminatedBy === 'completed' ? 'idle' : trace.terminatedBy === 'error' ? 'error' : 'terminated'
  violations.value = validate(trace, trace.declared)
  // 三个数分开算（step / premium / work）；premium 只在 fixture 声明了 oneshot 时才有值
  cost.value = costBreakdown(trace.events, scenario.value.fixtures.ok.oneshot)
  // 用户的语法/运行时错误也要看得见：错误文案来自 runtime 写的 note 事件
  const note = trace.events.find((e) => e.type === 'note' && String(e.text).startsWith('error:'))
  // 超时文案必须带**实际生效**的上限：trace.timeoutMs 由主线程的计时器写回（不是常量，
  // 也不再按 provider 重算一遍 —— 算两遍就会与真正生效的值漂移）。
  errorText.value =
    terminatedBy.value === 'timeout'
      ? timeoutMessage(trace.timeoutMs ?? runnerTimeoutMs(runtimeConfig.value))
      : note
        ? String(note.text)
        : null
}

function reset() {
  code.value = initialCode.value
  events.value = []
  violations.value = []
  errorText.value = null
  terminatedBy.value = null
  cost.value = null
  status.value = 'idle'
}

/** 切页 = 换 current + 重置（代码跟着换成新页的 scenario.ts，事件与成本清空）。 */
function selectScenario(index: number) {
  if (index < 0 || index >= scenarios.length || index === current.value) return
  current.value = index
  reset()
}

onBeforeUnmount(() => runner.dispose())
</script>

<template>
  <AppShell
    :section="scenario.section"
    :title="scenario.title"
    :status="status"
    :status-text="statusText"
    :terminated-by="terminatedBy"
    :run-id="runId"
  >
    <template #nav>
      <ScenarioNav :items="navItems" :current="current" @select="selectScenario" />
    </template>

    <!-- 页级横幅（U6 / U7）：文案真源在 src/render/banners.ts，模板只负责摆放与 testid。
         位置在主体三栏之前；与运行结果栏里的 error-banner 同属「页面告警」一族。 -->
    <template #banners>
      <p v-if="staleBanner" data-testid="stale-banner" class="banner">{{ staleBanner.text }}</p>
      <p v-if="authorEstimateBanner" data-testid="author-estimate-banner" class="banner banner-note">
        {{ authorEstimateBanner.text }}
      </p>
    </template>

    <template #doc>
      <DocPanel :doc="scenario.doc" :page-title="scenario.title" />
    </template>

    <template #code>
      <CodePane
        :code="code"
        :running="status === 'running'"
        :runtime="scenario.runtime"
        @update:code="code = $event"
        @run="run('ok')"
        @run-fail="run('fail')"
        @reset="reset"
      />
    </template>

    <template #run>
      <RunPane
        :events="events"
        :cost="cost"
        :violations="violations"
        :error-text="errorText"
        :run-id="runId"
        :task-id="scenario.taskId"
      />
    </template>
  </AppShell>
</template>

<style>
/* ─────────────────────────────────────────────────────────────────────────────
   布局与断点（**单一真源**）：改栅格只改这一段。
     <1100px         单栏堆叠，整页滚动
     1100–1599px     两栏（代码 / 结果）；「说明」变成左侧抽屉，头部按钮开合
     ≥1600px         三栏（说明 ≈420px / 代码 / 结果），三栏各自独立滚动
   任何宽度都不许出现页面级横向滚动：栏一律 minmax(0,1fr) + min-width:0，
   长内容靠 overflow-wrap / 内部 overflow-x 自行消化。
   ───────────────────────────────────────────────────────────────────────────── */
:root {
  --bg: #ffffff;
  --fg: #1c1c1e;
  --muted: #5c5c66;
  --line: #e3e3e8;
  --panel: #fbfbfd;
  --radius: 10px;
  --font-body: 15px;
  --font-code: 13px;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #16181d;
    --fg: #e8e8ee;
    --muted: #9a9aa6;
    --line: #2a2d36;
    --panel: #1c1f26;
  }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  /* 正文下限 15px（卡里的硬要求），行高 1.65 便于在 4K 上读长文。 */
  font: var(--font-body) / 1.65 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei',
    sans-serif;
  -webkit-font-smoothing: antialiased;
}

.shell {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-width: 0;
}

.shell-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
  min-width: 0;
}

.shell-title {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.shell-section {
  font-size: 12px;
  color: var(--muted);
  letter-spacing: 0.05em;
}

.shell-head h1 {
  margin: 0;
  font-size: 18px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

[data-testid='runner-status'] {
  margin-left: auto;
  font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.14);
  white-space: nowrap;
}

.doc-toggle {
  display: none;
  padding: 5px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}

.shell-nav {
  padding: 8px 16px;
  border-bottom: 1px solid var(--line);
  min-width: 0;
}

.shell-banners {
  padding: 0 18px;
  min-width: 0;
}

/* 没有横幅时不留空行（16 页当前都没有 stale / author-estimate 声明）。 */
.shell-banners:empty {
  display: none;
}

.shell-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.col {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-top: 1px solid var(--line);
}

.col:first-child {
  border-top: 0;
}

.pane {
  min-width: 0;
  padding: 12px 16px;
}

/* 正文里的长 token（事件字段、URL）不许把栏撑宽。 */
.pane :where(p, li, span, code) {
  overflow-wrap: anywhere;
}

/* 横幅（U6 stale / U7 author-estimate）：两类同为页面级提示，用底色区分「过期」与「估计」。 */
.banner {
  margin: 10px 0 0;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid #f0d3a8;
  background: #fff4e5;
  color: #7a4b00;
  font: 12px / 1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.banner-note {
  border-color: #c9d8f5;
  background: #eef4ff;
  color: #1f3f6d;
}

@media (prefers-color-scheme: dark) {
  .banner {
    border-color: #5a4321;
    background: #2a2113;
    color: #f0c98a;
  }
  .banner-note {
    border-color: #2c3a55;
    background: #18202e;
    color: #a9c4ee;
  }
}

/* ── 1100px 起：两栏 + 说明抽屉 ───────────────────────────────────────────── */
@media (min-width: 1100px) {
  .shell {
    height: 100dvh;
    min-height: 0;
    overflow: hidden;
  }

  .doc-toggle {
    display: inline-flex;
    align-items: center;
  }

  .shell-body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    overflow: hidden;
  }

  .col {
    min-height: 0;
    overflow: hidden;
    border-top: 0;
    border-left: 1px solid var(--line);
  }

  .col:first-child {
    border-left: 0;
  }

  /* 三栏各自独立滚动：滚动发生在 .pane 上，栏本身不滚。 */
  .pane {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
  }

  /* 说明抽屉：脱离栅格（position:fixed），所以下面两栏各自占满半屏。 */
  .col-doc {
    position: fixed;
    inset: 0 auto 0 0;
    width: min(420px, 86vw);
    z-index: 30;
    background: var(--bg);
    border-left: 0;
    box-shadow: 0 0 0 1px var(--line);
    transform: translateX(-100%);
    transition: transform 0.2s ease;
  }

  .col-doc.is-open {
    transform: none;
  }
}

/* ── 1600px 起：三栏（说明回到栅格第一列，抽屉按钮隐藏） ──────────────────── */
@media (min-width: 1600px) {
  .shell-body {
    grid-template-columns: 420px minmax(0, 1fr) minmax(0, 1fr);
  }

  .doc-toggle {
    display: none;
  }

  .col-doc {
    position: static;
    transform: none;
    width: auto;
    box-shadow: none;
    border-right: 1px solid var(--line);
  }
}
</style>