// K8（双栈改造 8/9）：orchestration 5 页 + advanced 5 页的**结构快照** + 数据面/scope 边界判据。
//
// 快照只钉不变量，不钉正文（用户 2026-11-16 裁定 Q6 = ②：门禁打真模型，内容类断言全部移除）：
//   · `terminatedBy`（每页每栈都必须是 completed）
//   · role 序列（seq|role|eventIndex|parentSeq）
//   · eventIndex 链是否与 events 下标一一对应（互链断了这里红）
//   · parentSeq 拓扑（谁挂在谁下面）
//   · tool 名（本页声明过的工具，按调用顺序）
//   · 事件类型集合 + 条数（成本/步数区间的粗粒度代理）
//   · handoff 拓扑（框架页的节点流转必须经适配层或按真实拓扑自报）
//   · 每条 message 的 content 非空（不写字，只判空）
//
// 另外三组判据：
//   ① 两栈业务骨架一致（llm 调用次数 / 消息角色 / 工具调用）；
//   ② `registry.datasets` 与**服务端白名单**双向闭合（抄门 6 page.unregistered 的手法：
//      两侧各自是真源，谁多谁少都红）；
//   ③ scope 边界**注入式验红**：未声明工具 → guard.block + error；跨 dataset → note + error；
//      预算超线 → note + 仍 completed。故障由页面代码路径触发（不是「等模型碰巧失败」）。
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import * as aiModule from 'ai'
import { describe, expect, it } from 'vitest'
import { scenarios, type StackId } from '../src/registry'
import { execute } from '../src/runtime/core'
import { createMockContext, STUB_DATASETS, type Fixture } from '../src/runtime/mock'
import { runScenario } from './helpers'

const PAGES = [
  'orchestrator-workers',
  'supervisor',
  'durable-run',
  'loop-interop',
  'equipment-triage',
  'rag',
  'reflection',
  'self-consistency',
  'complaint-triage',
  'procurement-sourcing',
]
const STACKS: StackId[] = ['langgraph', 'ai-sdk']
/** 真并行扇出的页：两栈的**事件顺序**可以不同（superstep vs 逐个 await），只比骨架计数。 */
const FANOUT = new Set(['orchestrator-workers'])

const page = (id: string) => {
  const found = scenarios.find((s) => s.id === id)
  if (!found) throw new Error(`registry 里没有页 ${id}`)
  return found
}

/** 结构与拓扑摘要：**不含任何 content 正文**。 */
const structure = (trace: Awaited<ReturnType<typeof runScenario>>) => {
  const events = trace.events
  const messages = trace.messages ?? []
  return {
    terminatedBy: trace.terminatedBy,
    eventCount: events.length,
    eventTypes: [...new Set(events.map((e) => e.type))].sort(),
    roles: messages.map((m) => `${m.seq}|${m.role}|${m.eventIndex}|${m.parentSeq ?? '-'}|${m.name ?? '-'}`),
    // eventIndex 链：第 i 条 message 的 eventIndex 必须指回一条 message 事件
    eventIndexOk: messages.every((m) => events[m.eventIndex]?.type === 'message'),
    // parentSeq 拓扑：父指针必须落在更早的 seq 上（或为空）
    parentSeqOk: messages.every((m) => m.parentSeq == null || (m.parentSeq < m.seq && messages.some((x) => x.seq === m.parentSeq))),
    contentNonEmpty: messages.every((m) => m.content.length > 0),
    tools: events.filter((e) => e.type === 'tool.call').map((e) => String(e.tool)),
    handoffs: events.filter((e) => e.type === 'handoff').map((e) => `${String(e.from)}->${String(e.to)}`),
    steps: events.filter((e) => e.type === 'step').map((e) => String(e.name)),
  }
}

describe('K8 · 双栈结构快照（orchestration 5 + advanced 5，× 2 栈）', () => {
  for (const id of PAGES) {
    for (const stack of STACKS) {
      it(`${id} / ${stack}`, async () => {
        const s = page(id)
        const trace = await runScenario(s, 'ok', { stack })

        expect(trace.terminatedBy, `${id}/${stack}: ok 档必须以 completed 收尾`).toBe('completed')
        expect(trace.events.some((e) => e.type === 'note' && String(e.text).includes('steps-over-max')), `${id}/${stack}: 不许撞步数上限`).toBe(false)
        const st = structure(trace)
        expect(st.eventIndexOk, `${id}/${stack}: message.eventIndex 指不回对应事件`).toBe(true)
        expect(st.parentSeqOk, `${id}/${stack}: parentSeq 拓扑断了`).toBe(true)
        expect(st.contentNonEmpty, `${id}/${stack}: 有空 content 的消息`).toBe(true)
        expect(st.eventCount, `${id}/${stack}: 事件条数落在区间外（<2 或 >200）`).toBeGreaterThan(2)
        expect(st.eventCount, `${id}/${stack}: 事件条数落在区间外（<2 或 >200）`).toBeLessThan(200)
        expect(st).toMatchSnapshot()
      })
    }
  }
})

