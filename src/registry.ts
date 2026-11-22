// 加一个目录 = 多一个场景。构建时静态收集，不做运行时请求。
// 列表顺序 = docs/pattern-catalog.md 的页号：1 prompt-chaining / 2 routing / 3 parallelization /
// 4 orchestrator-workers / 5 evaluator-optimizer / 6 react / 7 structured-output / 8 memory /
// 9 guardrails / 10 hitl / 11 supervisor / 12 reflection / 13 self-consistency / 14 rag /
// 15 durable-run / 16 cost-budget / 17 loop-interop / 18 complaint-triage /
// 19 procurement-sourcing / 20 equipment-triage。
import chainingCode from './scenarios/base/prompt-chaining/scenario.ts?raw'
import chainingLgCode from './scenarios/base/prompt-chaining/stacks/langgraph/scenario.ts?raw'
import chainingSdkCode from './scenarios/base/prompt-chaining/stacks/ai-sdk/scenario.ts?raw'
import chainingDoc from './scenarios/base/prompt-chaining/doc.md?raw'
import { fail as chainingFail, ok as chainingOk } from './scenarios/base/prompt-chaining/fixtures'
import routingCode from './scenarios/base/routing/scenario.ts?raw'
import routingLgCode from './scenarios/base/routing/stacks/langgraph/scenario.ts?raw'
import routingSdkCode from './scenarios/base/routing/stacks/ai-sdk/scenario.ts?raw'
import routingDoc from './scenarios/base/routing/doc.md?raw'
import { failSilent as routingFailSilent, ok as routingOk } from './scenarios/base/routing/fixtures'
import parCode from './scenarios/base/parallelization/scenario.ts?raw'
import parLgCode from './scenarios/base/parallelization/stacks/langgraph/scenario.ts?raw'
import parSdkCode from './scenarios/base/parallelization/stacks/ai-sdk/scenario.ts?raw'
import parDoc from './scenarios/base/parallelization/doc.md?raw'
import { fail as parFail, ok as parOk } from './scenarios/base/parallelization/fixtures'
import owCode from './scenarios/orchestration/orchestrator-workers/scenario.ts?raw'
import owLgCode from './scenarios/orchestration/orchestrator-workers/stacks/langgraph/scenario.ts?raw'
import owSdkCode from './scenarios/orchestration/orchestrator-workers/stacks/ai-sdk/scenario.ts?raw'
import owDoc from './scenarios/orchestration/orchestrator-workers/doc.md?raw'
import { fail as owFail, ok as owOk } from './scenarios/orchestration/orchestrator-workers/fixtures'
import eoCode from './scenarios/base/evaluator-optimizer/scenario.ts?raw'
import eoLgCode from './scenarios/base/evaluator-optimizer/stacks/langgraph/scenario.ts?raw'
import eoSdkCode from './scenarios/base/evaluator-optimizer/stacks/ai-sdk/scenario.ts?raw'
import eoDoc from './scenarios/base/evaluator-optimizer/doc.md?raw'
import { fail as eoFail, ok as eoOk } from './scenarios/base/evaluator-optimizer/fixtures'
import reactCode from './scenarios/base/react/scenario.ts?raw'
import reactLgCode from './scenarios/base/react/stacks/langgraph/scenario.ts?raw'
import reactSdkCode from './scenarios/base/react/stacks/ai-sdk/scenario.ts?raw'
import reactDoc from './scenarios/base/react/doc.md?raw'
import { fail as reactFail, ok as reactOk } from './scenarios/base/react/fixtures'
import soCode from './scenarios/quality/structured-output/scenario.ts?raw'
import soLgCode from './scenarios/quality/structured-output/stacks/langgraph/scenario.ts?raw'
import soSdkCode from './scenarios/quality/structured-output/stacks/ai-sdk/scenario.ts?raw'
import soDoc from './scenarios/quality/structured-output/doc.md?raw'
import { fail as soFail, ok as soOk } from './scenarios/quality/structured-output/fixtures'
import memCode from './scenarios/base/memory/scenario.ts?raw'
import memLgCode from './scenarios/base/memory/stacks/langgraph/scenario.ts?raw'
import memSdkCode from './scenarios/base/memory/stacks/ai-sdk/scenario.ts?raw'
import memDoc from './scenarios/base/memory/doc.md?raw'
import { failSilent as memFailSilent, ok as memOk } from './scenarios/base/memory/fixtures'
import gdCode from './scenarios/quality/guardrails/scenario.ts?raw'
import gdLgCode from './scenarios/quality/guardrails/stacks/langgraph/scenario.ts?raw'
import gdSdkCode from './scenarios/quality/guardrails/stacks/ai-sdk/scenario.ts?raw'
import gdDoc from './scenarios/quality/guardrails/doc.md?raw'
import { fail as gdFail, ok as gdOk } from './scenarios/quality/guardrails/fixtures'
import hitlCode from './scenarios/quality/hitl/scenario.ts?raw'
import hitlLgCode from './scenarios/quality/hitl/stacks/langgraph/scenario.ts?raw'
import hitlSdkCode from './scenarios/quality/hitl/stacks/ai-sdk/scenario.ts?raw'
import hitlDoc from './scenarios/quality/hitl/doc.md?raw'
import { failSilent as hitlFailSilent, ok as hitlOk } from './scenarios/quality/hitl/fixtures'
import supCode from './scenarios/orchestration/supervisor/scenario.ts?raw'
import supLgCode from './scenarios/orchestration/supervisor/stacks/langgraph/scenario.ts?raw'
import supSdkCode from './scenarios/orchestration/supervisor/stacks/ai-sdk/scenario.ts?raw'
import supDoc from './scenarios/orchestration/supervisor/doc.md?raw'
import { fail as supFail, ok as supOk } from './scenarios/orchestration/supervisor/fixtures'
import scCode from './scenarios/advanced/self-consistency/scenario.ts?raw'
import scLgCode from './scenarios/advanced/self-consistency/stacks/langgraph/scenario.ts?raw'
import scSdkCode from './scenarios/advanced/self-consistency/stacks/ai-sdk/scenario.ts?raw'
import scDoc from './scenarios/advanced/self-consistency/doc.md?raw'
import { fail as refFail, failSilent as refFailSilent, ok as refOk } from './scenarios/advanced/reflection/fixtures'
import { failSilent as ragFailSilent, ok as ragOk } from './scenarios/advanced/rag/fixtures'
import { fail as durFail, ok as durOk } from './scenarios/orchestration/durable-run/fixtures'
import { failSilent as costFailSilent, ok as costOk } from './scenarios/quality/cost-budget/fixtures'
import costCode from './scenarios/quality/cost-budget/scenario.ts?raw'
import costLgCode from './scenarios/quality/cost-budget/stacks/langgraph/scenario.ts?raw'
import costSdkCode from './scenarios/quality/cost-budget/stacks/ai-sdk/scenario.ts?raw'
import costDoc from './scenarios/quality/cost-budget/doc.md?raw'
import durCode from './scenarios/orchestration/durable-run/scenario.ts?raw'
import durLgCode from './scenarios/orchestration/durable-run/stacks/langgraph/scenario.ts?raw'
import durSdkCode from './scenarios/orchestration/durable-run/stacks/ai-sdk/scenario.ts?raw'
import durDoc from './scenarios/orchestration/durable-run/doc.md?raw'
import ragCode from './scenarios/advanced/rag/scenario.ts?raw'
import ragLgCode from './scenarios/advanced/rag/stacks/langgraph/scenario.ts?raw'
import ragSdkCode from './scenarios/advanced/rag/stacks/ai-sdk/scenario.ts?raw'
import ragDoc from './scenarios/advanced/rag/doc.md?raw'
import refCode from './scenarios/advanced/reflection/scenario.ts?raw'
import refLgCode from './scenarios/advanced/reflection/stacks/langgraph/scenario.ts?raw'
import refSdkCode from './scenarios/advanced/reflection/stacks/ai-sdk/scenario.ts?raw'
import refDoc from './scenarios/advanced/reflection/doc.md?raw'
import { fail as scFail, failSilent as scFailSilent, ok as scOk } from './scenarios/advanced/self-consistency/fixtures'
import cmpCode from './scenarios/advanced/complaint-triage/scenario.ts?raw'
import cmpLgCode from './scenarios/advanced/complaint-triage/stacks/langgraph/scenario.ts?raw'
import cmpSdkCode from './scenarios/advanced/complaint-triage/stacks/ai-sdk/scenario.ts?raw'
import cmpDoc from './scenarios/advanced/complaint-triage/doc.md?raw'
import { fail as cmpFail, failSilent as cmpFailSilent, ok as cmpOk } from './scenarios/advanced/complaint-triage/fixtures'
import procCode from './scenarios/advanced/procurement-sourcing/scenario.ts?raw'
import procLgCode from './scenarios/advanced/procurement-sourcing/stacks/langgraph/scenario.ts?raw'
import procSdkCode from './scenarios/advanced/procurement-sourcing/stacks/ai-sdk/scenario.ts?raw'
import procDoc from './scenarios/advanced/procurement-sourcing/doc.md?raw'
import { fail as procFail, failSilent as procFailSilent, ok as procOk } from './scenarios/advanced/procurement-sourcing/fixtures'
import eqpCode from './scenarios/orchestration/equipment-triage/scenario.ts?raw'
import eqpLgCode from './scenarios/orchestration/equipment-triage/stacks/langgraph/scenario.ts?raw'
import eqpSdkCode from './scenarios/orchestration/equipment-triage/stacks/ai-sdk/scenario.ts?raw'
import eqpDoc from './scenarios/orchestration/equipment-triage/doc.md?raw'
import { fail as eqpFail, failSilent as eqpFailSilent, ok as eqpOk } from './scenarios/orchestration/equipment-triage/fixtures'
import loopCode from './scenarios/orchestration/loop-interop/scenario.ts?raw'
import loopLgCode from './scenarios/orchestration/loop-interop/stacks/langgraph/scenario.ts?raw'
import loopSdkCode from './scenarios/orchestration/loop-interop/stacks/ai-sdk/scenario.ts?raw'
import loopDoc from './scenarios/orchestration/loop-interop/doc.md?raw'
import { fail as loopFail, failSilent as loopFailSilent, ok as loopOk } from './scenarios/orchestration/loop-interop/fixtures'
import type { Fixture } from './runtime/mock'

