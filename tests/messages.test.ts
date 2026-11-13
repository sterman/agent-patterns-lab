// 门 1/门 2 · 消息域（v6 C2a）：契约闭集、事件互链、持久化 JSON 往返。
//
// 这张卡交付的是「开发者视角」的地基：同一份 Trace 里既有扁平事件流，也有可持久化的消息数组。
// 所以断言分三层：
//   ① 契约层（schemas）：message 的字段闭集/role 枚举/tool_calls 形状，未知字段必须红；
//   ② 关联层（links）：每条 llm.call 恰好对应一条 assistant 消息，且 Msg.eventIndex 指得回事件；
//   ③ 持久层（serialize）：messages 能 JSON 往返，且序列化是纯函数。
import { describe, expect, it } from 'vitest'
import { execute } from '../src/runtime/core'
import { serializeMessages } from '../src/runtime/messages'
import { createMockContext } from '../src/runtime/mock'
import { validate } from '../src/runtime/schema'
import type { Ev, Msg, Trace } from '../src/runtime/schema'
import { scenarios } from '../src/registry'
import { runScenario } from './helpers'

const scenario = (id: string) => {
  const s = scenarios.find((x) => x.id === id)
  if (!s) throw new Error(`registry 里没有 ${id}`)
  return s
}

const indices = (events: Ev[], type: string) => events.flatMap((e, i) => (e.type === type ? [i] : []))

// 手工 trace：只用来验契约本身（不经过 runtime 的产出通道，才能造出违约样本）。
const traceOf = (events: Ev[]): Trace => ({ runId: 1, terminatedBy: 'completed', events })
const wrap = (body: Ev[]): Ev[] => [
  { type: 'run.start', runId: 1 },
  ...body,
  { type: 'run.end', terminatedBy: 'completed' },
]

describe('消息域契约：message 字段闭集（未知字段红）', () => {
  it('合法 message 事件通过；seq/role/content 齐备', () => {
    expect(validate(traceOf(wrap([{ type: 'message', seq: 0, role: 'user', content: '你好' }])))).toEqual([])
  })

  it('未知字段必红（闭集登记在 events.schema.json 的 closures 里）', () => {
    const fails = validate(traceOf(wrap([{ type: 'message', seq: 0, role: 'user', content: '你好', extra: 1 }])))
    expect(fails).toContain('field-closed:message.extra')
  })

  it('role 只认 system/user/assistant/tool', () => {
    const fails = validate(traceOf(wrap([{ type: 'message', seq: 0, role: 'robot', content: 'x' }])))
    expect(fails).toContain('message-role-enum:robot')
  })

  it('tool_calls 形状固定：三字段齐备、不许加料', () => {
    const ok = wrap([
      {
        type: 'message',
        seq: 0,
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call-1', name: 'lookup', argsShape: 'query' }],
      },
    ])
    expect(validate(traceOf(ok))).toEqual([])

    const extra = wrap([
      {
        type: 'message',
        seq: 0,
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call-1', name: 'lookup', argsShape: 'query', args: {} }],
      },
    ])
    expect(validate(traceOf(extra))).toContain('tool-call-field-closed:args')

    const missing = wrap([{ type: 'message', seq: 0, role: 'assistant', content: '', tool_calls: [{ id: 'call-1' }] }])
    expect(validate(traceOf(missing))).toContain('tool-call-field-required:name')
  })

  it('messages 数组也走同一份闭集与互链判据', () => {
    const events = wrap([{ type: 'message', seq: 0, role: 'user', content: 'hi' }])
    const good = { ...traceOf(events), messages: [{ seq: 0, role: 'user' as const, content: 'hi', eventIndex: 1, parentSeq: null }] }
    expect(validate(good)).toEqual([])

    const withExtra = { ...good, messages: [{ ...good.messages[0], extra: 1 } as unknown as Msg] }
    expect(validate(withExtra)).toContain('message-field-closed:extra')

    // eventIndex 指错 → 互链判据必须红（「消息 ↔ 事件可互相定位」不是口头承诺）
    const badLink = { ...good, messages: [{ ...good.messages[0], eventIndex: 2 }] }
    expect(validate(badLink)).toContain('message-event-link:0')
  })
})

