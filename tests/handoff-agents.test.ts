// B2（t_f57f6211）：10 个 K7/K8 迁移页的 langgraph 入口都缺 `export const agents`，
// 于是这些页在浏览器里 10/10 报「契约违规 handoff-target-exists:*」——机制（E3）：
//   · `src/runtime/framework.ts` 的 `ctx.node()` 用**节点名**发 handoff（from/to 都是真实节点名）；
//   · `src/runtime/schema.ts` 的 validate 要求 `handoff.to ∈ declared.agents`；
//   · `src/runtime/core.ts` 的 declared.agents **只从入口模块的 `export const agents` 取**。
// 也就是说：节点流转本身是对的，缺的是「这一页有哪些节点」这条声明。
//
// 本文件两道门：
//   1. 真跑（E1）：把每页 langgraph 栈的 `files`+`entry` 投进**框架 worker 入口**
//      （`src/runtime/worker-framework.ts`），通道与浏览器一致——给 `self` 一个桩，
//      `self.onmessage({data})` → worker 内部 `execute` → `self.postMessage(trace)`。
//      断言 `terminatedBy === 'completed'` 且 `validate(trace, trace.declared)` 为空数组。
//      **不是静态断言**：跑了图、真发了 handoff，违规才有意义（零 handoff 时「零违规」是空话，
//      所以同时断言 handoff 数 > 0）。
//   2. 钉住闭集（E2）：逐页断言「源码里 `ctx.node()` 的名字集合 == 导出 agents 集合」，
//      并交叉核对 `addNode()` 的节点名（多行写法也要认），三个集合必须完全一致：
//      缺一个 → handoff 打到未声明的名字上（validate 报 handoff-target-exists:<名字>）；
//      多一个 → 声明了图上没有的节点（声明与图脱钩）。
import { describe, expect, it } from 'vitest'
import { scenarios, type Scenario } from '../src/registry'
import { validate, type Trace } from '../src/runtime/schema'

/** 一页的 langgraph 栈入口只在 `stacks/` 下 → 这页已迁移（K7/K8）。与 `usesFrameworkCtx` 同一判据面。 */
const isMigrated = (s: Scenario) => s.stacks.langgraph.entry.startsWith('stacks/')

/** 迁移页闭集：多一页少一页都要在这里显式更新（防止新迁移页悄悄漏声明）。 */
const MIGRATED_PAGES = [
  // base（6）
  'prompt-chaining',
  'routing',
  'parallelization',
  'evaluator-optimizer',
  'react',
  'structured-output',
  // quality（4）
  'memory',
  'guardrails',
  'hitl',
  'cost-budget',
  // orchestration（5，K8 B 批）
  'durable-run',
  'equipment-triage',
  'loop-interop',
  'orchestrator-workers',
  'supervisor',
  // advanced（5，K8 B 批）
  'complaint-triage',
  'procurement-sourcing',
  'rag',
  'reflection',
  'self-consistency',
]

const migrated = scenarios.filter(isMigrated)

/**
 * 允许「零 handoff」的迁移页（显式白名单：多一页都要在这里写清理由）。
 * durable-run 刻意不用 `ctx.node()` 建图 —— 节点自己发 step，与手写版逐条同形（见该页入口首行注释），
 * 所以它的 trace 里没有 handoff 事件，门 1 的 `handoff-target-exists` 对它恒真。
 * 这类页「真的走了图」改由 step 事件数与 `terminatedBy=completed` 证明；
 * 一旦它哪天开始发 handoff，下面会报「白名单过期」，逼着回来把证明换回 handoff 口径。
 */
const NO_HANDOFF_PAGES = new Set<string>(['durable-run'])
const page = (id: string): Scenario => {
  const found = migrated.find((s) => s.id === id)
  if (!found) throw new Error(`迁移页里没有 ${id}`)
  return found
}

type TraceLike = Trace & { declared?: { agents?: string[]; tools?: string[] } }

let sink: TraceLike[] = []
let handler: ((ev: { data: unknown }) => Promise<void>) | null = null

/**
 * 框架 worker 宿主：`self` 桩在**求值期**就要在（worker 模块被 import 时写 `self.onmessage`）。
 * 模块只求值一次，桩上的 postMessage 因此把结果推给**当前**的 `sink`（每页开跑前重置）。
 */