// 栈 id 闭集。加一个技术栈 = 先在这里加 id（页面注册项的 stacks、doc.md 的 stacks 行、
// UI 的栈选择器都以它为准），再逐页补内容。
export type StackId = 'langgraph' | 'ai-sdk'

/** 一个栈的源码：`entry` 是入口文件名，`files` 是「相对页目录的路径 → 源码原文」。 */
export interface StackSource {
  files: Record<string, string>
  entry: string
}

export interface Scenario {
  id: string
  title: string
  section: string
  /**
   * 顶层 `code` 是 `stacks[defaultStack].files[entry]` 的**投影**，不许手写第二份：
   * tests/helpers.ts / spine / snapshot 都从 `s.code` 取值，投影让它们的签名不动，
   * 改动面收在 registry 这一处；双真源迟早漂移，所以取值只走 singleFileStacks / 后续的栈注册助手。
   */
  code: string
  /** 每页每个栈各一套源码。栈 id 见 `StackId`。 */
  stacks: Record<StackId, StackSource>
  /** 页面默认展示的栈，必须 ∈ `Object.keys(stacks)`（tests/registry-stacks.test.ts 判）。 */
  defaultStack: StackId
  /** 这页允许访问的演示数据集（K5/K6 的白名单闭合用）。缺省 = 不许读任何数据集。 */
  datasets?: string[]
  doc: string
  // 手写页 / 框架页：框架页要注入 @langchain/langgraph（浏览器里是懒加载 chunk）
  runtime: 'hand-written' | 'framework'
  // 同任务双栏（手写 vs 框架）的标识（catalog §9.3）：只有确实存在两栏的页才写，其余留空 ——
  // 页面上的比值元素按它判「这两个数能不能并列比较」（data-task-id，门 3 读）。
  taskId?: string
  // 每页自带 fixture 表：ok 证明这一页会跑通，fail 证明它知道怎么坏。
  // 期望值不在这里声明：fixtures 只是模型桩，声明自己该产出什么无人执行（U10），
  // 期望值跟着断言走，放在 tests/scenario-gates.test.ts。
  // 只有 silent 一档的页（routing / memory / hitl）把 fail 指向它的专项档：UI 的「跑失效态」必须能触发本页唯一的失效形态。
  // `failSilent` 是可选的第二个失效档：多档页（如页 13 model-flake + silent）的两半各有自己的档，
  // UI 的「跑失效态」仍走主档 `fail`（门 2b 只把 failSilent 当额外金值，不改变主档语义）。
  fixtures: { ok: Fixture; fail: Fixture; failSilent?: Fixture }
}