describe('K8 · 同页两栈的业务骨架一致（控制流可以不同，模型调用与消息角色不许不同）', () => {
  for (const id of PAGES) {
    it(`${id}: llm 调用次数 / 消息角色 / 工具调用两栈一致`, async () => {
      const s = page(id)
      const shape = (t: Awaited<ReturnType<typeof runScenario>>) => ({
        llmCalls: t.events.filter((e) => e.type === 'llm.call').length,
        // 扇出页（superstep vs 逐个 await）事件顺序可以不同，但角色**计数**必须相同：
        // 三个 worker = 三段 user/assistant，谁也不许多跑一次模型。
        roleCounts: (t.messages ?? []).reduce<Record<string, number>>((acc, m) => ({ ...acc, [m.role]: (acc[m.role] ?? 0) + 1 }), {}),
        tools: t.events.filter((e) => e.type === 'tool.call').map((e) => String(e.tool)),
      })
      const a = shape(await runScenario(s, 'ok', { stack: 'ai-sdk' }))
      const b = shape(await runScenario(s, 'ok', { stack: 'langgraph' }))
      expect(b, `${id}: 两栈的业务骨架分家了（少调一次模型 / 少走一步工具）`).toEqual(a)

      if (!FANOUT.has(id)) {
        // 非扇出页：角色**顺序**也必须逐条一致（控制流不同但业务步骤相同）
        const roles = (t: Awaited<ReturnType<typeof runScenario>>) => (t.messages ?? []).map((m) => `${m.role}|${m.name ?? '-'}`)
        const ai = await runScenario(s, 'ok', { stack: 'ai-sdk' })
        const lg = await runScenario(s, 'ok', { stack: 'langgraph' })
        expect(roles(lg), `${id}: 两栈的消息角色顺序不一致`).toEqual(roles(ai))
      }
    })
  }
})

