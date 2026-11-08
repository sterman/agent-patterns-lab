<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { scenarios } from './registry'
import { createRunner } from './runtime/runner'
import { validate, type Ev } from './runtime/schema'
import { costBreakdown, type CostBreakdown } from './runtime/cost'
import { bannersFor, frontOfDoc } from './render/banners'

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
const runner = createRunner(5000)

// 页级横幅（U6 stale / U7 author-estimate）：判据与文案都在 src/render/banners.ts，
// 这里只负责「当前页的 front-matter 是哪一份」。当前页的 doc.md 由 registry 以 ?raw 打包进来，
// 所以横幅跟着下拉框切页，不需要任何运行时请求。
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
  errorText.value =
    terminatedBy.value === 'timeout'
      ? '执行超时（5s），worker 已终止并重建'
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

onBeforeUnmount(() => runner.dispose())
</script>

<template>
  <main>
    <header>
      <h1>{{ scenario.section }} · {{ scenario.title }}</h1>
      <select data-testid="scenario-select" v-model.number="current" @change="reset()">
        <option v-for="(s, i) in scenarios" :key="s.id" :value="i">{{ s.title }}</option>
      </select>
      <span data-testid="runner-status" :data-state="status" :data-terminated-by="terminatedBy ?? undefined" :data-run-id="runId">{{ statusText }}</span>
    </header>

    <!-- 页级横幅（U6 / U7）：文案真源在 src/render/banners.ts，模板只负责摆放与 testid。
         位置在页面内容（.grid）之前；与内容区里的 error-banner 同属「页面告警」一族。 -->
    <p v-if="staleBanner" data-testid="stale-banner" class="banner">{{ staleBanner.text }}</p>
    <p v-if="authorEstimateBanner" data-testid="author-estimate-banner" class="banner banner-note">
      {{ authorEstimateBanner.text }}
    </p>

    <section class="grid">
      <div>
        <textarea data-testid="code-editor" v-model="code" spellcheck="false" />
        <div class="bar">
          <button data-testid="run" @click="run('ok')" :disabled="status === 'running'">运行</button>
          <button data-testid="run-fail" @click="run('fail')" :disabled="status === 'running'">跑失效态</button>
          <button data-testid="reset" @click="reset">重置</button>
        </div>
      </div>
      <div>
        <ol data-testid="event-log" :data-run-id="runId">
          <li v-for="(e, i) in events" :key="i">
            <code>{{ e.type }}</code>
            <span>{{ Object.entries(e).filter(([k]) => k !== 'type').map(([k, v]) => `${k}=${v}`).join(' ') }}</span>
          </li>
        </ol>
        <p v-if="cost" data-testid="cost-ratio">
          <!-- 每个比值元素都带 data-ratio + data-task-id：门 3（e2e:cost-render-matches-events）逐个重算并比对。
               三个数的分母各不相同，不许横向比较；mock 阶段一律标「未实测」，不是 token 倍数。 -->
          <span data-ratio="step" :data-task-id="scenario.taskId ?? ''" class="ratio">
            步进放大 ≈{{ cost.stepRatio }}×
          </span>
          <span v-if="cost.premiumRatio !== null" data-ratio="premium" :data-task-id="scenario.taskId ?? ''" class="ratio">
            对比单次直调 ≈{{ cost.premiumRatio }}×
          </span>
          <span data-ratio="work" :data-task-id="scenario.taskId ?? ''" class="ratio">
            空转 {{ cost.workRatio }}×（handoff {{ cost.handoffs }} / 调用 {{ cost.calls }}）
          </span>
        </p>
        <p v-if="violations.length || errorText" data-testid="error-banner">
          {{ violations.length ? '契约违规：' + violations.join(' / ') : errorText }}
        </p>
      </div>
    </section>
  </main>
</template>

<style>
body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; color: #1c1c1e; }
main { max-width: 1100px; margin: 0 auto; padding: 24px; }
header { display: flex; align-items: baseline; gap: 16px; }
[data-testid='runner-status'] { font: 12px ui-monospace, monospace; padding: 2px 8px; border-radius: 999px; background: #eef; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 16px; }
textarea { width: 100%; height: 420px; font: 13px/1.6 ui-monospace, monospace; padding: 12px; border: 1px solid #d7d7dc; border-radius: 8px; resize: vertical; }
.bar { display: flex; gap: 8px; margin-top: 8px; }
button { padding: 6px 14px; border: 1px solid #c9c9d1; border-radius: 6px; background: #fff; cursor: pointer; }
button[data-testid='run'] { background: #1c1c1e; color: #fff; border-color: #1c1c1e; }
ol { margin: 0; padding: 12px; height: 420px; overflow: auto; border: 1px solid #e3e3e8; border-radius: 8px; font: 12px/1.7 ui-monospace, monospace; list-style: none; }
li { display: flex; gap: 8px; }
[data-testid='error-banner'] { color: #b3261e; font: 12px ui-monospace, monospace; }
/* 横幅（U6 stale / U7 author-estimate）：两类同为页面级提示，用底色区分「过期」与「估计」。 */
.banner { margin: 12px 0 0; padding: 8px 12px; border-radius: 8px; border: 1px solid #f0d3a8; background: #fff4e5; color: #7a4b00; font: 12px/1.6 ui-monospace, monospace; }
.banner-note { border-color: #c9d8f5; background: #eef4ff; color: #1f3f6d; }
.ratio { margin-right: 12px; font: 12px ui-monospace, monospace; }
@media (max-width: 800px) { .grid { grid-template-columns: 1fr; } }
</style>