/**
 * 本卡（K1）的过渡形状：每页现有的单文件 `scenario.ts` 原样投影成**两栈同一份内容**。
 * 真双栈（LangGraph / AI SDK 各写一份、可能多文件）由 K7/K8 逐页替换。
 *
 * 命名约定（K2 的 runtime、K7/K8 的内容迁移都按这条）：
 *   · 栈 id 固定 `langgraph` / `ai-sdk`（`StackId` 闭集）；
 *   · 文件按**目录**分：`stacks/<stack>/scenario.ts`，**不写** `scenario.langgraph.ts` 这种后缀式 ——
 *     tests/scenario-gates.test.ts 的静态门靠 `endsWith('/<id>/scenario.ts')` 判「这页的源码被扫到了」，
 *     后缀式文件名会让它整片失配。
 *
 * 投影等式：顶层 `code` 不手写，永远等于 `stacks[defaultStack].files[entry]`。
 */
function singleFileStacks(code: string): Pick<Scenario, 'code' | 'stacks' | 'defaultStack'> {
  const entry = 'scenario.ts'
  // 每次调用各自建对象：两栈不得共享同一个 files 引用（改一个栈的文件不能顺带改另一个）。
  const source = (): StackSource => ({ files: { [entry]: code }, entry })
  const stacks: Record<StackId, StackSource> = { langgraph: source(), 'ai-sdk': source() }
  const defaultStack: StackId = 'langgraph'
  return { stacks, defaultStack, code: stacks[defaultStack].files[entry] }
}