describe('K8 · registry.datasets 与数据面真源双向闭合', () => {
  // 服务端白名单真源：`server/lib/queries.mjs` 的 loadDatasets 读视图 v_dataset_stats，
  // 本仓可离线对照的镜像就是桩里的 STUB_DATASETS（K6 交付时两者逐项一致，桩注释写明了这条）。
  const serverDatasets = [...STUB_DATASETS]

  it('页面声明的数据集 ⊆ 服务端白名单（多一个就是 403 的定时炸弹）', () => {
    for (const s of scenarios) {
      for (const d of s.datasets ?? []) {
        expect(serverDatasets, `${s.id}: 声明了服务端没有的数据集 ${d}`).toContain(d)
      }
    }
  })

  it('页面源码真调数据面的页，都必须在 registry 里声明 datasets', () => {
    for (const s of scenarios) {
      const src = Object.values(s.stacks).flatMap((stack) => Object.values(stack.files)).join('\n')
      const usesData = /ctx\.retrieve\(|ctx\.db\.query\(|ctx\.kg\.neighbors\(/.test(src)
      if (!usesData) continue
      expect(s.datasets?.length ?? 0, `${s.id}: 源码调了数据面但 registry 没声明 datasets`).toBeGreaterThan(0)
    }
  })

  it('页面源码里 SCOPE.datasets 与 registry.datasets 逐项相等（两份白名单不许漂）', () => {
    for (const s of scenarios) {
      const src = s.stacks[s.defaultStack].files['scenario.ts'] ?? ''
      const m = src.match(/export const SCOPE = \{[\s\S]*?datasets: (\[[^\]]*\])/)
      if (!m) continue
      const declared = (JSON.parse(m[1].replace(/'/g, '"')) as string[]).sort()
      expect(declared, `${s.id}: SCOPE.datasets 与 registry.datasets 不一致`).toEqual([...(s.datasets ?? [])].sort())
    }
  })

  it('服务端白名单里的每个数据集都被至少一页用到（没有孤儿数据集）', () => {
    const used = new Set(scenarios.flatMap((s) => s.datasets ?? []))
    for (const d of serverDatasets) {
      expect(used.has(d), `服务端数据集 ${d} 没有任何页面声明 —— 白名单与页面侧没有闭合`).toBe(true)
    }
  })
})

/** 用**注入式** fixture / ctx 跑一页（不注册进 registry：这是测试面的确定性故障注入）。 */
const runInjected = (id: string, fixture: Fixture, wrap?: (ctx: Record<string, unknown>) => Record<string, unknown>) => {
  const s = page(id)
  const stack = s.stacks['ai-sdk']
  return execute({
    files: stack.files,
    entry: stack.entry,
    createContext: (emit) => {
      const ctx = createMockContext(emit, fixture) as Record<string, unknown>
      return wrap ? wrap(ctx) : ctx
    },
    modules: { ai: aiModule as unknown as Record<string, unknown> },
  })
}

describe('K8 · scope 边界注入式验红（故障由页面代码路径触发，不靠模型碰巧失败）', () => {
  it('未声明工具：诊断信封点名一个没声明的工具 → guard.block{scope:tool-not-allowed} + terminatedBy=error', async () => {
    // equipment-triage 的诊断信封里 `lookup` 由模型给 —— 注入一个不在 SCOPE.tools 里的工具名。
    const badTool = 'sql-query'
    const fixture: Fixture = {
      llm: (prompt) =>
        prompt.startsWith('你是设备诊断工程师')
          ? `{"fault_code":"BRG-WEAR","part":"bearing-6204","qty":2,"action":"replace-bearing","lookup":"${badTool}"}`
          : '{"done":[],"next":"x","ledger_key":"ALM-2601-0318"}',
    }
    const trace = await runInjected('equipment-triage', fixture)
    expect(trace.terminatedBy, '调用了没声明的工具必须以 error 收尾').toBe('error')
    expect(
      trace.events.some((e) => e.type === 'guard.block' && e.rule === `scope:tool-not-allowed:${badTool}`),
      `缺类型化证据 guard.block{rule:'scope:tool-not-allowed:${badTool}'}；事件流=${JSON.stringify(trace.events.map((e) => e.type + ':' + (e.rule ?? e.text ?? '')))}`,
    ).toBe(true)
  })

  it('跨 dataset（客户端白名单）：检索计划指向未声明的库 → note{scope:dataset-violation} + terminatedBy=error，且**一个请求都不发**', async () => {
    const badDataset = 'honcho'
    const fixture: Fixture = {
      llm: (prompt) => (prompt.startsWith('把问题改写成检索计划：') ? `{"dataset":"${badDataset}","query":"违约金"}` : '结论：无。'),
    }
    // 记录数据面被调用的次数：客户端白名单的意义就是「越界时请求根本不出去」
    // （只靠服务端 403 也终会红，但那是另一层 —— 这一条判的是**先验**这一层）。
    const calls: string[] = []
    const trace = await runInjected('rag', fixture, (ctx) => ({
      ...ctx,
      retrieve: async (input: { dataset: string; query: string; topK?: number }) => {
        calls.push(input.dataset)
        return (ctx.retrieve as (i: typeof input) => Promise<unknown>)(input)
      },
    }))
    expect(trace.terminatedBy).toBe('error')
    expect(
      trace.events.some((e) => e.type === 'note' && e.text === `scope:dataset-violation:${badDataset}`),
      `缺 note{text:'scope:dataset-violation:${badDataset}'}`,
    ).toBe(true)
    expect(calls, `越界数据集 ${badDataset} 的检索请求被发出去了（客户端白名单没拦住）`).toEqual([])
  })

  it('跨 dataset（服务端 403）：声明内但服务端拒绝 → 同一个 note + terminatedBy=error（不回落、不吞）', async () => {
    const fixture: Fixture = {
      llm: (prompt) => (prompt.startsWith('把问题改写成检索计划：') ? '{"dataset":"contract-review","query":"违约金"}' : '结论：无。'),
    }
    const trace = await runInjected('rag', fixture, (ctx) => ({
      ...ctx,
      // 注入服务端 403：与 live 档 retrieve 抛出的错误码逐字同形
      retrieve: async (input: { dataset: string }) => {
        throw new Error(`dataset-not-allowed: ${input.dataset}`)
      },
    }))
    expect(trace.terminatedBy).toBe('error')
    expect(trace.events.some((e) => e.type === 'note' && e.text === 'scope:dataset-violation:contract-review')).toBe(true)
  })

  it('token/字符预算：片段 + 回答超线 → note{scope:budget:tokens} 且流程仍 completed（预算不是失效）', async () => {
    const huge = '依'.repeat(2000)
    const fixture: Fixture = {
      llm: (prompt) => (prompt.startsWith('把问题改写成检索计划：') ? '{"dataset":"contract-review","query":"差旅报销"}' : huge),
    }
    const trace = await runInjected('rag', fixture)
    expect(trace.events.some((e) => e.type === 'note' && e.text === 'scope:budget:tokens'), '缺 note{text:scope:budget:tokens}').toBe(true)
    expect(trace.terminatedBy, '预算超线只留痕，不许终止').toBe('completed')
  })
})

describe('K8 · 数据面真连（源码判据）', () => {
  it('声明了 datasets 的页，默认栈源码里至少有一处真调用（retrieve / db.query / kg.neighbors）', () => {
    for (const s of scenarios.filter((x) => (x.datasets?.length ?? 0) > 0)) {
      const src = Object.values(s.stacks[s.defaultStack].files).join('\n')
      expect(
        /ctx\.retrieve\(|ctx\.db\.query\(|ctx\.kg\.neighbors\(/.test(src),
        `${s.id}: 声明了 datasets 却没有任何数据面调用（声明与用法脱节）`,
      ).toBe(true)
    }
  })

  it('页面源码里不出现裸 fetch / 自建路由字面量（数据面只能走注入的 ctx）', () => {
    for (const id of PAGES) {
      const s = page(id)
      for (const [stackId, stack] of Object.entries(s.stacks)) {
        for (const [rel, text] of Object.entries(stack.files)) {
          expect(/(^|[^.\w])fetch\s*\(/.test(text), `${id}/${stackId}/${rel}: 页面里出现 fetch( —— 数据面必须走 ctx`).toBe(false)
        }
      }
    }
  })
})