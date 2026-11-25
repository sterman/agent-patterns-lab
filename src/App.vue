<script setup lang="ts">
// 编排层：持有全部业务状态（当前页 / 代码 / 事件 / 状态 / 成本）+ 四条分割线的尺寸。
// 组件只负责呈现，判据都在 src/runtime/** 与 src/render/**（本卡不改这两个目录的既有语义）。
//
// 布局尺寸只在这里：树宽 treeW / 说明区高度 docPct / 三栏权重 cols。
// 换算（钳位、退化、px↔百分比）全在 src/ui/splitLayout.ts 的纯函数里，本文件只做「谁在拖、拖到哪」的接线。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { scenarios, usesFrameworkCtx, type StackId } from './registry'
import { DEFAULT_CONFIG, loadConfig, type DemoConfig } from './config'
import { createRunner, runnerTimeoutMs, timeoutMessage } from './runtime/runner'
import { validate, type Ev, type Msg } from './runtime/schema'
import { costBreakdown, type CostBreakdown } from './runtime/cost'
import { bannersFor, frontOfDoc } from './render/banners'
import AppShell from './components/AppShell.vue'
import ScenarioTree from './components/ScenarioTree.vue'
import SplitHandle from './components/SplitHandle.vue'
import DocPanel from './components/DocPanel.vue'
import CodePane from './components/CodePane.vue'
import { applyFileEdit, toPlainFiles } from './ui/codePanel'
import ChatPane from './components/ChatPane.vue'
import MessagePane from './components/MessagePane.vue'
import IngestPanel from './components/IngestPanel.vue'
import { filesForStack, resolveStackOnSwitch, stackIdsOf, stackLabel } from './ui/stackPanel'
import { createLinkHighlight, linkTargetOf } from './ui/linkHighlight'
import {
  DEFAULTS,
  SPLIT_A,
  SPLIT_B,
  STORAGE_KEYS,
  clampA,
  clampB,
  defaultColumns,
  docHeightFromDrag,
  resizeColumns,
  treeWidthFromDrag,
  type ColumnWeights,
} from './ui/splitLayout'
import { readNumber, readNumberArray, writeNumber, writeNumberArray } from './ui/persist'