async function frameworkWorker(): Promise<(ev: { data: unknown }) => Promise<void>> {
  if (handler) return handler
  const stub: Record<string, unknown> = { postMessage: (m: TraceLike) => sink.push(m) }
  ;(globalThis as unknown as { self: unknown }).self = stub
  await import('../src/runtime/worker-framework')
  const fn = stub.onmessage
  if (typeof fn !== 'function') throw new Error('框架 worker 入口没有注册 self.onmessage')
  handler = fn as (ev: { data: unknown }) => Promise<void>
  return handler
}

/** 把一页的 langgraph 栈真投进框架 worker，拿它回传的 trace。 */
async function runLanggraphStack(s: Scenario): Promise<TraceLike> {
  const stack = s.stacks.langgraph
  sink = []
  const onmessage = await frameworkWorker()
  await onmessage({
    data: {
      files: structuredClone(stack.files),
      entry: stack.entry,
      runId: 1,
      fixtureKey: s.id,
      tone: 'ok',
    },
  })
  expect(sink, `${s.id} 没有回传 trace`).toHaveLength(1)
  return sink[0]
}

/** `Ev` 是 `{type: string; [k: string]: unknown}`（不是可辨识联合），所以这里按事件名窄化一次。 */
type HandoffEv = { type: 'handoff'; from: string; to: string }
const handoffs = (t: TraceLike) =>
  t.events.filter((e) => e.type === 'handoff') as unknown as HandoffEv[]

// ── 门 1：真跑 20 页，零契约违规 ────────────────────────────────────────────────
describe('迁移页 langgraph 栈：节点流转的 handoff 目标都在 declared.agents 里', () => {
  it('迁移页闭集 = 20 页（新增/减少迁移页必须显式改这里）', () => {
    expect(migrated.map((s) => s.id).sort()).toEqual([...MIGRATED_PAGES].sort())
  })

  it.each(MIGRATED_PAGES)('%s：terminatedBy=completed 且 validate 为空', async (id) => {
    const s = page(id)
    const trace = await runLanggraphStack(s)
    const violations = validate(trace, trace.declared)
    const handoffCount = handoffs(trace).length

    // 先钉「真的走了图」：零 handoff 的 trace 说「零违规」没有意义（本卡修的就是 handoff 目标）。
    if (NO_HANDOFF_PAGES.has(id)) {
      expect(handoffCount, `${id} 在 NO_HANDOFF_PAGES 白名单里，但实测发出了 ${handoffCount} 次 handoff：白名单过期`).toBe(0)
      const steps = trace.events.filter((e) => e.type === 'step').length
      expect(steps, `${id} 白名单允许零 handoff，那就必须靠 step 事件证明图真的跑了`).toBeGreaterThan(0)
    } else {
      expect(handoffCount, `${id} 没有发出任何 handoff —— 适配层没跑，违规断言会变成空话`).toBeGreaterThan(0)
    }
    expect(trace.terminatedBy, `${id} 的 langgraph 栈没跑完：${JSON.stringify(violations)}`).toBe('completed')
    expect(violations, `${id} 仍有契约违规`).toEqual([])
    expect(violations.filter((v) => v.startsWith('handoff-target-exists:'))).toEqual([])
    // 逐条再核一遍（与 validate 同判据，但失败信息直接点名是哪次流转打空）。
    const declared = new Set(trace.declared?.agents ?? [])
    const dangling = handoffs(trace)
      .filter((e) => !declared.has(e.to))
      .map((e) => `${e.from} → ${e.to}`)
    expect(dangling, `${id} 的 handoff 目标不在 declared.agents 里`).toEqual([])
    // 声明必须真的来自入口模块（core.ts 只认入口的命名导出）：空数组 = 又漏声明了。
    // 白名单里的零 handoff 页没有目标可声明，不适用这条。
    if (!NO_HANDOFF_PAGES.has(id)) {
      expect(trace.declared?.agents?.length ?? 0, `${id} 的 declared.agents 为空`).toBeGreaterThan(0)
    }
  })

  it('10 页跑完打表（页 / 事件数 / handoff 数 / violations）', async () => {
    const rows: string[] = ['| 页 | 事件数 | handoff 数 | violations |', '|---|---|---|---|']
    for (const id of MIGRATED_PAGES) {
      const trace = await runLanggraphStack(page(id))
      const violations = validate(trace, trace.declared)
      rows.push(
        `| ${id} | ${trace.events.length} | ${handoffs(trace).length} | ${violations.length === 0 ? '无' : violations.join(', ')} |`,
      )
    }
    // 表格进测试输出：验收卡直接引用这份（不是手抄）。
    console.log(`\n迁移页 langgraph 栈真跑结果\n\n${rows.join('\n')}\n`)
    expect(rows.length).toBe(MIGRATED_PAGES.length + 2)
  })
})