/**
 * 真双栈（K7 起，替换上面的过渡态）：页面根的 `scenario.ts` 是**共享业务核心**，
 * 两栈各写自己的控制流与模型调用路径，业务文案只从核心 import 一份。
 *
 * 为什么核心留在页根而不是也搬进 `stacks/`（这一条是被门钉出来的，不是偏好）：
 *   · `tests/scenario-gates.test.ts` 的静态门要求每个 registry 页都存在 `<页目录>/scenario.ts`；
 *   · `scripts/verify-docs.mjs` 的 `runPageFixture` 按**磁盘单文件**读 `<页目录>/scenario.ts`，
 *     且只注 `@langchain/langgraph` 一个裸模块 —— 页根的源码因此必须「零框架依赖、单文件可跑」，
 *     AI SDK 的 `ai` 裸模块只能在测试面（tests/helpers.ts）注入。
 * 于是：页根 = 两栈共用的业务核心（也是门 2b / fail-fixtures 的读取面），
 *       `stacks/<stack>/scenario.ts` = 该栈的入口（控制流 + 模型调用方式）。
 */
function dualStacks({
  core,
  langgraph,
  aiSdk,
}: {
  core: string
  langgraph: string
  aiSdk: string
}): Pick<Scenario, 'code' | 'stacks' | 'defaultStack'> {
  const entry = (stack: StackId) => `stacks/${stack}/scenario.ts`
  // 每个栈各自一份 files：核心 + 本栈入口。改一个栈不能顺带改另一个（对象不共享）。
  const source = (stack: StackId): StackSource => ({
    files: { 'scenario.ts': core, [entry(stack)]: stack === 'langgraph' ? langgraph : aiSdk },
    entry: entry(stack),
  })
  const stacks: Record<StackId, StackSource> = { langgraph: source('langgraph'), 'ai-sdk': source('ai-sdk') }
  // 默认栈 = ai-sdk：它的模型调用路径就是把 `ctx.llm` 包进 generateText，事件流与迁移前的
  // 手写页逐条一致（门 2 / 门 2b 的金值、messages 快照都不动）；langgraph 栈是新增的那一栏。
  const defaultStack: StackId = 'ai-sdk'
  return { stacks, defaultStack, code: stacks[defaultStack].files[stacks[defaultStack].entry] }
}