const current = ref(0)
const scenario = computed(() => scenarios[current.value])
// 代码面板的真源（K3）：**当前技术栈的文件表**，不再是单个字符串。
//   · 编辑只改这份副本（applyFileEdit 返回新对象，registry 的原文永不被就地改写）；
//   · 运行把 {files, entry} 交给 runner，runner 在 postMessage 之前自己 structuredClone
//     —— UI 与在飞的 run 不共享引用（编辑不会改变已经跑起来的那一次）；
//   · 重置 = 从 registry 重取，见 reset()；初值同样走 filesForStack（结构化克隆，不是引用）。
// `currentStack` = 技术栈选择器选中的那个栈（K4 起由 AppShell 的 #stack 槽里的选择器驱动）：
// 换栈 = 换一份 files + 清空上一轮结论（见 selectStack）。
const currentStack = ref<StackId>(scenarios[0].defaultStack)
const currentSource = computed(() => scenario.value.stacks[currentStack.value])
const entry = computed(() => currentSource.value.entry)
const files = ref<Record<string, string>>(filesForStack(scenarios[0], scenarios[0].defaultStack))
// 选择器按钮的顺序 = registry 里 stacks 的注册顺序（不排序：按钮位置是用户能看见的东西）。
const stackIds = computed(() => stackIdsOf(scenario.value))
/** 换栈：只改 currentStack，然后走 reset() —— 重置本身就会从 registry 重取该栈的文件表。 */
function selectStack(id: StackId) {
  if (id === currentStack.value) return
  currentStack.value = id
  // reset() 已从 registry 重取 stacks[currentStack.value].files 并清空上一轮结论
  reset()
}
const events = ref<Ev[]>([])
const status = ref<'idle' | 'running' | 'terminated' | 'error'>('idle')
const terminatedBy = ref<string | null>(null)
const runId = ref(0)
const violations = ref<string[]>([])
const errorText = ref<string | null>(null)
const cost = ref<CostBreakdown | null>(null)
// ── 双视角面板（C2b）：message 数组 + 三向联动的两个「谁高亮」指针 ─────────────
// messages 只来自 trace.messages（与事件流同源），ran 区分「没跑过」与「跑过但这页没有消息」。
const messages = ref<Msg[]>([])
const ran = ref(false)
const linkedSeq = ref<number | null>(null)
const linkedEventIndex = ref<number | null>(null)
// 高亮 2s 后自动熄灭（连点会重置计时）。归属本文件：三处视图共享同一个「现在高亮谁」。
const link = createLinkHighlight(2000, () => {
  linkedSeq.value = null
  linkedEventIndex.value = null
})
// 代码格的外层（#code 槽里的 .code-stack）。注意：它是 display:flex + overflow:hidden，**自身永不滚动**，
// 真正的滚动器在 CodePane 内部（CodeMirror 的滚动层 / 占位 textarea），见 scrollCodeTop()。
const codeStackRef = ref<HTMLElement | null>(null)
// 超时上限按 provider 派生（v6 C4-fix）：mock 档 5s（老行为）、live 档 demo.config.json 的
// timeoutMs × LIVE_PAGE_TIMEOUT_FACTOR（现值 8，K2 起由 4 提到 8；30s×8=240s 装得下最长页 6 次串行）。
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
  // 运行中不显示上一轮的旧数据：先清消息与联动，跑完再一起换上（避免「半新半旧」的两份视图）。
  messages.value = []
  ran.value = false
  clearLink()
  violations.value = []
  errorText.value = null
  terminatedBy.value = null
  cost.value = null
  // 用哪个 worker 由**运行中的那一次**决定（选中栈 + 该栈入口 + 页 runtime），不由页单独决定：
  // 迁移过的页（入口在 stacks/ 下）里，langgraph 栈要 framework worker（自带 @langchain/langgraph + 框架 ctx，
  // 页面才拿得到 node()），ai-sdk 栈不需要框架 ctx、继续走手写 worker。判据只在 registry 的
  // usesFrameworkCtx 一处，测试侧选 ctx 工厂用的也是它 —— 别在这里复制一份。
  const trace = await runner.run(
    // 运行态隔离：files.value 是响应式代理，必须先摊平（structuredClone 克隆不了 Proxy，见 codePanel.ts）
    { files: toPlainFiles(files.value), entry: entry.value },
    scenario.value.id,
    tone,
    usesFrameworkCtx(currentStack.value, entry.value, scenario.value.runtime),
  )
  runId.value = trace.runId
  events.value = trace.events
  // 消息数组与事件流同源：trace.messages 就是本轮的持久化形态（缺字段 = 这轮没有消息域产出）。
  messages.value = trace.messages ?? []
  ran.value = true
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
  // 重置 = 从 registry **重取**当前栈的 files（不是「存一份编辑前的快照」）：
  // registry 是唯一的原始真源，编辑只发生在 files 这份结构化克隆的副本上。
  files.value = structuredClone(scenario.value.stacks[currentStack.value].files)
  events.value = []
  messages.value = []
  ran.value = false
  // 复位 = 本轮结论作废：高亮与自动熄灭的计时器都必须一起清掉，否则 2s 后旧回调又改状态。
  clearLink()
  violations.value = []
  errorText.value = null
  terminatedBy.value = null
  cost.value = null
  status.value = 'idle'
}

/** 页签编辑回写：App 持唯一真源（files），codePanel 只回一个新对象（原对象不动）。 */
function onFileEdit(path: string, value: string) {
  files.value = applyFileEdit(files.value, path, value)
}

/** 切页 = 换 current + 重置（代码换成该栈的文件，事件与成本清空）。 */
function selectScenario(index: number) {
  if (index < 0 || index >= scenarios.length || index === current.value) return
  current.value = index
  // 换页保栈（B1）：新页注册了当前栈就**保持用户的选择**，没注册才回落该页 defaultStack。
  // 取栈时机改在这里 —— registry 里各页的 defaultStack 是「该页默认栈」的契约，不动它。
  currentStack.value = resolveStackOnSwitch(currentStack.value, scenario.value)
  reset()
}

// ── 三向联动（chat ⇄ message 树 ⇄ 事件日志） ─────────────────────────────────
// 一条消息在三处都有落点：Msg.eventIndex 指回事件流，所以「点消息」只需一次查表就能同时点亮另外两处。
// 指针只存「谁高亮」，不存副本：三处视图各自按自己的 props 渲染，数据仍只有一份（messages / events）。

/** 清高亮 + 取消自动熄灭计时（复位 / 重跑 / 切页都走这里）。 */
function clearLink() {
  linkedSeq.value = null
  linkedEventIndex.value = null
  link.clear()
}

