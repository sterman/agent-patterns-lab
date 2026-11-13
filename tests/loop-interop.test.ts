// 页 17「跨 loop 交互」的验收判据：docs/design/loop-interop.md §3.10 的 12 条逐条落成用例。
// 断言全部是「事件类型 + 精确字段」的计数/下标，不用「整条 JSON 含子串」（门 2b 同口径）。
import { describe, expect, it } from 'vitest'
import { scenarios, type Scenario } from '../src/registry'
import { PROJECTIONS, type Ev } from '../src/runtime/schema'
import type { Fixture } from '../src/runtime/mock'
import { runScenario } from './helpers'

const page = (): Scenario => {
  const s = scenarios.find((x) => x.id === 'loop-interop')
  if (!s) throw new Error('registry 里没有 loop-interop 页')
  return s
}

// 事件匹配：类型 + 精确字段（step.name / tool.call.tool / handoff.from+to / guard.block.rule / note.text）
const countWhere = (events: Ev[], type: string, fields: Record<string, unknown> = {}) =>
  events.filter((e) => e.type === type && Object.entries(fields).every(([k, v]) => e[k] === v)).length

// 判据 10 的计数口径（照 src/runtime/schema.ts 的 validate）：
//   run.end 不计；note{text:'error:…'} 不计；紧贴 error note 的 guard.block{steps-over-max} 不计；
//   投影事件（message / state.snapshot，真源 PROJECTIONS）不计。
const countedEvents = (events: Ev[]): Ev[] => {
  const isRuntimeTail = (e: Ev, i: number) => {
    if (e.type === 'run.end') return true
    if (e.type === 'note' && String(e.text).startsWith('error:')) return true
    if (e.type !== 'guard.block' || e.rule !== 'steps-over-max') return false
    const next = events[i + 1]
    return next?.type === 'note' && String(next.text).startsWith('error: steps-over-max')
  }
  return events.filter((e, i) => !isRuntimeTail(e, i) && !PROJECTIONS.includes(e.type))
}

// 三档的 prompt 前缀分派表（供「上限真的存在」合成档复用，与页面 fixture 同一分派口径）
const envelope = {
  draft:
    '{"card":{"quote_id":"Q-2311","order_id":"ORD-2311","fabric":"天丝混纺","dye_lot":"A12","machine":"M3","unit_price_cny":46,"lead_time_days":21},"ops_done":[],"attempt":1}',
  summary: '订单 ORD-2311：天丝混纺衬衫 800 件，面料在册，缸别按标准色打样，要求交期 21 天。',
}

describe('§3.10 · ok 档（判据 1–7、10）', () => {
  it('1 · count(step{read-order}) == 1：回边不回到 loop 起点，只回到 card-revise', async () => {
    const t = await runScenario(page(), 'ok')
    expect(countWhere(t.events, 'step', { name: 'read-order' })).toBe(1)
  })

  it('2 · card-draft == 1 且 card-revise == 1：工艺卡恰好两版，没有静默重出第三版', async () => {
    const t = await runScenario(page(), 'ok')
    expect(countWhere(t.events, 'step', { name: 'card-draft' })).toBe(1)
    expect(countWhere(t.events, 'step', { name: 'card-revise' })).toBe(1)
  })

  it('3 · count(step{schedule-run}) == 2：正控制，重入真的发生了（若为 1 下面几条全空转）', async () => {
    const t = await runScenario(page(), 'ok')
    expect(countWhere(t.events, 'step', { name: 'schedule-run' })).toBe(2)
  })

  it('4 · count(step{capacity-lock}) == 1：重入点之前的副作用没重做（与第 3 条成对，一 2 一 1）', async () => {
    const t = await runScenario(page(), 'ok')
    expect(countWhere(t.events, 'step', { name: 'capacity-lock' })).toBe(1)
  })

  it('5 · count(tool.call{reserve-capacity}) == 1：产能没被占双份', async () => {
    const t = await runScenario(page(), 'ok')
    expect(countWhere(t.events, 'tool.call', { tool: 'reserve-capacity' })).toBe(1)
  })

  it('6 · issue-material == 1 且 open-work-order == 1：打断点之后的动作各执行一次', async () => {
    const t = await runScenario(page(), 'ok')
    expect(countWhere(t.events, 'tool.call', { tool: 'issue-material' })).toBe(1)
    expect(countWhere(t.events, 'tool.call', { tool: 'open-work-order' })).toBe(1)
  })

  it('7 · handoff quote→schedule == 2 且 schedule→quote == 1：拓扑形状可数（回边恰好一次）', async () => {
    const t = await runScenario(page(), 'ok')
    expect(countWhere(t.events, 'handoff', { from: 'quote', to: 'schedule' })).toBe(2)
    expect(countWhere(t.events, 'handoff', { from: 'schedule', to: 'quote' })).toBe(1)
  })

  it('10 · ok 档 terminatedBy == completed 且用户事件计数 == 29（≤ 40，余量 11）', async () => {
    const t = await runScenario(page(), 'ok')
    expect(t.terminatedBy).toBe('completed')
    const counted = countedEvents(t.events)
    expect(counted.length).toBe(29)
    expect(counted.length).toBeLessThanOrEqual(40)
  })
})