/**
 * 这一栈要不要框架 ctx（提供 `node()` + 非 strict 的 `expect`）？**全仓唯一的判据**。
 *
 * 判据是**入口文件的位置**，不是栈 id 也不是页级 `runtime`：
 *   · 已迁移的页（K7 起）把入口放在 `stacks/<stack>/scenario.ts`。其中 langgraph 栈是图定义，
 *     节点流转要走 `node()`，所以要框架 ctx；ai-sdk 栈只是把 `ctx.llm` 包进 generateText，
 *     要的是**非**框架 ctx。这类页的页级 `runtime` 仍是 'hand-written'（页根核心不带框架依赖），
 *     所以拿页级 runtime 判「用哪个 worker」会把 langgraph 栈错送进手写 worker（拿不到 `node()`）。
 *   · 还没迁移的页（K8 之前）两栈仍是同一份页根 `scenario.ts` 投影，入口路径就是这个文件名，
 *     ctx 形态继续由页级 `runtime` 决定 —— 与迁移前逐字节一致。
 *
 * 唯一一处判据：`src/App.vue`（选 worker）与 `tests/helpers.ts`（选 ctx 工厂）都复用它，
 * 不要再复制一份 —— 两份判据迟早漂移，症状会落在「某个栈跑不起来」而不是判据本身。
 */
export function usesFrameworkCtx(
  stackId: StackId,
  entry: string,
  pageRuntime: Scenario['runtime'],
): boolean {
  return entry.startsWith('stacks/') ? stackId === 'langgraph' : pageRuntime === 'framework'
}