/**
 * 点消息后把代码区滚回顶部：先看这段代码，再看它在对话里留下了什么。
 *
 * 滚的不是 codeStackRef 自己 —— `.code-stack` 是 flex + `overflow:hidden`，scrollTop 永远是 0（旧实现 = 死代码）。
 * 会滚的是 CodePane 内部那几个元素：CodeMirror 的滚动层 / 异步 chunk 未到时的占位 textarea / `.code-body`。
 *
 * 这里**不写死 CodeMirror 的类名**：那串字节一旦进入口 chunk，tests/ui-shell.test.ts 的门 ②
 * （首屏不背高亮库）就会红 —— 门是按字节搜 CM 特征串的，不区分「选择器里的字符串」和「库代码」。
 * 所以改成扫编辑区子树、把「确实滚过」的元素逐个归零：谁在滚谁就被清，与编辑器实现细节解耦。
 */
function scrollCodeTop() {
  if (typeof window === 'undefined') return
  const stack = codeStackRef.value
  if (!stack) return
  // 只扫代码栏（.code-pane）：事件日志可能很长，没必要陪跑。
  const pane = stack.querySelector<HTMLElement>('.code-pane') ?? stack
  pane.querySelectorAll<HTMLElement>('*').forEach((el) => {
    if (el.scrollTop !== 0) el.scrollTop = 0
  })
}

/** 右栏 message 树 / 中栏 chat 点一条 → 定位事件日志里那条 message 事件。 */
function onSelectMessage(seq: number) {
  linkedSeq.value = seq
  linkedEventIndex.value = messages.value.find((m) => m.seq === seq)?.eventIndex ?? null
  link.set()
  scrollCodeTop()
}

/** 中栏聊天点一条：与右栏点消息同义（两边都是「一条消息」，落点一致才叫联动）。 */
function onSelectChat(seq: number) {
  onSelectMessage(seq)
}

/**
 * 事件日志 / state 日志点一行 → 联动到这一行。
 * 判据在 linkTargetOf（纯函数，可单测）：任何事件都高亮它自己那行；只有 message 事件才带 seq，
 * 所以点 run.start 之类只亮事件日志，chat 与 message 树不动 —— 「点了没反应」与「点错了」都不该有。
 */
function onSelectEvent(index: number) {
  const target = linkTargetOf(events.value, index)
  if (!target) return
  linkedEventIndex.value = target.eventIndex
  // 非 message 事件：seq 为 null，chat / 树不点亮（它们按 seq 索引，没有可指的条目）
  linkedSeq.value = target.seq
  link.set()
}

// ── 布局尺寸（四条分割线） ────────────────────────────────────────────────────
type SplitWhich = 'a' | 'b' | 'c' | 'd'

/** 树宽（px） / 说明区高度（占主区百分比） / 三栏 px 比例权重 */
const treeW = ref(SPLIT_A.def)
const docPct = ref(SPLIT_B.def)
const cols = ref<ColumnWeights>([...DEFAULTS.cols])
/** 主区实测高度（px）。B 线要把像素位移换成百分比，必须知道分母；测不到时由换算函数自己退化。 */
const mainH = ref(0)

// 拖拽基线：SplitHandle 给的是**相对本次按下点**的累计位移，不是增量，
// 所以每次 start 都记下当时的尺寸，move 时用「基线 + 位移」重算，而不是在上一帧结果上累加。
let baseA = SPLIT_A.def
let baseB = SPLIT_B.def
let baseCols: ColumnWeights = [...DEFAULTS.cols]

/** 外壳组件实例（用来量 .main-col / .bottom-row 的真实尺寸，而不是另存一份数字）。 */
const shellRef = ref<{ $el?: unknown } | null>(null)

function shellRoot(): HTMLElement | null {
  const el = shellRef.value?.$el
  return el instanceof HTMLElement ? el : null
}

function mainColEl(): HTMLElement | null {
  return shellRoot()?.querySelector('.main-col') ?? null
}

function bottomRowEl(): HTMLElement | null {
  return shellRoot()?.querySelector('.bottom-row') ?? null
}

/**
 * 右下三栏的实测总宽。取不到（SSR / 首帧未布局 / 元素隐藏）时用 900 兜底：
 * 900 比「三栏最小宽度之和」660 仍有 240px 余量，换算出的比例不会让某一栏瞬间贴到下限。
 */
function rowWidth(): number {
  const el = bottomRowEl()
  const width = el?.clientWidth ?? 0
  return width > 0 ? width : 900
}

function measureMain() {
  mainH.value = mainColEl()?.clientHeight ?? 0
}

const onWindowResize = () => measureMain()

