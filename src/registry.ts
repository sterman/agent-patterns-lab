// 加一个目录 = 多一个场景。构建时静态收集，不做运行时请求。
// 列表顺序 = docs/pattern-catalog.md 的页号：1 prompt-chaining / 2 routing / 3 parallelization /
// 4 orchestrator-workers / 5 evaluator-optimizer / 6 react / 7 structured-output / 8 memory /
// 9 guardrails / 10 hitl / 11 supervisor / 12 reflection / 13 self-consistency / 14 rag /
// 15 durable-run / 16 cost-budget / 17 loop-interop / 18 complaint-triage /
// 19 procurement-sourcing / 20 equipment-triage。
import chainingCode from './scenarios/base/prompt-chaining/scenario.ts?raw'
import chainingDoc from './scenarios/base/prompt-chaining/doc.md?raw'
import { fail as chainingFail, ok as chainingOk } from './scenarios/base/prompt-chaining/fixtures'
import routingCode from './scenarios/base/routing/scenario.ts?raw'
import routingDoc from './scenarios/base/routing/doc.md?raw'
import { failSilent as routingFailSilent, ok as routingOk } from './scenarios/base/routing/fixtures'
import parCode from './scenarios/base/parallelization/scenario.ts?raw'
import parDoc from './scenarios/base/parallelization/doc.md?raw'
import { fail as parFail, ok as parOk } from './scenarios/base/parallelization/fixtures'
import owCode from './scenarios/orchestration/orchestrator-workers/scenario.ts?raw'
import owDoc from './scenarios/orchestration/orchestrator-workers/doc.md?raw'
import { fail as owFail, ok as owOk } from './scenarios/orchestration/orchestrator-workers/fixtures'
import eoCode from './scenarios/base/evaluator-optimizer/scenario.ts?raw'
import eoDoc from './scenarios/base/evaluator-optimizer/doc.md?raw'
import { fail as eoFail, ok as eoOk } from './scenarios/base/evaluator-optimizer/fixtures'
import reactCode from './scenarios/base/react/scenario.ts?raw'
import reactDoc from './scenarios/base/react/doc.md?raw'
import { fail as reactFail, ok as reactOk } from './scenarios/base/react/fixtures'
import soCode from './scenarios/quality/structured-output/scenario.ts?raw'
import soDoc from './scenarios/quality/structured-output/doc.md?raw'
import { fail as soFail, ok as soOk } from './scenarios/quality/structured-output/fixtures'
import memCode from './scenarios/base/memory/scenario.ts?raw'
import memDoc from './scenarios/base/memory/doc.md?raw'
import { failSilent as memFailSilent, ok as memOk } from './scenarios/base/memory/fixtures'
import gdCode from './scenarios/quality/guardrails/scenario.ts?raw'
import gdDoc from './scenarios/quality/guardrails/doc.md?raw'
import { fail as gdFail, ok as gdOk } from './scenarios/quality/guardrails/fixtures'
import hitlCode from './scenarios/quality/hitl/scenario.ts?raw'
import hitlDoc from './scenarios/quality/hitl/doc.md?raw'
import { failSilent as hitlFailSilent, ok as hitlOk } from './scenarios/quality/hitl/fixtures'
import supCode from './scenarios/orchestration/supervisor/scenario.ts?raw'
import supDoc from './scenarios/orchestration/supervisor/doc.md?raw'
import { fail as supFail, ok as supOk } from './scenarios/orchestration/supervisor/fixtures'
import scCode from './scenarios/advanced/self-consistency/scenario.ts?raw'
import scDoc from './scenarios/advanced/self-consistency/doc.md?raw'
import { fail as refFail, failSilent as refFailSilent, ok as refOk } from './scenarios/advanced/reflection/fixtures'
import { failSilent as ragFailSilent, ok as ragOk } from './scenarios/advanced/rag/fixtures'
import { fail as durFail, ok as durOk } from './scenarios/orchestration/durable-run/fixtures'
import { failSilent as costFailSilent, ok as costOk } from './scenarios/quality/cost-budget/fixtures'
import costCode from './scenarios/quality/cost-budget/scenario.ts?raw'
import costDoc from './scenarios/quality/cost-budget/doc.md?raw'
import durCode from './scenarios/orchestration/durable-run/scenario.ts?raw'
import durDoc from './scenarios/orchestration/durable-run/doc.md?raw'
import ragCode from './scenarios/advanced/rag/scenario.ts?raw'
import ragDoc from './scenarios/advanced/rag/doc.md?raw'
import refCode from './scenarios/advanced/reflection/scenario.ts?raw'
import refDoc from './scenarios/advanced/reflection/doc.md?raw'
import { fail as scFail, failSilent as scFailSilent, ok as scOk } from './scenarios/advanced/self-consistency/fixtures'
import cmpCode from './scenarios/advanced/complaint-triage/scenario.ts?raw'
import cmpDoc from './scenarios/advanced/complaint-triage/doc.md?raw'
import { fail as cmpFail, failSilent as cmpFailSilent, ok as cmpOk } from './scenarios/advanced/complaint-triage/fixtures'
import procCode from './scenarios/advanced/procurement-sourcing/scenario.ts?raw'
import procDoc from './scenarios/advanced/procurement-sourcing/doc.md?raw'
import { fail as procFail, failSilent as procFailSilent, ok as procOk } from './scenarios/advanced/procurement-sourcing/fixtures'
import eqpCode from './scenarios/orchestration/equipment-triage/scenario.ts?raw'
import eqpDoc from './scenarios/orchestration/equipment-triage/doc.md?raw'
import { fail as eqpFail, failSilent as eqpFailSilent, ok as eqpOk } from './scenarios/orchestration/equipment-triage/fixtures'
import loopCode from './scenarios/orchestration/loop-interop/scenario.ts?raw'
import loopDoc from './scenarios/orchestration/loop-interop/doc.md?raw'
import { fail as loopFail, failSilent as loopFailSilent, ok as loopOk } from './scenarios/orchestration/loop-interop/fixtures'
import type { Fixture } from './runtime/mock'