describe('消息域关联：每条 llm.call 恰好一条 assistant message', () => {
  for (const id of ['prompt-chaining', 'react', 'hitl']) {
    it(`${id}：assistant 消息与 llm.call 一一对应（按事件窗口定位）`, async () => {
      const trace = await runScenario(scenario(id), 'ok')
      const { events } = trace
      const messages = trace.messages ?? []
      const calls = indices(events, 'llm.call')
      const results = indices(events, 'llm.result')

      // 分母护栏：没有调用的页不能让下面的循环空转
      expect(calls.length, `${id} 没有 llm.call，关联断言会空转`).toBeGreaterThan(0)
      expect(results.length).toBe(calls.length)
      expect(messages.filter((m) => m.role === 'assistant')).toHaveLength(calls.length)

      calls.forEach((callAt, k) => {
        const resultAt = results[k]
        const assistants = messages.filter((m) => m.role === 'assistant' && m.eventIndex > callAt && m.eventIndex < resultAt)
        expect(assistants, `${id} 第 ${k} 次 llm.call 的 assistant 消息数`).toHaveLength(1)
        const msg = assistants[0]
        // 内容确实是这次调用的输出：字符数等于 llm.result 报的输出长度
        expect(msg.content.length).toBe(events[resultAt].outputChars)
        // 消息 → 事件：eventIndex 指向的事件就是这条消息自己
        expect(events[msg.eventIndex]).toMatchObject({ type: 'message', seq: msg.seq, role: 'assistant', content: msg.content })
        // 请求侧：同一次调用里先落一条 user（prompt 原文）
        const requests = messages.filter((m) => m.role === 'user' && m.eventIndex > callAt && m.eventIndex < msg.eventIndex)
        expect(requests).toHaveLength(1)
        expect(msg.parentSeq).toBe(requests[0].seq)
      })
    })
  }
})

describe('消息域产出：provider 各 ctx 落什么消息', () => {
  it('ctx.tool → role=tool（name + tool_call_id + 输出原文）', async () => {
    const code = `export const tools = ['lookup']
export default async function run(ctx) {
  const out = await ctx.tool('lookup', { q: 'x' })
  ctx.emit({ type: 'note', text: out })
}`
    const trace = await execute({ code, createContext: (emit) => createMockContext(emit) })
    const tool = (trace.messages ?? []).filter((m) => m.role === 'tool')
    expect(tool).toHaveLength(1)
    expect(tool[0]).toMatchObject({ name: 'lookup', tool_call_id: 'tool-1' })
    expect(tool[0].content).toBe(`[lookup] {"q":"x"}`)
    expect(trace.events[tool[0].eventIndex]).toMatchObject({ type: 'message', role: 'tool' })
    expect(validate(trace, trace.declared)).toEqual([])
  })

  it('ctx.human → system 记问句、user 记决定（人工通道不冒充模型输出）', async () => {
    const code = `export default async function run(ctx) {
  await ctx.human('是否批准退款？')
}`
    const trace = await execute({
      code,
      createContext: (emit) => createMockContext(emit, { human: () => true }),
    })
    const msgs = trace.messages ?? []
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user'])
    expect(msgs[0]).toMatchObject({ name: 'human-gate', content: '是否批准退款？' })
    expect(msgs[1]).toMatchObject({ name: 'human', content: '批准' })
    // 人答的是那条问句
    expect(msgs[1].parentSeq).toBe(msgs[0].seq)
    expect(msgs.some((m) => m.role === 'assistant')).toBe(false)
    expect(validate(trace, trace.declared)).toEqual([])
  })

  it('ctx.memory 的变化进 state.snapshot（键按写入顺序累积，读得回来）', async () => {
    const code = `export default async function run(ctx) {
  await ctx.memory.write('pref', 'a')
  const hit = await ctx.memory.read('pref')
  await ctx.memory.write('order', 'b')
  ctx.emit({ type: 'note', text: 'hit=' + hit })
}`
    const trace = await execute({ code, createContext: (emit) => createMockContext(emit) })
    const snaps = trace.events.filter((e) => e.type === 'state.snapshot')
    expect(snaps.map((s) => s.memory)).toEqual([['pref'], ['pref', 'order']])
    expect(trace.events.find((e) => e.type === 'note')?.text).toBe('hit=a')
    expect(validate(trace, trace.declared)).toEqual([])
  })

  it('页面不能自己发投影事件（message / state.snapshot 归 runtime 产出）', async () => {
    const code = `export default async function run(ctx) {
  ctx.emit({ type: 'note', text: 'record=' + typeof ctx.emit.record })
  ctx.emit({ type: 'message', seq: 0, role: 'user', content: '伪造' })
}`
    const trace = await execute({ code, createContext: (emit) => createMockContext(emit) })
    expect(trace.terminatedBy).toBe('error')
    // record 通道不出现在页面手里：否则 ctx.emit.record 就是绕开 maxSteps 的后门
    expect(trace.events.find((e) => e.type === 'note' && String(e.text).startsWith('record='))?.text).toBe('record=undefined')
    expect(trace.events.some((e) => e.type === 'note' && String(e.text).includes('projection-not-emittable:message'))).toBe(true)
  })
})

