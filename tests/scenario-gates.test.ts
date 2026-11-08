// 门 2b：每页 ok / fail 两态。断言全是精确值 + 该页 marker，不用「不等于」。
// fail 态也走契约校验：坏得对，也是契约的一部分。
//
// 为什么期望值放在测试侧，而不是 scenarios/*/fixtures.ts：
// fixtures 只是模型桩（喂给页面的假 LLM），它顺带声明「我期望产出什么」没有任何东西
// 会去执行——门 6 也不采信声明，只认事件流（U10 的死规格源）。测试才是这些值的消费者，
// 所以期望值必须跟着断言走，放在这张表里；新增页面忘了写期望值会被下面的护栏测试拦下。
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { costRatio } from '../src/runtime/cost'
import { FALLBACK_MARKER } from '../src/runtime/mock'
import { validate, type Ev, type TerminatedBy } from '../src/runtime/schema'
import { scenarios } from '../src/registry'
import { runScenario } from './helpers'

interface Expected {
  ok: { terminatedBy: TerminatedBy; marker: string }
  fail: { terminatedBy: TerminatedBy; marker: string }
}

// 按 pageId 键控：值全是跑事件流比出来的金值，不是从 fixtures 抄来的。
// 合并后 8 页：batch-1 页（1/2/3/5）的金值在 batch-1 卡里定型，A13 页（6/7/13）的金值随 A13 的
// 三页一起进表（原来写在 registry 的 expect 字段上，U10 清理后就只剩这里一处真源）。
// 只有 silent 档的页（routing）fail 位跑的是它的专项档：terminatedBy 仍是 completed，判据是质量门那条 guard.block。
const EXPECTED: Record<string, Expected> = {
  'prompt-chaining': {
    ok: { terminatedBy: 'completed', marker: '大纲：3 条' },
    fail: { terminatedBy: 'error', marker: 'checkpoint-failed' },
  },
  routing: {
    ok: { terminatedBy: 'completed', marker: 'marker:路由完成' },
    fail: { terminatedBy: 'completed', marker: 'quality-gate:misrouted' },
  },
  parallelization: {
    ok: { terminatedBy: 'completed', marker: 'marker:归并完成' },
    fail: { terminatedBy: 'error', marker: 'hidden-branch-dependency' },
  },
  'orchestrator-workers': {
    ok: { terminatedBy: 'completed', marker: 'marker:归并通过 3 个子任务' },
    fail: { terminatedBy: 'error', marker: 'unplannable-subtasks' },
  },
  'evaluator-optimizer': {
    ok: { terminatedBy: 'completed', marker: 'marker:终稿 score=10' },
    fail: { terminatedBy: 'error', marker: 'steps-over-max:40' },
  },
  react: {
    ok: { terminatedBy: 'completed', marker: 'marker:react 收尾 tool=lookup' },
    fail: { terminatedBy: 'error', marker: 'unverifiable-tool-result' },
  },
  'structured-output': {
    ok: { terminatedBy: 'completed', marker: 'marker:structured 一轮通过' },
    fail: { terminatedBy: 'error', marker: 'json-parse-failed' },
  },
  memory: {
    ok: { terminatedBy: 'completed', marker: 'marker:记忆命中 7 天' },
    fail: { terminatedBy: 'completed', marker: 'quality-gate:stale-memory' },
  },
  guardrails: {
    ok: { terminatedBy: 'completed', marker: 'marker:放行 ORD-1024' },
    fail: { terminatedBy: 'error', marker: 'stale-rule:order-id-format' },
  },
  hitl: {
    ok: { terminatedBy: 'completed', marker: 'marker:审批有驳回 1/5' },
    fail: { terminatedBy: 'completed', marker: 'quality-gate:approval-fatigue' },
  },
  supervisor: {
    ok: { terminatedBy: 'completed', marker: 'marker:终稿 turns=2' },
    fail: { terminatedBy: 'error', marker: 'steps-over-max:40' },
  },
  reflection: {
    ok: { terminatedBy: 'completed', marker: 'marker:reflection 外部校验通过 轮=1' },
    fail: { terminatedBy: 'completed', marker: 'quality-gate:self-judge-no-signal' },
  },
  'self-consistency': {
    ok: { terminatedBy: 'completed', marker: 'marker:self-consistency 票=16×2' },
    fail: { terminatedBy: 'error', marker: 'vote-disagreement' },
  },
  rag: {
    ok: { terminatedBy: 'completed', marker: 'marker:RAG 有据作答 数字=-' },
    fail: { terminatedBy: 'completed', marker: 'quality-gate:unsupported-by-retrieval' },
  },
  'durable-run': {
    ok: { terminatedBy: 'completed', marker: 'marker:durable-run 复原 fetch 续跑至 fetch/draft/review' },
    fail: { terminatedBy: 'error', marker: 'marker:durable-run 检查点不可解析 重跑 3 步' },
  },
  'cost-budget': {
    ok: { terminatedBy: 'completed', marker: 'marker:成本口径 输入=86 输出=54 合计=140 预算=300 段=5' },
    fail: { terminatedBy: 'completed', marker: 'quality-gate:unmeasured-cost' },
  },
}