function onSplitStart(which: SplitWhich) {
  if (which === 'a') {
    baseA = treeW.value
  } else if (which === 'b') {
    // B 线的分母就是主区高度：按下时重新量一次，避免窗口改过大小、百分比换算出错。
    measureMain()
    baseB = docPct.value
  } else {
    baseCols = [...cols.value]
  }
}

function onSplitMove(which: SplitWhich, delta: number) {
  if (which === 'a') {
    treeW.value = treeWidthFromDrag(baseA, delta)
  } else if (which === 'b') {
    docPct.value = docHeightFromDrag(baseB, delta, mainH.value)
  } else {
    cols.value = resizeColumns(baseCols, which, delta, rowWidth())
  }
}

/**
 * C / D 是同一份三栏权重的两个快照：三条权重是一个整体（改一栏必动两栏），
 * 所以任何一次 C/D 拖拽结束都把**整份**权重同时写给 ap-lab:split:c 与 ap-lab:split:d。
 * 读取时以 d 优先（见 onMounted 的注释），c 只是旧版本 / d 坏值时的兜底。
 */
function persistColumns() {
  writeNumberArray(STORAGE_KEYS.splitC, [...cols.value])
  writeNumberArray(STORAGE_KEYS.splitD, [...cols.value])
}

function onSplitEnd(which: SplitWhich) {
  if (which === 'a') writeNumber(STORAGE_KEYS.splitA, treeW.value)
  else if (which === 'b') writeNumber(STORAGE_KEYS.splitB, docPct.value)
  else persistColumns()
}

/** 复位（Home / 双击）：回到 DEFAULTS 并立刻落盘 —— 否则刷新后旧尺寸又回来了。 */
function onSplitReset(which: SplitWhich) {
  if (which === 'a') {
    treeW.value = DEFAULTS.a
    writeNumber(STORAGE_KEYS.splitA, treeW.value)
  } else if (which === 'b') {
    docPct.value = DEFAULTS.b
    writeNumber(STORAGE_KEYS.splitB, docPct.value)
  } else {
    cols.value = defaultColumns()
    persistColumns()
  }
}

/**
 * 尺寸 → CSS 变量。绑在 AppShell 根节点上（单根组件，style 走 fallthrough），
 * 于是 .shell 之下的所有面板都由这几个变量驱动，组件里不再各存一份宽度。
 */
const shellVars = computed(() => ({
  '--tree-w': `${treeW.value}px`,
  '--doc-h': `${docPct.value}%`,
  '--w-code': String(cols.value[0]),
  '--w-chat': String(cols.value[1]),
  '--w-state': String(cols.value[2]),
}))

/** 「这一格没存过」的哨兵：权重必须为正，负数不可能来自真实存储，用它区分「缺省」与「存了等分」。 */
const ABSENT: ColumnWeights = [-1, -1, -1]

onMounted(() => {
  treeW.value = clampA(readNumber(STORAGE_KEYS.splitA, SPLIT_A.def))
  docPct.value = clampB(readNumber(STORAGE_KEYS.splitB, SPLIT_B.def))

  // c / d 都是「整份三栏权重」的快照；以 d 优先，因为 d 是最晚引入、也是 C/D 两条线共用写入的那份，
  // c 只在旧版本（历史上只存 c）或 d 坏值时兜底 —— 两个都不可用时回默认等分。
  const fromD = readNumberArray(STORAGE_KEYS.splitD, ABSENT)
  const saved = fromD[0] > 0 ? fromD : readNumberArray(STORAGE_KEYS.splitC, ABSENT)
  if (saved[0] > 0 && saved[1] > 0 && saved[2] > 0) {
    cols.value = [saved[0], saved[1], saved[2]]
  }

  measureMain()
  if (typeof window !== 'undefined') window.addEventListener('resize', onWindowResize)
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('resize', onWindowResize)
  // 联动计时器必须跟着卸载一起销毁：否则 2s 后的回调会写进已卸载组件的 ref。
  link.dispose()
  runner.dispose()
})
</script>