describe('消息域持久化：JSON 往返与纯函数', () => {
  it('serializeMessages 同输入必同输出，且解析回来与原文相等', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const messages = trace.messages ?? []
    expect(messages.length).toBeGreaterThan(0)
    const json = serializeMessages(messages)
    expect(serializeMessages(messages)).toBe(json) // 纯函数：不掺时钟/随机/遍历顺序
    expect(JSON.parse(json)).toEqual(messages)
    expect(json).not.toContain('undefined')
  })

  it('两次运行的消息数组逐字相等（差分门跟着消息域走）', async () => {
    const a = await runScenario(scenario('prompt-chaining'), 'ok')
    const b = await runScenario(scenario('prompt-chaining'), 'ok')
    expect(b.messages).toEqual(a.messages)
  })
})

describe('消息域契约 · loop 归属（agent / loopId）：成对且取值合法', () => {
  // 手工事件（不经 runtime 的产出通道）才能造出违约样本；runtime 的写入侧永远给合法的一对。
  const oneMsg = (extra: Record<string, unknown>): Ev[] =>
    wrap([{ type: 'message', seq: 0, role: 'user', content: 'x', ...extra }])

  it('只给 agent 不给 loopId → message.loop-fields-paired', () => {
    expect(validate(traceOf(oneMsg({ agent: 'researcher' })))).toContain('message.loop-fields-paired')
  })

  it('只给 loopId 不给 agent → message.loop-fields-paired（反向同样不许）', () => {
    expect(validate(traceOf(oneMsg({ loopId: 1 })))).toContain('message.loop-fields-paired')
  })

  it("agent: ''（空串）→ message.agent-invalid", () => {
    expect(validate(traceOf(oneMsg({ agent: '', loopId: 0 })))).toContain('message.agent-invalid')
  })

  it('agent: 123（非字符串）→ message.agent-invalid', () => {
    expect(validate(traceOf(oneMsg({ agent: 123, loopId: 0 })))).toContain('message.agent-invalid')
  })

  it('loopId: -1（负数）→ message.loop-id-invalid', () => {
    expect(validate(traceOf(oneMsg({ agent: 'researcher', loopId: -1 })))).toContain('message.loop-id-invalid')
  })

  it("loopId: '0'（字符串）→ message.loop-id-invalid", () => {
    expect(validate(traceOf(oneMsg({ agent: 'researcher', loopId: '0' })))).toContain('message.loop-id-invalid')
  })

  it('loopId: 1.5（非整数）→ message.loop-id-invalid', () => {
    expect(validate(traceOf(oneMsg({ agent: 'researcher', loopId: 1.5 })))).toContain('message.loop-id-invalid')
  })

  it('正向：两者同给且合法 → 空数组；两者同缺（老形态）→ 也空数组', () => {
    expect(validate(traceOf(oneMsg({ agent: 'researcher', loopId: 1 })))).toEqual([])
    expect(validate(traceOf(oneMsg({})))).toEqual([])
    // 闭集仍生效：agent/loopId 之外的新字段照样红（追加两个可选字段没有把闭集打开）
    expect(validate(traceOf(oneMsg({ agent: 'researcher', loopId: 1, loop: 2 })))).toContain('field-closed:message.loop')
  })
})

