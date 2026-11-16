// K7（双栈改造 7/9）：10 页 × 2 栈的**结构快照**。
//
// 快照只钉不变量，不钉正文（用户 2026-11-16 裁定 Q6 = ②：门禁打真模型，内容类断言全部移除）：
//   · `terminatedBy`（每页每栈都必须是 completed）
//   · role 序列（seq|role|eventIndex|parentSeq —— 双视角面板的地基）
//   · eventIndex 链是否与 events 下标一一对应（互链断了这里红）
//   · parentSeq 拓扑（谁挂在谁下面）
//   · tool 名（本页声明过的工具，按调用顺序）
//   · 事件类型集合 + 条数（成本/步数区间的粗粒度代理）
//   · handoff 拓扑（框架栈的节点流转必须经适配层，而不是被绕过）
//   · 每条 message 的 content 非空（不写字，只判空）
// 正文（content 原文、note 文案）一律不进快照 —— 换模型/换措辞不该让它红。
//
// 第二条不变量：**同页两栈的 llm 调用次数与消息角色序列必须一致**。
// 两栈共用页面根的业务核心，差别只在控制流与模型调用路径；这一条把「某栈悄悄少调一次模型 / 少走一步」
// 变成红，而不是靠人去对照两份源码。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { scenarios, type StackId } from '../src/registry'
import { runScenario } from './helpers'

const PAGES = [
  'prompt-chaining',
  'routing',
  'parallelization',
  'evaluator-optimizer',
  'react',
  'memory',
  'structured-output',
  'guardrails',
  'hitl',
  'cost-budget',
]
const STACKS: StackId[] = ['langgraph', 'ai-sdk']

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
    stepNames: events.filter((e) => e.type === 'step').map((e) => String(e.name)),
  }
}

describe('K7 · 双栈结构快照（10 页 × 2 栈）', () => {
  for (const id of PAGES) {
    for (const stack of STACKS) {
      it(`${id} / ${stack}`, async () => {
        const s = page(id)
        const trace = await runScenario(s, 'ok', { stack })

        // 先钉硬不变量，再比快照：失败信息直接指出破的是哪一条
        expect(trace.terminatedBy, `${id}/${stack}: ok 档必须以 completed 收尾`).toBe('completed')
        expect(trace.events.some((e) => e.type === 'note' && String(e.text).includes('steps-over-max')), `${id}/${stack}: 不许撞步数上限`).toBe(false)
        // 框架栈：节点流转必须发 handoff（不经适配层的「图」= 绕过 step/handoff，这里红）
        if (stack === 'langgraph') {
          expect(trace.events.filter((e) => e.type === 'handoff').length, `${id}/langgraph: 一次 handoff 都没有（节点流转绕过了适配层？）`).toBeGreaterThan(0)
        } else {
          expect(trace.events.filter((e) => e.type === 'handoff').length, `${id}/ai-sdk: 不是框架栈，不该有 handoff`).toBe(0)
        }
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

describe('K7 · 同页两栈的业务骨架一致（控制流可以不同，模型调用与消息角色不许不同）', () => {
  for (const id of PAGES) {
    it(`${id}: llm 调用次数 / 消息角色序列 / 工具调用次数两栈一致`, async () => {
      const s = page(id)
      const a = await runScenario(s, 'ok', { stack: 'ai-sdk' })
      const b = await runScenario(s, 'ok', { stack: 'langgraph' })
      const shape = (t: Awaited<ReturnType<typeof runScenario>>) => ({
        llmCalls: t.events.filter((e) => e.type === 'llm.call').length,
        roles: (t.messages ?? []).map((m) => m.role),
        tools: t.events.filter((e) => e.type === 'tool.call').map((e) => String(e.tool)),
      })
      expect(shape(b), `${id}: 两栈的业务骨架分家了（少调一次模型 / 少走一步工具）`).toEqual(shape(a))
    })
  }
})

describe('K7 · 首屏不背框架包（ai / langgraph 的实现字节只在 worker chunk 里）', () => {
  const DIST = join(import.meta.dirname, '..', 'dist')
  const manifest = JSON.parse(readFileSync(join(DIST, '.vite/manifest.json'), 'utf8')) as Record<
    string,
    { file: string; isEntry?: boolean; assets?: string[] }
  >
  const entry = Object.values(manifest).find((c) => c.isEntry)
  // 两个字节标记：都只出现在**包的实现**里，不会出现在页面源码文本里
  // （`generateText(` 这类标识符会随 ?raw 源码进首屏，不能拿它当判据）
  const AI_MARKER = 'AI_SDK_LOG_WARNINGS'
  const LG_MARKER = 'PregelNode'

  it('首屏（index.html + 入口 JS/CSS）里读不到 ai / langgraph 的实现字节', () => {
    expect(entry, '构建产物里找不到 isEntry chunk').toBeTruthy()
    const files = [join(DIST, 'index.html'), join(DIST, (entry as { file: string }).file)]
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
      expect(text.includes(AI_MARKER), `${f} 里出现 ai 包字节（${AI_MARKER}）—— 模型 SDK 被打进了首屏`).toBe(false)
      expect(text.includes(LG_MARKER), `${f} 里出现 langgraph 包字节（${LG_MARKER}）—— 框架 runtime 被打进了首屏`).toBe(false)
    }
  })
})

describe('K7 · 栈源码的静态判据（调用路径与适配层，不靠人眼审两份源码）', () => {
  // AI SDK 栈：必须显式 `maxRetries: 0`（默认 2 次重试会静默违反门 6 的 no_retry），
  // 且模型通道只能是注入的 ctx（源码里不许出现自建 client / 读 key 的痕迹）。
  it('ai-sdk 栈：显式 maxRetries: 0 + 只走注入的 ctx.llm', () => {
    for (const id of PAGES) {
      const s = page(id)
      const src = s.stacks['ai-sdk'].files[s.stacks['ai-sdk'].entry]
      expect(src, `${id}/ai-sdk: 没有显式的 maxRetries: 0（默认会重试 2 次）`).toMatch(/maxRetries:\s*0/)
      expect(src, `${id}/ai-sdk: 没有从 'ai' import（那这栏就不是 AI SDK 栈）`).toMatch(/from 'ai'/)
      for (const forbidden of ['apiKey', 'createOpenAI', 'new OpenAI', 'process.env', 'fetch(']) {
        expect(src.includes(forbidden), `${id}/ai-sdk: 源码里出现 ${forbidden} —— 自建 client 或读 key`).toBe(false)
      }
    }
  })

  // LangGraph 栈：图 + 适配层。节点流转必须经 `ctx.node()`（它负责发 step/handoff），
  // 绕过它自己 emit step 的「图」不算框架栈。
  it('langgraph 栈：StateGraph + 节点一律经 ctx.node() 包装', () => {
    for (const id of PAGES) {
      const s = page(id)
      const src = s.stacks.langgraph.files[s.stacks.langgraph.entry]
      expect(src, `${id}/langgraph: 没有 StateGraph`).toMatch(/StateGraph/)
      expect(src, `${id}/langgraph: 没有用适配层 ctx.node()`).toMatch(/ctx\.node/)
      expect(src.includes('@langchain/langgraph'), `${id}/langgraph: 没 import langgraph`).toBe(true)
    }
  })
})