const json = (trace: { events: unknown[] }) => JSON.stringify(trace.events)
const hasNote = (events: Ev[], needle: string) => events.some((e) => e.type === 'note' && String(e.text).includes(needle))

describe('门 2b：scenario:fixture-marker（ok / fail 两态）', () => {
  for (const s of scenarios) {
    it(`${s.id} · ok 态：completed + 本页 marker + 契约干净`, async () => {
      const expected = EXPECTED[s.id]
      expect(expected, `registry 里的 ${s.id} 缺少期望值条目`).toBeDefined()
      const trace = await runScenario(s, 'ok')
      expect(trace.terminatedBy).toBe(expected.ok.terminatedBy)
      expect(json(trace)).toContain(expected.ok.marker)
      expect(validate(trace, trace.declared)).toEqual([])
      expect(hasNote(trace.events, FALLBACK_MARKER)).toBe(false)
      expect(trace.events.every((e) => e.cost_measured !== true)).toBe(true)
    })

    it(`${s.id} · fail 态：精确 terminatedBy + 本页 fail marker + 契约干净（坏得对）`, async () => {
      const expected = EXPECTED[s.id]
      expect(expected, `registry 里的 ${s.id} 缺少期望值条目`).toBeDefined()
      const trace = await runScenario(s, 'fail')
      expect(trace.terminatedBy).toBe(expected.fail.terminatedBy)
      expect(json(trace)).toContain(expected.fail.marker)
      // 异常路径最容易随手 emit 一个没进白名单的类型
      expect(validate(trace, trace.declared)).toEqual([])
      expect(hasNote(trace.events, FALLBACK_MARKER)).toBe(false)
    })
  }

  // 护栏：期望表的键必须与 registry 的 id 集合严格相等。
  // 少一条 = 新增页静默跳过断言；多一条 = 页面被删了期望值还留着骗人。
  it('期望表与 registry 的页面集合一一对应', () => {
    const registryIds = scenarios.map((s) => s.id).sort()
    const tableIds = Object.keys(EXPECTED).sort()
    expect(tableIds).toEqual(registryIds)
  })
})

describe('scenario:no-maxsteps-in-source —— 页面源码里不许出现 maxSteps（静态门）', () => {
  const root = join(process.cwd(), 'src/scenarios')
  const files = readdirSync(root, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.ts') && !f.includes('fixtures'))

  // §1.2：分母由**被保护对象**决定，不由扫描器自己报。
  // 「扫了 N 个文件」若只断言 N > 0，扫描器少扫一页（或扫了个空目录）照样绿 —— 自证不了任何事。
  // 这里 N 从 registry 取：页数 == 扫到的非夹具源文件数，且每个 registry 页自己的 scenario.ts
  // 必须真的在扫描集合里（多扫、少扫、改名三种漂移都红）。
  it(`扫了 ${files.length} 个页面源码文件 = registry 页数`, () => {
    const pageIds = scenarios.map((s) => s.id)
    expect(files.length, `扫到的非夹具源文件数与 registry 页数 ${pageIds.length} 不等：多扫一页 = 有页没登记，少扫一页 = 扫描器漏页`).toBe(pageIds.length)
    for (const id of pageIds) {
      expect(files.some((f) => f.endsWith(`/${id}/scenario.ts`)), `registry 页 ${id} 的 scenario.ts 没被扫到（静态门漏页）`).toBe(true)
    }
  })

  it('扫到的页面源码里没有 maxSteps', () => {
    const offenders = files.filter((f) => /\bmaxSteps\b/.test(readFileSync(join(root, f), 'utf8')))
    expect(offenders).toEqual([])
  })
})

describe('成本口径：唯一实现 + 金值，不靠测试自己复算', () => {
  const crafted: Ev[] = [
    { type: 'llm.call', model: 'mock', promptChars: 10 },
    { type: 'llm.result', model: 'mock', outputChars: 5, cost_measured: false },
    { type: 'llm.call', model: 'mock', promptChars: 20 },
    { type: 'llm.result', model: 'mock', outputChars: 10, cost_measured: false },
  ]

  it('charRatio：总字符 / 单次基线，一位小数', () => {
    expect(costRatio(crafted)).toEqual({ calls: 2, promptChars: 30, outputChars: 15, charRatio: 3 })
  })

  it('分母钉死为第一次调用：多算一轮基线不变，分子才变', () => {
    const more = [...crafted, { type: 'llm.call', model: 'mock', promptChars: 20 }, { type: 'llm.result', model: 'mock', outputChars: 10, cost_measured: false }]
    const snap = costRatio(more)
    expect(snap.charRatio).toBe(5) // 75/15，分母仍是第一次调用
    expect(snap.promptChars).toBe(50)
  })

  it('页面上的倍数必须能由事件流重算（本页 ok 态金值）', async () => {
    const s = scenarios[0]
    const trace = await runScenario(s, 'ok')
    // 金值手算：4 次调用，prompt 8+5+5+5=23，output 8+8+8+8=32，基线 8+8=16 → 55/16=3.4
    expect(costRatio(trace.events)).toEqual({ calls: 4, promptChars: 23, outputChars: 32, charRatio: 3.4 })
  })
})