<template>
  <AppShell
    ref="shellRef"
    :style="shellVars"
    :section="scenario.section"
    :title="scenario.title"
    :status="status"
    :status-text="statusText"
    :terminated-by="terminatedBy"
    :run-id="runId"
  >
    <!-- 页级横幅（U6 / U7）：文案真源在 src/render/banners.ts，模板只负责摆放与 testid。
         位置在主体之前；与运行结果栏里的 error-banner 同属「页面告警」一族。 -->
    <template #banners>
      <p v-if="staleBanner" data-testid="stale-banner" class="banner">{{ staleBanner.text }}</p>
      <p v-if="authorEstimateBanner" data-testid="author-estimate-banner" class="banner banner-note">
        {{ authorEstimateBanner.text }}
      </p>
    </template>

    <!-- 技术栈选择器（K4 需求②）：一条普通 strip，落在 AppShell 的 #stack 槽里（header 之后、横幅之前）。
         它不是第七个区域：没有 tint、没有标题类，只改 currentStack（换栈 = 换 files + 清上一轮结论）。 -->
    <template #stack>
      <div class="stack-bar" role="group" aria-label="技术栈" data-testid="stack-picker">
        <span class="stack-label">技术栈</span>
        <button
          v-for="id in stackIds"
          :key="id"
          type="button"
          class="stack-opt"
          :class="{ 'is-active': id === currentStack }"
          :data-stack="id"
          :aria-pressed="id === currentStack ? 'true' : 'false'"
          @click="selectStack(id)"
          >{{ stackLabel(id) }}</button
        >
      </div>
    </template>

    <template #tree>
      <ScenarioTree :items="navItems" :current="current" @select="selectScenario" />
    </template>

    <template #split-a>
      <SplitHandle
        which="a"
        orientation="vertical"
        @start="onSplitStart('a')"
        @move="onSplitMove('a', $event)"
        @end="onSplitEnd('a')"
        @reset="onSplitReset('a')"
      />
    </template>

    <template #doc>
      <DocPanel :doc="scenario.doc" :page-title="scenario.title" />
    </template>

    <template #split-b>
      <SplitHandle
        which="b"
        orientation="horizontal"
        @start="onSplitStart('b')"
        @move="onSplitMove('b', $event)"
        @end="onSplitEnd('b')"
        @reset="onSplitReset('b')"
      />
    </template>

    <!-- 代码栏（K4）：只剩编辑器 —— 运行结果迁进状态面板第三段（输出），
         所以这一格不再上下叠两个面板。:data-stack 是「换栈真的换了内容」的可观察证据。 -->
    <template #code>
      <div ref="codeStackRef" class="code-stack" :data-stack="currentStack">
        <CodePane
          :files="files"
          :entry="entry"
          :running="status === 'running'"
          :runtime="scenario.runtime"
          @update:file="onFileEdit"
          @run="run('ok')"
          @run-fail="run('fail')"
          @reset="reset"
        />
      </div>
    </template>

    <template #split-c>
      <SplitHandle
        which="c"
        orientation="vertical"
        @start="onSplitStart('c')"
        @move="onSplitMove('c', $event)"
        @end="onSplitEnd('c')"
        @reset="onSplitReset('c')"
      />
    </template>

    <!-- 中栏 chat 视图 / 右栏 message 树 + state 日志（C2b）：数据只从本文件的 messages / events 派生。 -->
    <template #chat>
      <ChatPane :messages="messages" :has-run="ran" :linked-seq="linkedSeq" @select="onSelectChat" />
    </template>

    <template #split-d>
      <SplitHandle
        which="d"
        orientation="vertical"
        @start="onSplitStart('d')"
        @move="onSplitMove('d', $event)"
        @end="onSplitEnd('d')"
        @reset="onSplitReset('d')"
      />
    </template>

    <template #state>
      <MessagePane
        :messages="messages"
        :events="events"
        :has-run="ran"
        :linked-seq="linkedSeq"
        :cost="cost"
        :violations="violations"
        :error-text="errorText"
        :run-id="runId"
        :task-id="scenario.taskId"
        :linked-event-index="linkedEventIndex"
        @select="onSelectMessage"
        @select-event="onSelectEvent"
      />
      <!-- K10：导入入口落在状态面板区域内（不是第七个区域，无 data-region）。
           必须在 MessagePane 之后：状态面板的三段顺序是既有契约，导入 UI 只是区域内的追加。 -->
      <IngestPanel />
    </template>
  </AppShell>
</template>

<style>
/* ─────────────────────────────────────────────────────────────────────────────
   布局与断点（**单一真源**）：改栅格只改这一段。

     窄屏（<1280px）      主体纵向：树变成左侧抽屉（fixed，面板滑出/滑入）；三栏纵向堆叠；
                          四条分割线隐藏（display:none）—— 手机上按像素调布局没有意义。
     ≥1280px             树 | A线 | 主区（上：说明 34%；下：代码 | C线 | chat | D线 | message）

   断点只有这一个：splitLayout.ts 的 isNarrow() 必须与这里的 1280 成对改。
   桌面规则一律写在 @media (min-width: 1280px) 里（不用 max-width 写桌面：那样默认值一改就漏）。

   任何宽度都不许出现页面级横向滚动：外层 overflow:hidden + 每个面板 min-width:0/min-height:0，
   长内容（表格、代码、事件字段）由各自的内部 overflow 消化。
   ───────────────────────────────────────────────────────────────────────────── */