describe('§3.10 · 判据 8（人站在回边那条边上）', () => {
  it('hitl.ask 的下标严格落在「第 1 条 schedule→quote」与「第 2 条 quote→schedule」之间', async () => {
    const t = await runScenario(page(), 'ok')
    const evs = t.events
    const firstBack = evs.findIndex((e) => e.type === 'handoff' && e.from === 'schedule' && e.to === 'quote')
    const forwardIdxs = evs.map((e, i) => (e.type === 'handoff' && e.from === 'quote' && e.to === 'schedule' ? i : -1)).filter((i) => i >= 0)
    const ask = evs.findIndex((e) => e.type === 'hitl.ask')
    expect(firstBack, '没有反向回边').toBeGreaterThanOrEqual(0)
    expect(forwardIdxs.length, '正向交接应有两条').toBe(2)
    expect(ask).toBeGreaterThan(firstBack)
    expect(ask).toBeLessThan(forwardIdxs[1])
  })
})

describe('§3.10 · 判据 9（已完成的模型调用没被重放）', () => {
  // fail 档（踢皮球）必然重复改卡 prompt —— 重复本身就是那一档的失效形态（上限失效），
  // 所以判据 9 只对 ok / failSilent 两档成立，fail 档在此显式跳过。
  for (const tone of ['ok', 'failSilent'] as const) {
    it(`${tone} 档每个 llm.call.promptHash 出现次数 ≤ 1`, async () => {
      const t = await runScenario(page(), tone)
      const hashes = t.events.filter((e) => e.type === 'llm.call').map((e) => String(e.promptHash))
      expect(hashes.length, '至少要真跑过模型调用').toBeGreaterThan(0)
      expect(new Set(hashes).size, 'promptHash 出现重放').toBe(hashes.length)
    })
  }
})

describe('§3.10 · 判据 11（failSilent：状态真的丢了，产能锁了两份还显示成功）', () => {
  it('capacity-lock == 2 且 reserve-capacity == 2 且质量门恰一条且 terminatedBy == completed', async () => {
    const t = await runScenario(page(), 'failSilent')
    expect(countWhere(t.events, 'step', { name: 'capacity-lock' })).toBe(2)
    expect(countWhere(t.events, 'tool.call', { tool: 'reserve-capacity' })).toBe(2)
    expect(countWhere(t.events, 'guard.block', { rule: 'quality-gate:reentrant-duplicate' })).toBe(1)
    expect(t.terminatedBy).toBe('completed')
    // marker 钉死计数口径：回边 1 次、产能锁 2 次（silent 的危害是看起来成功，指路牌必须精确）
    expect(countWhere(t.events, 'note', { text: 'marker:loop-interop 回边 1 次 产能锁 2 次 工单 WO-2311' })).toBe(1)
  })
})

describe('§3.10 · 判据 12（fail / mechanism：回边没有上限 → 互相踢到预算耗尽）', () => {
  it('guard.block{steps-over-max} == 1 且 terminatedBy == error（用户事件恰 40，不越界）', async () => {
    const t = await runScenario(page(), 'fail')
    expect(countWhere(t.events, 'guard.block', { rule: 'steps-over-max' })).toBe(1)
    expect(t.terminatedBy).toBe('error')
    expect(countedEvents(t.events).length).toBe(40)
  })
})

describe('回边上限真的存在（测试内合成档，不进 registry）', () => {
  it('attempt 读得回来且 > 2：guard.block{loop-pingpong-exhausted} + error，而不是踢到预算', async () => {
    // 与 ok 档唯一的差别：card-revise 信封里 attempt=3（数字、读得回来）→ 上限检查必须生效
    const capEnvelope =
      '{"card":{"quote_id":"Q-2311","order_id":"ORD-2311","fabric":"天丝混纺","dye_lot":"B07","machine":"M3","unit_price_cny":46,"lead_time_days":24},"ops_done":["capacity-lock"],"attempt":3}'
    const capFixture: Fixture = {
      llm: (prompt: string): string => {
        if (prompt.startsWith('读订单规格：')) return envelope.summary
        if (prompt.startsWith('出工艺卡：')) return envelope.draft
        if (prompt.startsWith('改工艺卡：')) return capEnvelope
        return '（合成档没有这一档调用）'
      },
      human: () => true,
    }
    const s: Scenario = { ...page(), fixtures: { ...page().fixtures, ok: capFixture } }
    const t = await runScenario(s, 'ok')
    expect(t.terminatedBy).toBe('error')
    expect(countWhere(t.events, 'guard.block', { rule: 'loop-pingpong-exhausted' })).toBe(1)
    // 上限生效 = 走不到预算耗尽：runtime 的 steps-over-max 一条都不许有
    expect(countWhere(t.events, 'guard.block', { rule: 'steps-over-max' })).toBe(0)
    // 配套判据（区分「读不回当 0」与「读不回当任何大数」）：attempt 读不回来时上限**不得**误触发。
    // registry fail 档的 attempt 是自由文本（读不回来），页面必须继续踢到预算而不是提前抛
    // loop-pingpong —— 把回退值从 0 改成 999，这一条与判据 12 一起红。
    const tFail = await runScenario(page(), 'fail')
    expect(countWhere(tFail.events, 'guard.block', { rule: 'loop-pingpong-exhausted' })).toBe(0)
  })
})