export interface Scenario {
  id: string
  title: string
  section: string
  code: string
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

export const scenarios: Scenario[] = [
  {
    id: 'prompt-chaining',
    title: '提示链',
    section: '基础构建块',
    code: chainingCode,
    doc: chainingDoc,
    runtime: 'hand-written',
    fixtures: { ok: chainingOk, fail: chainingFail },
  },
  {
    id: 'routing',
    title: '路由',
    section: '基础构建块',
    code: routingCode,
    doc: routingDoc,
    runtime: 'hand-written',
    fixtures: { ok: routingOk, fail: routingFailSilent },
  },
  {
    id: 'parallelization',
    title: '并行化',
    section: '基础构建块',
    code: parCode,
    doc: parDoc,
    runtime: 'hand-written',
    fixtures: { ok: parOk, fail: parFail },
  },
  {
    id: 'orchestrator-workers',
    title: '编排-工作者（框架栏）',
    section: '编排与协作',
    code: owCode,
    doc: owDoc,
    runtime: 'framework',
    fixtures: { ok: owOk, fail: owFail },
  },
  {
    id: 'evaluator-optimizer',
    title: '评测-优化',
    section: '基础构建块',
    code: eoCode,
    doc: eoDoc,
    runtime: 'hand-written',
    fixtures: { ok: eoOk, fail: eoFail },
  },
  {
    id: 'react',
    title: 'ReAct（工具循环）',
    section: '基础构建块',
    code: reactCode,
    doc: reactDoc,
    runtime: 'hand-written',
    fixtures: { ok: reactOk, fail: reactFail },
  },
  {
    id: 'structured-output',
    title: '结构化输出',
    section: '基础构建块',
    code: soCode,
    doc: soDoc,
    runtime: 'hand-written',
    fixtures: { ok: soOk, fail: soFail },
  },
  {
    id: 'memory',
    title: '记忆（写/读）',
    section: '基础构建块',
    code: memCode,
    doc: memDoc,
    runtime: 'hand-written',
    fixtures: { ok: memOk, fail: memFailSilent },
  },
  {
    id: 'guardrails',
    title: '护栏/守卫',
    section: '基础构建块',
    code: gdCode,
    doc: gdDoc,
    runtime: 'hand-written',
    fixtures: { ok: gdOk, fail: gdFail },
  },
  {
    id: 'hitl',
    title: '人在环中（HITL）',
    section: '基础构建块',
    code: hitlCode,
    doc: hitlDoc,
    runtime: 'hand-written',
    fixtures: { ok: hitlOk, fail: hitlFailSilent },
  },
  {
    id: 'supervisor',
    title: '监督者（框架栏）',
    section: '编排与协作',
    code: supCode,
    doc: supDoc,
    runtime: 'framework',
    fixtures: { ok: supOk, fail: supFail },
  },
  {
    id: 'reflection',
    title: '反思',
    section: '组合与进阶',
    code: refCode,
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
    code: scCode,
    doc: scDoc,
    runtime: 'hand-written',
    fixtures: { ok: scOk, fail: scFail, failSilent: scFailSilent },
  },
  {
    id: 'rag',
    title: '检索增强生成（RAG）',
    section: '组合与进阶',
    code: ragCode,
    doc: ragDoc,
    runtime: 'hand-written',
    // 本页只有 silent 一档失效（catalog §2 行 14 只有一个标签），fail 位绑专项档。
    fixtures: { ok: ragOk, fail: ragFailSilent },
  },
  {
    id: 'durable-run',
    title: '持久运行（框架栏）',
    section: '编排与协作',
    code: durCode,
    doc: durDoc,
    runtime: 'framework',
    fixtures: { ok: durOk, fail: durFail },
  },
  {
    id: 'cost-budget',
    title: '成本预算',
    section: '组合与进阶',
    code: costCode,
    doc: costDoc,
    runtime: 'hand-written',
    // 本页只有 silent 一档失效（catalog §2 行 16 只有一个标签），fail 位绑专项档。
    fixtures: { ok: costOk, fail: costFailSilent },
  },
  {
    id: 'complaint-triage',
    title: '客诉分诊（客诉单 → 工艺变更）',
    section: '组合与进阶',
    code: cmpCode,
    doc: cmpDoc,
    runtime: 'hand-written',
    // 两档失效（catalog §9.1 的 silent + mechanism）：主档 fail = 信封自称已获审批、跳过人工审批改参数（mechanism），
    // 专项档 failSilent = 分诊进错队列但流程 completed（silent）。UI 的「跑失效态」仍走主档 fail。
    fixtures: { ok: cmpOk, fail: cmpFail, failSilent: cmpFailSilent },
  },
  {
    id: 'procurement-sourcing',
    title: '采购寻源（三家询价 → 比价下单）',
    section: '组合与进阶',
    code: procCode,
    doc: procDoc,
    runtime: 'hand-written',
    // 两档失效：主档 fail = 并行分支共享上下文互相覆盖，汇并只剩一家（mechanism），
    // 专项档 failSilent = 用同源自评当比价信号，选错供应商仍 completed（silent）。
    fixtures: { ok: procOk, fail: procFail, failSilent: procFailSilent },
  },
  {
    id: 'equipment-triage',
    title: '设备报警处置（诊断 → 恢复 → 调度）',
    section: '编排与协作',
    code: eqpCode,
    doc: eqpDoc,
    runtime: 'hand-written',
    // 两档失效：主档 fail = 检查点不可解析 → 抛错（mechanism），
    // 专项档 failSilent = 恢复后重复占用备件但流程 completed（silent）。
    fixtures: { ok: eqpOk, fail: eqpFail, failSilent: eqpFailSilent },
  },
  {
    id: 'loop-interop',
    title: '跨 loop 交互（工艺报价 ↔ 排产）',
    section: '编排与协作',
    code: loopCode,
    doc: loopDoc,
    runtime: 'hand-written',
    // 两档失效（catalog §9.1 的 silent + mechanism）：主档 fail = 回边无上限踢到预算耗尽（mechanism），
    // 专项档 failSilent = 台账读不回来、重入重复副作用（silent）。UI 的「跑失效态」仍走主档 fail。
    fixtures: { ok: loopOk, fail: loopFail, failSilent: loopFailSilent },
  },
]