:root {
  --bg: #ffffff;
  --fg: #1c1c1e;
  --muted: #5c5c66;
  /* 两级线色，分工不许混：
     - --line        内部细线：说明小节之间、表格格线等「同区域内的分隔」，只需可辨（对白底 ≥2:1）；
     - --line-strong 区域边界：四条分割线 A/B/C/D、顶栏下边、三栏上边，要一眼看出「换区了」（对白底 ≥3:1）。
     两档都比旧值深：早期过淡的线在白底上几乎看不见（用户抱怨「分不清边界」）。 */
  --line: #b0b0c0;
  --line-strong: #8f8fa3;
  --panel: #fbfbfd;
  /* 文件页签（CodePane）的选中/hover 态色。
     选中 = 反相填充：底色取正文字色、文字取画布色。两个都是随主题翻转的语义 token，
     所以浅色 / 深色各自成立，不需要在暗色块里重复定义（改 --fg / --bg 就同时改页签）。
     实测对比（scripts 见 design-token-palette-verification / contrast.py）：
       浅色 #ffffff on #1c1c1e = 17.01:1；深色 #16181d on #e8e8ee = 14.55:1；
       选中底色对画布同值为 17.01:1 / 14.55:1 —— 未选中是 transparent（画布色），差异一眼可辨。
     hover 只提一档（底色 --panel、描边 --line-strong、文字 --fg），必须明显弱于选中态：
       描边 2.14→3.17:1（浅）/ 2.24→3.20:1（深），文字 6.61→16.46:1（浅）/ 6.38→13.51:1（深）。 */
  --tab-active-bg: var(--fg);
  --tab-active-fg: var(--bg);
  --tab-hover-bg: var(--panel);
  --tab-hover-border: var(--line-strong);
  --radius: 10px;
  /* 字号下限（硬判据）：正文 15px、代码/标签 13px。全仓不许出现 12px 字号。 */
  --font-body: 15px;
  --font-code: 13px;
  /* 六个区域标题的唯一字号：任何标题类都不许再自己写 font-size。 */
  --font-title: 15px;
  /* 页面主标题（顶栏那个 h1）专用字号：比区域标题大一档，全仓只在 .page-title 用。 */
  --font-page-title: 18px;
  /* 分割线：视觉仍是 1px（--split-w），拖拽命中区是 --split-hit（见 SplitHandle 的 flex-basis）。
     线色取 --line-strong：四条分割线是区域边界，不是内部细线。 */
  --split-w: 1px;
  --split-color: var(--line-strong);
  --split-hit: 10px;
  /* 滚动条：显式给尺寸与配色，不依赖系统 overlay（overlay 滚动条静止时宽度为 0，看着就像「没有滚动条」）。 */
  --scroll-size: 10px;
  --scroll-thumb: #b9b9c6;
  --scroll-track: transparent;
  /* 四条分割线驱动的尺寸；运行期由 App.vue 的 shellVars 覆盖。 */
  --tree-w: 260px;
  --doc-h: 34%;
  --w-code: 1;
  --w-chat: 1;
  --w-state: 1;
}

/* 六个区域的分色 token：只用于标题文字与标题左色条（不染背景、不染正文）。
   值已按 WCAG 对 #ffffff 核算（浅色 5.22–7.46），暗色块里另有提亮档。 */
[data-region='header'] {
  --region-tint: #2f5fd0;
}
[data-region='tree'] {
  --region-tint: #5b616e;
}
[data-region='doc'] {
  --region-tint: #0f7a6c;
}
[data-region='code'] {
  --region-tint: #8a5a00;
}
[data-region='chat'] {
  --region-tint: #7a4bd0;
}
[data-region='state'] {
  --region-tint: #a3231b;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #16181d;
    --fg: #e8e8ee;
    --muted: #9a9aa6;
    /* 暗色同样两级：--line 内部细线、--line-strong 区域边界（对 #16181d 各自 ≥2:1 / ≥3:1）。 */
    --line: #4a5163;
    --line-strong: #5f6880;
    --panel: #1c1f26;
    --scroll-thumb: #4a4f5e;
    --scroll-track: transparent;
  }
  /* 暗色下区域色提亮一档（对 #16181d 实测 6.60–8.32，全部 ≥4.5）。 */
  [data-region='header'] {
    --region-tint: #6f9bff;
  }
  [data-region='tree'] {
    --region-tint: #a6adbc;
  }
  [data-region='doc'] {
    --region-tint: #4fc0ad;
  }
  [data-region='code'] {
    --region-tint: #e0a83e;
  }
  [data-region='chat'] {
    --region-tint: #b394f5;
  }
  [data-region='state'] {
    --region-tint: #f08a80;
  }
}