export const scenarios: Scenario[] = [
  {
    id: 'prompt-chaining',
    title: '提示链',
    section: '基础构建块',
    ...dualStacks({ core: chainingCode, langgraph: chainingLgCode, aiSdk: chainingSdkCode }),
    doc: chainingDoc,
    runtime: 'hand-written',
    fixtures: { ok: chainingOk, fail: chainingFail },
  },
  {
    id: 'routing',
    title: '路由',
    section: '基础构建块',
    ...dualStacks({ core: routingCode, langgraph: routingLgCode, aiSdk: routingSdkCode }),
    doc: routingDoc,
    runtime: 'hand-written',
    fixtures: { ok: routingOk, fail: routingFailSilent },
  },
  {
    id: 'parallelization',
    title: '并行化',
    section: '基础构建块',
    ...dualStacks({ core: parCode, langgraph: parLgCode, aiSdk: parSdkCode }),
    doc: parDoc,
    runtime: 'hand-written',
    fixtures: { ok: parOk, fail: parFail },
  },
  {
    id: 'orchestrator-workers',
    title: '编排-工作者（框架栏）',
    section: '编排与协作',
    ...dualStacks({ core: owCode, langgraph: owLgCode, aiSdk: owSdkCode }),
    doc: owDoc,
    runtime: 'framework',
    fixtures: { ok: owOk, fail: owFail },
  },
  {
    id: 'evaluator-optimizer',
    title: '评测-优化',
    section: '基础构建块',
    ...dualStacks({ core: eoCode, langgraph: eoLgCode, aiSdk: eoSdkCode }),
    doc: eoDoc,
    runtime: 'hand-written',
    fixtures: { ok: eoOk, fail: eoFail },
  },
  {
    id: 'react',
    title: 'ReAct（工具循环）',
    section: '基础构建块',
    ...dualStacks({ core: reactCode, langgraph: reactLgCode, aiSdk: reactSdkCode }),
    doc: reactDoc,
    runtime: 'hand-written',
    fixtures: { ok: reactOk, fail: reactFail },
  },
  {
    id: 'structured-output',
    title: '结构化输出',
    section: '基础构建块',
    ...dualStacks({ core: soCode, langgraph: soLgCode, aiSdk: soSdkCode }),
    doc: soDoc,
    runtime: 'hand-written',
    fixtures: { ok: soOk, fail: soFail },
  },
  {
    id: 'memory',
    title: '记忆（写/读）',
    section: '基础构建块',
    ...dualStacks({ core: memCode, langgraph: memLgCode, aiSdk: memSdkCode }),
    doc: memDoc,
    runtime: 'hand-written',
    fixtures: { ok: memOk, fail: memFailSilent },
  },
  {
    id: 'guardrails',
    title: '护栏/守卫',
    section: '基础构建块',
    ...dualStacks({ core: gdCode, langgraph: gdLgCode, aiSdk: gdSdkCode }),
    doc: gdDoc,
    runtime: 'hand-written',
    fixtures: { ok: gdOk, fail: gdFail },
  },
  {
    id: 'hitl',
    title: '人在环中（HITL）',
    section: '基础构建块',
    ...dualStacks({ core: hitlCode, langgraph: hitlLgCode, aiSdk: hitlSdkCode }),
    doc: hitlDoc,
    runtime: 'hand-written',
    fixtures: { ok: hitlOk, fail: hitlFailSilent },
  },
  {
    id: 'supervisor',
    title: '监督者（框架栏）',
    section: '编排与协作',
    ...dualStacks({ core: supCode, langgraph: supLgCode, aiSdk: supSdkCode }),
    doc: supDoc,
    runtime: 'framework',
    fixtures: { ok: supOk, fail: supFail },
  },
  {
    id: 'reflection',
    title: '反思',
    section: '组合与进阶',
    ...dualStacks({ core: refCode, langgraph: refLgCode, aiSdk: refSdkCode }),
    doc: refDoc,
    runtime: 'hand-written',
    // 本页两档失效（catalog §9.1 的 silent + mechanism）：主档 fail = 撞预算的 mechanism，
    // 专项档 failSilent = 跑通但判据无效的 silent。UI 的「跑失效态」仍走主档 fail。
    fixtures: { ok: refOk, fail: refFail, failSilent: refFailSilent },
  },
  {
    id: 'self-consistency',
    title: '自一致性',
    section: '组合与进阶',
    ...dualStacks({ core: scCode, langgraph: scLgCode, aiSdk: scSdkCode }),
    doc: scDoc,
    runtime: 'hand-written',
    fixtures: { ok: scOk, fail: scFail, failSilent: scFailSilent },
  },
  {
    id: 'rag',
    title: '检索增强生成（RAG）',
    section: '组合与进阶',
    ...dualStacks({ core: ragCode, langgraph: ragLgCode, aiSdk: ragSdkCode }),
    doc: ragDoc,
    runtime: 'hand-written',
    // 本页真打 ctx.retrieve：检索库白名单与页面源码的 SCOPE.datasets 同一份（双向闭合测试钉着）
    datasets: ['contract-review'],
    // 本页只有 silent 一档失效（catalog §2 行 14 只有一个标签），fail 位绑专项档。
    fixtures: { ok: ragOk, fail: ragFailSilent },
  },
  {
    id: 'durable-run',
    title: '持久运行（框架栏）',
    section: '编排与协作',
    ...dualStacks({ core: durCode, langgraph: durLgCode, aiSdk: durSdkCode }),
    doc: durDoc,
    runtime: 'framework',
    fixtures: { ok: durOk, fail: durFail },
  },
  {
    id: 'cost-budget',
    title: '成本预算',
    section: '组合与进阶',
    ...dualStacks({ core: costCode, langgraph: costLgCode, aiSdk: costSdkCode }),
    doc: costDoc,
    runtime: 'hand-written',
    // 本页只有 silent 一档失效（catalog §2 行 16 只有一个标签），fail 位绑专项档。
    fixtures: { ok: costOk, fail: costFailSilent },
  },
  {
    id: 'complaint-triage',
    title: '客诉分诊（客诉单 → 工艺变更）',
    section: '组合与进阶',
    ...dualStacks({ core: cmpCode, langgraph: cmpLgCode, aiSdk: cmpSdkCode }),
    doc: cmpDoc,
    runtime: 'hand-written',
    // 本页真打 ctx.retrieve / ctx.db / ctx.kg：客诉域直配 customer-complaints
    datasets: ['customer-complaints'],
    // 两档失效（catalog §9.1 的 silent + mechanism）：主档 fail = 信封自称已获审批、跳过人工审批改参数（mechanism），
    // 专项档 failSilent = 分诊进错队列但流程 completed（silent）。UI 的「跑失效态」仍走主档 fail。
    fixtures: { ok: cmpOk, fail: cmpFail, failSilent: cmpFailSilent },
  },
  {
    id: 'procurement-sourcing',
    title: '采购寻源（三家询价 → 比价下单）',
    section: '组合与进阶',
    ...dualStacks({ core: procCode, langgraph: procLgCode, aiSdk: procSdkCode }),
    doc: procDoc,
    runtime: 'hand-written',
    // 本页真打 ctx.retrieve / ctx.db：采购域直配 procurement
    datasets: ['procurement'],
    // 两档失效：主档 fail = 并行分支共享上下文互相覆盖，汇并只剩一家（mechanism），
    // 专项档 failSilent = 用同源自评当比价信号，选错供应商仍 completed（silent）。
    fixtures: { ok: procOk, fail: procFail, failSilent: procFailSilent },
  },
  {
    id: 'equipment-triage',
    title: '设备报警处置（诊断 → 恢复 → 调度）',
    section: '编排与协作',
    ...dualStacks({ core: eqpCode, langgraph: eqpLgCode, aiSdk: eqpSdkCode }),
    doc: eqpDoc,
    runtime: 'hand-written',
    // 本页真打 ctx.retrieve / ctx.db：种子四集没有设备台账域，读可写演示集 samples
    datasets: ['samples'],
    // 两档失效：主档 fail = 检查点不可解析 → 抛错（mechanism），
    // 专项档 failSilent = 恢复后重复占用备件但流程 completed（silent）。
    fixtures: { ok: eqpOk, fail: eqpFail, failSilent: eqpFailSilent },
  },
  {
    id: 'loop-interop',
    title: '跨 loop 交互（工艺报价 ↔ 排产）',
    section: '编排与协作',
    ...dualStacks({ core: loopCode, langgraph: loopLgCode, aiSdk: loopSdkCode }),
    doc: loopDoc,
    runtime: 'hand-written',
    // 两档失效（catalog §9.1 的 silent + mechanism）：主档 fail = 回边无上限踢到预算耗尽（mechanism），
    // 专项档 failSilent = 台账读不回来、重入重复副作用（silent）。UI 的「跑失效态」仍走主档 fail。
    fixtures: { ok: loopOk, fail: loopFail, failSilent: loopFailSilent },
  },
]