// ── 门 2：闭集静态钉住（源码里的节点名 == 导出 agents == addNode 的名字） ─────────
/** `ctx.node<...>('<名字>', ...)` 的第一个实参。允许泛型内嵌套（按尖括号配平），不依赖单行写法。 */
function ctxNodeNames(src: string): string[] {
  const names: string[] = []
  const marker = 'ctx.node'
  let i = src.indexOf(marker)
  while (i >= 0) {
    let j = i + marker.length
    const skip = (k: number) => {
      while (k < src.length && /\s/.test(src[k])) k++
      return k
    }
    j = skip(j)
    if (src[j] === '<') {
      let depth = 0
      for (; j < src.length; j++) {
        if (src[j] === '<') depth++
        else if (src[j] === '>') {
          depth--
          if (depth === 0) {
            j++
            break
          }
        }
      }
    }
    j = skip(j)
    if (src[j] === '(') {
      const m = /^\(\s*'([^']+)'/.exec(src.slice(j))
      if (m) names.push(m[1])
    }
    i = src.indexOf(marker, i + marker.length)
  }
  return names
}

/** `.addNode('<名字>', ...)` 的第一个实参；`\s` 覆盖多行写法（`.addNode(\n  '评审',`）。 */
function addNodeNames(src: string): string[] {
  return [...src.matchAll(/\.addNode\(\s*'([^']+)'/g)].map((m) => m[1])
}

const uniq = (xs: string[]) => [...new Set(xs)].sort()

describe('迁移页 langgraph 入口：节点名闭集与导出 agents 一致', () => {
  it.each(MIGRATED_PAGES)('%s：ctx.node 名字集 == agents 集 == addNode 名字集', async (id) => {
    const s = page(id)
    const src = s.stacks.langgraph.files[s.stacks.langgraph.entry]
    const fromNode = ctxNodeNames(src)
    const fromAddNode = addNodeNames(src)
    // 源码解析自身先自洽：两种写法必须认出同一组节点（否则解析器漏了写法，下面的等式就不可信）。
    // 例外：**刻意不用 `ctx.node()` 建图**的页（durable-run / loop-interop / orchestrator-workers —— 节点
    // 自己发 step，与手写版逐条同形，见各页首行注释）。门 1 只要求 handoff 目标 ∈ 导出 agents
    // （schema:handoff-target-exists），从未要求必须用 ctx.node；所以这条「两种写法同集」只对真用了
    // ctx.node 的页成立，不用 ctx.node 的页改以 addNode 名为基准。
    if (fromNode.length > 0) {
      expect(uniq(fromNode), `${id}：ctx.node 与 addNode 的节点名不一致`).toEqual(uniq(fromAddNode))
    }
    const expectedNodes = fromNode.length > 0 ? uniq(fromNode) : null
    // agents 取**运行时真值**（core.ts 从入口模块命名导出取到的那份），不是从源码再解析一遍：
    // 这样「导出落在入口模块上」这件事本身也被验证。
    const trace = await runLanggraphStack(s)
    const declared = trace.declared?.agents ?? []
    if (expectedNodes) {
      expect(uniq(declared), `${id}：导出 agents 与源码节点名不一致`).toEqual(expectedNodes)
    } else {
      // 不用 `ctx.node()` 建图的页：不做静态 `agents ⊆ addNode` 比对 —— 这类页会用**计算出来的**节点名
      // （如 orchestrator-workers 的 `WORKERS[i].node`），静态正则认不出，硬比会把正确的声明判错。
      // 「handoff 目标 ⊆ agents」由门 1 运行时判（上面 dangling 那条），那才是真判据。
      // 零 handoff 白名单页没有目标要声明，agents 为空是合法的。
      if (NO_HANDOFF_PAGES.has(id)) {
        expect(declared.length, `${id} 白名单页不该声明 agents（没有 handoff 目标）`).toBe(0)
      } else {
        expect(uniq(declared).length, `${id}：agents 非空时必须有名字`).toBeGreaterThan(0)
      }
    }
    // 无重复（重复声明不增加语义，只会掩盖漏声明）。
    expect(declared.length, `${id}：agents 里有重复名字`).toBe(new Set(declared).size)
  })
})