* {
  box-sizing: border-box;
  /* 显式细滚动条：Firefox 走这两条，Chromium/Safari 走下面的伪元素，两条路都可见。 */
  scrollbar-width: thin;
  scrollbar-color: var(--scroll-thumb) var(--scroll-track);
}

::-webkit-scrollbar {
  width: var(--scroll-size);
  height: var(--scroll-size);
}
::-webkit-scrollbar-thumb {
  background: var(--scroll-thumb);
  border-radius: 6px;
}
::-webkit-scrollbar-thumb:hover {
  background: var(--muted);
}
::-webkit-scrollbar-track {
  background: var(--scroll-track);
}
::-webkit-scrollbar-corner {
  background: transparent;
}

/* 页面主标题（顶栏 h1）：18px，比区域标题大一档，全仓唯一一处定义。
   只给字号/字重/行高与盒子，不加色条、不染颜色（颜色随 --fg 继承）。 */
.page-title {
  margin: 0;
  font-size: var(--font-page-title);
  font-weight: 700;
  line-height: 1.3;
}

/* 六个区域标题的统一规格：15px / 700 / 行高 1.3；左 3px 色条 + 文字都用 --region-tint。
   token 由 [data-region='…'] 提供，所以组件里不写任何颜色。 */
.region-title {
  position: relative;
  margin: 0;
  padding-left: 11px;
  min-width: 0;
  font-size: var(--font-title);
  font-weight: 700;
  line-height: 1.3;
  color: var(--region-tint, var(--fg));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.region-title::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 3px;
  height: 1em;
  border-radius: 2px;
  transform: translateY(-50%);
  background: var(--region-tint, var(--fg));
}
/* 标题行：六个区域等高（min-height 一处给），左标题右附属信息 */
.region-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 26px;
  min-width: 0;
}
/* 右侧附属信息（计数 / 文件名 / 模式） */
.region-meta {
  margin-left: auto;
  font-size: 13px;
  font-weight: 400;
  color: var(--muted);
  white-space: nowrap;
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

/* 拖拽分割线期间禁掉选区：否则拖过文字会选中一大片，松手后还留着高亮。
   由 SplitHandle 在 <body> 上加/去这个类（组件里不该出现全局选择器）。 */
.is-splitting {
  user-select: none;
}

.shell {
  display: flex;
  flex-direction: column;
  height: 100dvh;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.shell-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 18px;
  /* 顶栏下边属区域边界，用 --line-strong 而不是内部细线。 */
  border-bottom: 1px solid var(--line-strong);
  background: var(--panel);
  min-width: 0;
  flex: none;
}

.shell-title {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.shell-section {
  font-size: 13px;
  color: var(--muted);
  letter-spacing: 0.05em;
}

/* 页名走 .page-title（font-size 由 --font-page-title 给），这里只留盒子与截断。 */
.shell-head h1 {
  margin: 0;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

[data-testid='runner-status'] {
  margin-left: auto;
  font: 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.14);
  white-space: nowrap;
}

.shell-banners {
  padding: 0 18px;
  min-width: 0;
  flex: none;
}

/* 没有横幅时不留空行（16 页当前都没有 stale / author-estimate 声明）。 */
.shell-banners:empty {
  display: none;
}

/* ── 技术栈选择器条（K4）───────────────────────────────────────────────────
   一条普通 strip，落在 header 与横幅之间；**不是第七个区域**：没有 data-region、没有
   --region-tint、没有标题类（六个区域那套分色/等高规则一概不适用）。
   它不参与栅格：flex:none，只占自己那一行；没传 #stack 槽时（:empty）整条消失。 */
.shell-stack {
  padding: 8px 18px 0;
  flex: none;
  min-width: 0;
}

.shell-stack:empty {
  display: none;
}

.stack-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.stack-label {
  font-size: 13px;
  color: var(--muted);
  letter-spacing: 0.05em;
}

/* 栈按钮：胶囊（999px）—— 与 runner-status 同一族，明确是「可态切换」而不是区域标题。 */
.stack-opt {
  padding: 2px 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}

/* 选中态：描边加深一档（--line-strong）+ 淡底 + 加粗，三个信号同时给，不只靠颜色。 */
.stack-opt.is-active {
  border-color: var(--line-strong);
  background: rgba(127, 127, 127, 0.12);
  font-weight: 700;
}

/* ── 窄屏默认（<1280px）：纵向 + 树抽屉 ───────────────────────────────────── */
.shell-main {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

/* 抽屉容器：fixed 覆盖层，本身不占栅格。面板的滑出/滑入与把手位置由 ScenarioTree 自己管
   （把手必须留在视口里，所以 transform 不能挂在这一层，否则抽屉关着时就点不到开关）。 */
.tree-col {
  position: fixed;
  inset: 0 auto 0 0;
  width: min(300px, 86vw);
  z-index: 30;
  display: flex;
  min-height: 0;
  overflow: hidden;
}

.main-col {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.doc-area {
  flex: 0 0 var(--doc-h);
  display: flex;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-bottom: var(--split-w) solid var(--split-color);
}

.bottom-row {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  /* 窄屏三栏叠起来放不下一屏：滚动发生在这一层（页面级滚动仍然是零）。 */
  overflow-y: auto;
}

.cell {
  display: flex;
  flex-direction: column;
  /* 窄屏每格给一个可用下限（220px）——否则三栏平分 66% 视高，代码区只剩十几像素。 */
  flex: 1 1 auto;
  min-height: 220px;
  min-width: 0;
  overflow: hidden;
  border-top: var(--split-w) solid var(--split-color);
}

/* 窄屏隐藏四条分割线：纵向堆叠下按像素调布局没有意义，键盘焦点也不该停在看不见的线上。 */
[role='separator'] {
  display: none;
}

.pane {
  min-width: 0;
  min-height: 0;
  padding: 12px 16px;
}

/* 正文里的长 token（事件字段、URL）不许把栏撑宽。 */
.pane :where(p, li, span, code) {
  overflow-wrap: anywhere;
}

/* 代码格（K4）：只剩编辑器一个子元素，所以不再是「grid 两行」——单子元素占满整列。
   滚动仍发生在 CodePane 内部（.code-stack 自身 overflow:hidden，永不滚）。 */
.code-stack {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.code-stack > * {
  flex: 1 1 auto;
  min-height: 0;
}

/* chat / message 两条占位样式随 C2b 的真视图一起删除：占位 div 已不存在，留着就是死样式。 */

/* 横幅（U6 stale / U7 author-estimate）：两类同为页面级提示，用底色区分「过期」与「估计」。 */
.banner {
  margin: 10px 0 0;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid #f0d3a8;
  background: #fff4e5;
  color: #7a4b00;
  font: 13px / 1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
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

/* ── 桌面（≥1280px）：树 | A线 | 主区（说明 34% + 三栏等分） ───────────────── */
@media (min-width: 1280px) {
  .shell-main {
    flex-direction: row;
  }

  .tree-col {
    position: static;
    inset: auto;
    flex: 0 0 var(--tree-w);
    width: var(--tree-w);
    min-width: 200px;
    max-width: 420px;
    border-right: var(--split-w) solid var(--split-color);
    background: var(--panel);
  }

  .doc-area {
    border-bottom: 0;
  }

  .bottom-row {
    flex-direction: row;
    overflow: hidden;
  }

  .cell {
    /* 桌面上高度由 .bottom-row 决定，不需要下限（拖到极窄也是横向压缩，不是纵向）。 */
    flex: 1 1 0;
    min-height: 0;
    border-top: 0;
  }

  /* 三栏宽度 = 权重（px 比例）× 剩余空间；min-width 兜住「拖到极窄也不可读」。 */
  .cell-code {
    flex: var(--w-code) 1 0;
    min-width: 220px;
  }

  .cell-chat {
    flex: var(--w-chat) 1 0;
    min-width: 220px;
    border-left: var(--split-w) solid var(--split-color);
  }

  .cell-state {
    flex: var(--w-state) 1 0;
    min-width: 220px;
    border-left: var(--split-w) solid var(--split-color);
  }

  /* 桌面恢复四条分割线（display 由这里统一给：组件里写 display 会压过窄屏的 display:none）。 */
  [role='separator'] {
    display: block;
  }
}
</style>