// 写入侧（v6 C2c）：归属由 runtime 在 record 通道端点注入，页面 / provider 零改动。
// 这两条测的是**语义**而不是字段存在：回边重入必须开新 loopId，平面页必须留在 loop 0。
describe('消息域写入侧 · runtime 注入 agent / loopId', () => {
  it('loop-interop ok：每条消息都带归属，且同一 agent 的回边重入开新 loopId', async () => {
    const trace = await runScenario(scenario('loop-interop'), 'ok')
    const messages = trace.messages ?? []
    expect(messages.length, 'loop-interop 没有消息，下面的断言会空转').toBeGreaterThan(0)

    for (const m of messages) {
      expect(typeof m.agent, `seq=${m.seq} 的 agent 不是字符串`).toBe('string')
      expect(Number.isInteger(m.loopId), `seq=${m.seq} 的 loopId 不是整数`).toBe(true)
      // 事件与落库消息是同一份归属（写入侧只在端点注入一次，没有第二处改写）
      expect(trace.events[m.eventIndex], `seq=${m.seq} 的 message 事件归属不一致`).toMatchObject({
        type: 'message',
        agent: m.agent,
        loopId: m.loopId,
      })
    }
    expect(validate(trace, trace.declared), 'loop-interop 的消息域契约').toEqual([])

    // 关键语义：schedule 先由 quote 交接进入、回边后**再次**进入 —— 同一个 agent 至少两个 loop 实例。
    // 若归属按「agent 名」而不是「loop 实例」维护，这里永远只有 1 个 id（正是本卡要咬住的缺陷形态）。
    const scheduleIds = new Set(messages.filter((m) => m.agent === 'schedule').map((m) => m.loopId))
    expect(
      messages.filter((m) => m.agent === 'schedule').length,
      'schedule 没有消息，回边重入断言会空转',
    ).toBeGreaterThan(0)
    expect(scheduleIds.size, `schedule 只被归到 loopId ${[...scheduleIds].join(',')}（应 >= 2 个）`).toBeGreaterThanOrEqual(2)

    // 归属与 handoff 边界对齐：最大 loopId = handoff 次数（每次成功的交接恰好开一个新 id）
    const handoffs = trace.events.filter((e) => e.type === 'handoff').length
    expect(handoffs, 'loop-interop 没有 handoff，归属分段断言会空转').toBeGreaterThan(0)
    expect(Math.max(...messages.map((m) => m.loopId as number))).toBe(handoffs)
  })

  it('prompt-chaining（无 handoff）：所有消息留在主 loop（agent=main / loopId=0）', async () => {
    const trace = await runScenario(scenario('prompt-chaining'), 'ok')
    const messages = trace.messages ?? []
    expect(messages.length, 'prompt-chaining 没有消息').toBeGreaterThan(0)
    expect(trace.events.some((e) => e.type === 'handoff'), 'prompt-chaining 不该有 handoff').toBe(false)
    expect(messages.every((m) => m.agent === 'main' && m.loopId === 0), '无 handoff 的页出现了非主 loop 归属').toBe(true)
  })
})

describe('门 1 · 消息域不变量在 17 页全量成立', () => {
  it('每页 messages 与事件流一一互链、契约干净、seq 稠密', async () => {
    let total = 0
    for (const s of scenarios) {
      const trace = await runScenario(s, 'ok')
      const msgs = trace.messages ?? []
      const msgEvents = trace.events.filter((e) => e.type === 'message')
      expect(msgs.length, `${s.id} 有 llm/tool 调用却没有消息`).toBe(msgEvents.length)
      expect(msgs.length, `${s.id} 完全没有消息`).toBeGreaterThan(0)
      total += msgs.length
      expect(validate(trace, trace.declared), `${s.id} 的消息域契约`).toEqual([])
      msgs.forEach((m, i) => {
        expect(m.seq).toBe(i)
        expect(trace.events[m.eventIndex]).toMatchObject({ type: 'message', seq: m.seq, role: m.role, content: m.content })
      })
    }
    // 分母护栏：17 页合计至少要有一批消息，否则上面全是空转
    expect(total).toBeGreaterThan(50)
  })

  it('投影事件不占用户步数：19 次 llm 调用仍 completed（39 步 < 40），总事件数越过上限', async () => {
    const code = `export default async function run(ctx) {
  for (let i = 0; i < 19; i++) await ctx.llm('p' + i)
}`
    const trace = await execute({ code, createContext: (emit) => createMockContext(emit, { llm: () => 'ok' }) })
    const limit = trace.limit ?? 0
    expect(trace.terminatedBy).toBe('completed')
    // 39 条用户事件（run.start + 19×(call+result)）+ 38 条投影 > 40 —— 投影若计入步数，这里必然撞预算
    expect(trace.events.length).toBeGreaterThan(limit)
    expect(trace.messages).toHaveLength(38)
    expect(validate(trace, trace.declared)).toEqual([])
  })
})