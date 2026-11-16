// 双视角面板（v6 C2b）：中栏 chat 视图 + 右栏 message 数组树 / state 日志 + 三向联动。
//
// 判据分四层，全部走「真 trace + 真 SSR」而不是造数据：
//   ① 同源：两份视图的条数都必须等于 trace.messages.length，且每条 eventIndex 能指回同 seq 的 message 事件
//      —— 「同源」不是口头承诺：任何一侧自己造消息，条数或互链就会立刻对不上；
//   ② 持久化：copy 按钮的唯一出口 copyPayload 必须与 serializeMessages **逐字节**相等（不许自己 JSON.stringify，
//      缩进/键序一变，用户拿到的就不是「实际持久化的结构」）；
//   ③ 联动：linkedSeq 命中时两侧各**恰好**一个 is-linked，且都挂在同一个 data-seq 节点上；
//   ④ 状态日志：memory diff 的三种 kind 齐备，read/guard/hitl/note 各成形一行，并与事件下标对得上。
//
// 组件只用 SSR 渲染（本仓没有 jsdom / @vue/test-utils），点击语义由纯函数 + emit 保证；
// 渲染期不许碰 window/document，所以 SSR 期间 console.error 必须干净。
import { describe, expect, it, vi } from 'vitest'
import { createSSRApp, h, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { scenarios } from '../src/registry'
import { serializeMessages } from '../src/runtime/messages'
import type { Ev, Msg } from '../src/runtime/schema'
import { clip, copyPayload } from '../src/ui/messageView'
import { buildStateLog, type StateLogEntry } from '../src/ui/stateLog'
import { createLinkHighlight, linkTargetOf } from '../src/ui/linkHighlight'
import ChatPane from '../src/components/ChatPane.vue'
import MessagePane from '../src/components/MessagePane.vue'
import RunPane from '../src/components/RunPane.vue'
import { runScenario } from './helpers'

// src/env.d.ts 把 *.vue 声明成 unknown（与 tests/ui-shell.test.ts 同一处理）：SSR 要真当组件渲染。
const Chat = ChatPane as unknown as Component
const MsgPane = MessagePane as unknown as Component
const Run = RunPane as unknown as Component

const scenario = (id: string) => {
  const s = scenarios.find((x) => x.id === id)
  if (!s) throw new Error(`registry 里没有 ${id}`)
  return s
}

/** 子串出现次数（分母护栏全靠它：数不出来就等于没断言）。 */
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

/** 从某个 attribute 子串反查整个开始标签 —— 用来判「is-linked 挂在哪个节点上」。 */
function tagAround(html: string, needle: string): string {
  const at = html.indexOf(needle)
  expect(at, `SSR 输出里没有 ${needle}`).toBeGreaterThanOrEqual(0)
  return html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1)
}

function ssr(comp: Component, props: Record<string, unknown>): Promise<string> {
  return renderToString(createSSRApp({ render: () => h(comp, props) }))
}

/** 一次运行同时拿两份视图的 SSR（同源用例的常规入口）。 */
async function renderBoth(messages: Msg[], events: Ev[], hasRun: boolean, linkedSeq: number | null) {
  const chat = await ssr(Chat, { messages, hasRun, linkedSeq })
  const msg = await ssr(MsgPane, { messages, events, hasRun, linkedSeq })
  return { chat, msg }
}

describe('C2b · ① 同源：chat / message 数组 / trace.messages 三分量一致', () => {
  it('react：两侧条数都等于 messages.length，且每条 eventIndex 指回同 seq 的 message 事件', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const messages = trace.messages ?? []
    expect(messages.length, 'react 没有消息，下面的计数断言会退化成 0==0').toBeGreaterThan(2)

    const { chat, msg } = await renderBoth(messages, trace.events, true, null)

    expect(count(chat, 'data-seq='), 'chat 渲染的条数与 messages 不一致').toBe(messages.length)
    // message 树必须逐条渲染（不按根节点过滤）—— 行数就是 messages.length
    expect(count(msg, 'data-seq='), 'message 树的行数与 messages 不一致').toBe(messages.length)

    for (const m of messages) {
      const ev = trace.events[m.eventIndex]
      expect(ev, `seq=${m.seq} 的 eventIndex=${m.eventIndex} 指不到事件`).toBeTruthy()
      expect(ev.type, `seq=${m.seq} 的 eventIndex 指到了 ${ev.type}`).toBe('message')
      expect(ev.seq, `seq=${m.seq} 与事件 seq=${String(ev.seq)} 不一致`).toBe(m.seq)
      expect(ev.role).toBe(m.role)
      expect(ev.content).toBe(m.content)
    }
  })

  it('16 页全量：两侧条数都 = messages.length（任何一页自己造消息都会红）', async () => {
    let total = 0
    for (const s of scenarios) {
      const trace = await runScenario(s, 'ok')
      const messages = trace.messages ?? []
      const { chat, msg } = await renderBoth(messages, trace.events, true, null)
      expect(count(chat, 'data-seq='), `${s.id} chat 条数`).toBe(messages.length)
      expect(count(msg, 'data-seq='), `${s.id} message 行数`).toBe(messages.length)
      total += messages.length
    }
    expect(total, '16 页合计消息太少，上面全是空转').toBeGreaterThan(50)
  })

  it('内容随数据走：system/user/assistant/tool 四种角色都按数据渲染（模板里没有写死文案）', async () => {
    const messages: Msg[] = [
      { seq: 0, role: 'system', content: '系统设定', eventIndex: 1, parentSeq: null },
      { seq: 1, role: 'user', content: '问一句', eventIndex: 2, parentSeq: 0 },
      { seq: 2, role: 'assistant', content: '答一句', eventIndex: 3, parentSeq: 1 },
      { seq: 3, role: 'tool', content: '工具输出', eventIndex: 4, parentSeq: 2, name: 'lookup', tool_call_id: 'call-1' },
    ]
    const { chat, msg } = await renderBoth(messages, [], true, null)
    for (const m of messages) expect(chat, `chat 里没有 seq=${m.seq} 的 data-role`).toContain(`data-role="${m.role}"`)
    expect(chat, 'system 没有通栏灰条').toContain('系统设定')
    expect(chat, 'tool 卡标题行缺工具名').toContain('lookup · 输出 4 字')
    expect(count(msg, 'data-seq=')).toBe(4)
    expect(msg, 'message 树没有显示 role').toContain('assistant')
  })
})

describe('C2b · ② 持久化：copyPayload 与 serializeMessages 逐字节相等', () => {
  it('copyPayload 就是 serializeMessages 的输出（16 页逐字节相等，且能 JSON 往返）', async () => {
    let total = 0
    for (const s of scenarios) {
      const trace = await runScenario(s, 'ok')
      const messages = trace.messages ?? []
      const payload = copyPayload(messages)
      expect(payload, `${s.id} 的 copyPayload 与 serializeMessages 不一致`).toBe(serializeMessages(messages))
      expect(JSON.parse(payload), `${s.id} 的 copyPayload 解析回来不是同一份消息数组`).toEqual(messages)
      total += messages.length
    }
    expect(total).toBeGreaterThan(50)
    // 空数组也要给出合法 JSON（复制按钮在空态下不该抛）
    expect(copyPayload([])).toBe('[]')
  })
})

describe('C2b · ③ 联动：linkedSeq 命中时两侧各恰好一个 is-linked，且在同一节点', () => {
  it('linkedSeq = messages[1].seq：chat / message 树各 1 个 is-linked，都在 data-seq="1" 的节点上', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const messages = trace.messages ?? []
    expect(messages.length).toBeGreaterThan(2)
    const linked = messages[1].seq

    const { chat, msg } = await renderBoth(messages, trace.events, true, linked)

    expect(count(chat, 'is-linked'), 'chat 的高亮数').toBe(1)
    expect(count(msg, 'is-linked'), 'message 树的高亮数').toBe(1)
    expect(tagAround(chat, `data-seq="${linked}"`), 'chat 的高亮挂错了节点').toContain('is-linked')
    expect(tagAround(msg, `data-seq="${linked}"`), 'message 树的高亮挂错了节点').toContain('is-linked')
  })

  it('linkedSeq = null：两侧都没有 is-linked（不残留上一次的高亮）', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const { chat, msg } = await renderBoth(trace.messages ?? [], trace.events, true, null)
    expect(count(chat, 'is-linked')).toBe(0)
    expect(count(msg, 'is-linked')).toBe(0)
  })

  it('RunPane：data-event-index 数量 = events.length，且 message 事件下标都在 messages 的 eventIndex 集合里', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const events = trace.events
    const messages = trace.messages ?? []

    const plain = await ssr(Run, { events, cost: null, violations: [], errorText: null, runId: 1, linkedEventIndex: null })
    expect(count(plain, 'data-event-index='), '事件行的下标数不等于事件条数').toBe(events.length)
    expect(count(plain, 'is-linked')).toBe(0)

    const linkedAt = events.findIndex((e) => e.type === 'message')
    expect(linkedAt, 'react 没有 message 事件').toBeGreaterThanOrEqual(0)
    const linkedHtml = await ssr(Run, {
      events,
      cost: null,
      violations: [],
      errorText: null,
      runId: 1,
      linkedEventIndex: linkedAt,
    })
    expect(count(linkedHtml, 'is-linked'), 'RunPane 的高亮数').toBe(1)
    expect(tagAround(linkedHtml, `data-event-index="${linkedAt}"`), 'RunPane 的高亮挂错了行').toContain('is-linked')

    // 三个视图指向同一批事件：message 事件的下标集合 == messages 的 eventIndex 集合
    const msgEventIdx = events.flatMap((e, i) => (e.type === 'message' ? [i] : []))
    expect(msgEventIdx).toEqual(messages.map((m) => m.eventIndex))
  })
})

describe('C2b · ③b 联动目标：linkTargetOf 让任意事件行都能亮（state 行不再是死交互）', () => {
  it('message 事件 → seq 是事件自己的 seq；非 message（run.start，index 0）→ seq=null 但 eventIndex 照给', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const events = trace.events

    const msgAt = events.findIndex((e) => e.type === 'message')
    expect(msgAt, 'react 没有 message 事件，下面的断言会空转').toBeGreaterThanOrEqual(0)
    expect(linkTargetOf(events, msgAt)).toEqual({ eventIndex: msgAt, seq: events[msgAt].seq })

    // run.start 是 trace 的第一条（core.ts:105）—— 它没有 seq，只有「自己那一行」可亮
    expect(events[0].type, 'react 的 trace 首条不是 run.start').toBe('run.start')
    expect(linkTargetOf(events, 0)).toEqual({ eventIndex: 0, seq: null })

    // 越界：没有可高亮的行就返回 null，别静默点到别处
    expect(linkTargetOf(events, -1)).toBeNull()
    expect(linkTargetOf(events, events.length)).toBeNull()
    expect(linkTargetOf([], 0)).toBeNull()
  })

  it('state 日志的每一行都能拿到 eventIndex 并按它回到事件日志（点 run.start 之类的行也不再空转）', async () => {
    const trace = await runScenario(scenario('memory'), 'ok')
    const events = trace.events
    const entries = buildStateLog(events)
    expect(entries.length, 'memory 页没有 state 日志，下面的断言会空转').toBeGreaterThan(0)

    let nonMessage = 0
    for (const entry of entries) {
      const target = linkTargetOf(events, entry.eventIndex)
      expect(target, `eventIndex=${entry.eventIndex} 的 state 行没有联动目标`).toBeTruthy()
      expect(target?.eventIndex).toBe(entry.eventIndex)
      const ev = events[entry.eventIndex]
      // 只有 message 事件给 seq，其它一律 null（chat / 树不点亮）
      expect(target?.seq).toBe(ev.type === 'message' ? Number(ev.seq) : null)
      if (ev.type !== 'message') nonMessage += 1
    }
    expect(nonMessage, 'state 日志全是 message 事件，非 message 分支没被走到').toBeGreaterThan(0)
  })
})

describe('C2b · ④ 空态：不造假数据，两档文案分别出现', () => {
  it('hasRun=false：两栏都是「先运行一次」，且没有任何一条消息节点', async () => {
    const { chat, msg } = await renderBoth([], [], false, null)
    for (const [name, html] of [
      ['chat', chat],
      ['message', msg],
    ] as const) {
      expect(html, `${name} 缺未运行提示`).toContain('先运行一次')
      expect(html, `${name} 在未运行时渲染了消息`).not.toContain('data-seq=')
    }
  })

  it('hasRun=true + messages=[]：两栏都是「该 page 无消息域产出」（不是「先运行一次」）', async () => {
    const { chat, msg } = await renderBoth([], [], true, null)
    for (const [name, html] of [
      ['chat', chat],
      ['message', msg],
    ] as const) {
      expect(html, `${name} 缺空产出提示`).toContain('该 page 无消息域产出')
      expect(html, `${name} 混进了未运行提示`).not.toContain('先运行一次')
      expect(html, `${name} 在空产出时渲染了消息`).not.toContain('data-seq=')
    }
    // state 日志的未运行文案同样只有一份
    expect(msg).toContain('本次运行没有 state 变化')
  })

  it('state 日志空态两档：没跑过说「先运行一次」，跑过但没变化才说「本次运行没有 state 变化」', async () => {
    // hasRun=false：没跑过就说「本次运行」是假话，两句必须互斥
    const notRun = await ssr(MsgPane, { messages: [], events: [], hasRun: false, linkedSeq: null })
    expect(notRun, '未运行时 state 段缺提示').toContain('先运行一次')
    expect(notRun, '未运行却说「本次运行没有 state 变化」（假话）').not.toContain('本次运行没有 state 变化')

    // hasRun=true + 没有任何 state 事件：这时「本次运行没有变化」才是真的
    const ranEmpty = await ssr(MsgPane, { messages: [], events: [], hasRun: true, linkedSeq: null })
    expect(ranEmpty, '跑过但无 state 事件时缺提示').toContain('本次运行没有 state 变化')
    expect(ranEmpty, '跑过之后仍显示「先运行一次」').not.toContain('先运行一次')
  })

  it('SSR 期间 console.error 一次都没被调用（渲染期不碰 window/document）', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const trace = await runScenario(scenario('react'), 'ok')
      await renderBoth(trace.messages ?? [], trace.events, true, trace.messages?.[0].seq ?? null)
      await renderBoth([], [], false, null)
      await ssr(Run, {
        events: trace.events,
        cost: null,
        violations: [],
        errorText: null,
        runId: 1,
        linkedEventIndex: 0,
      })
      expect(spy.mock.calls, `SSR 期间有 console.error：${spy.mock.calls.flat().join(' | ')}`).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })
})

describe('C2b · ⑤ state 日志：memory diff 三色齐备 + 读/守卫/人审/备注各一行', () => {
  it('memory 页真跑：出现 added 条目，且每条 kind 都在枚举内、eventIndex 指得回事件', async () => {
    const trace = await runScenario(scenario('memory'), 'ok')
    const entries = buildStateLog(trace.events)
    const kinds = new Set<StateLogEntry['kind']>(entries.map((e) => e.kind))

    expect(entries.length, 'memory 页没有任何 state 日志').toBeGreaterThan(0)
    expect(kinds.has('added'), 'memory 页的写入没有记成 added').toBe(true)

    const allowed: StateLogEntry['kind'][] = ['added', 'modified', 'removed', 'read-hit', 'read-miss', 'guard', 'hitl', 'note']
    for (const e of entries) {
      expect(allowed, `未知 kind=${e.kind}`).toContain(e.kind)
      expect(trace.events[e.eventIndex], `eventIndex=${e.eventIndex} 指不到事件`).toBeTruthy()
    }
  })

  it('memory.read 的行数（hit/miss 各记各的）与事件里的 memory.read 条数相等', async () => {
    const trace = await runScenario(scenario('memory'), 'ok')
    const entries = buildStateLog(trace.events)
    const reads = trace.events.filter((e) => e.type === 'memory.read')
    expect(reads.length, 'memory 页没有 memory.read，下面的计数会空转').toBeGreaterThan(0)

    const readRows = entries.filter((e) => e.kind === 'read-hit' || e.kind === 'read-miss')
    expect(readRows).toHaveLength(reads.length)
    // 命中与否在文案里，而不是只靠颜色
    for (const row of readRows) {
      expect(row.text).toMatch(/^memory\.read key=.+ hit=(true|false)$/)
    }
    const miss = reads.filter((e) => e.hit === false)
    expect(entries.filter((e) => e.kind === 'read-miss')).toHaveLength(miss.length)
  })

  it('modified / removed 都能产出来（真实形态：memory.write 紧跟 snapshot）', () => {
    const events: Ev[] = [
      { type: 'run.start', runId: 1 },
      { type: 'state.snapshot', seq: 0, memory: ['a', 'b'] }, // 首条：a、b 都是 added
      { type: 'memory.write', key: 'a' },
      { type: 'state.snapshot', seq: 1, memory: ['a'] }, // a modified（紧随其前的 write），b removed
      { type: 'run.end', terminatedBy: 'completed' },
    ]
    const entries = buildStateLog(events)
    const kinds = entries.map((e) => e.kind)
    expect(kinds).toContain('added')
    expect(kinds).toContain('modified')
    expect(kinds).toContain('removed')

    // 首条快照与空集比：a、b 都是 added，不是 modified
    expect(entries.filter((e) => e.eventIndex === 1).map((e) => ({ kind: e.kind, key: e.key }))).toEqual([
      { kind: 'added', key: 'a' },
      { kind: 'added', key: 'b' },
    ])
    // seq=1 那条：a 是 modified，b 是 removed
    expect(entries.filter((e) => e.eventIndex === 3).map((e) => ({ kind: e.kind, key: e.key }))).toEqual([
      { kind: 'modified', key: 'a' },
      { kind: 'removed', key: 'b' },
    ])
    // 文案保持原样：颜色之外还得有字
    expect(entries.find((e) => e.kind === 'added' && e.eventIndex === 1)?.text).toBe('state.snapshot added key=a')
    expect(entries.find((e) => e.kind === 'modified')?.text).toBe('state.snapshot modified key=a')
    expect(entries.find((e) => e.kind === 'removed')?.text).toBe('state.snapshot removed key=b')
    // 每条都带原始事件下标，供联动定位
    expect(entries.every((e) => Number.isInteger(e.eventIndex))).toBe(true)

    // 负向：中间没有 memory.write 的连续快照里，两边都在的键 = 无变化，不得出行
    const quiet: Ev[] = [
      { type: 'run.start', runId: 1 },
      { type: 'state.snapshot', seq: 0, memory: ['a'] },
      { type: 'state.snapshot', seq: 1, memory: ['a', 'b'] }, // 中间没有 memory.write：a 没被重写
      { type: 'run.end', terminatedBy: 'completed' },
    ]
    const quietEntries = buildStateLog(quiet)
    expect(quietEntries.filter((e) => e.key === 'a').map((e) => e.kind)).toEqual(['added'])
    expect(quietEntries.some((e) => e.kind === 'modified'), '连续快照之间没有 memory.write，不该有 modified').toBe(false)
    expect(quietEntries.filter((e) => e.eventIndex === 2).map((e) => ({ kind: e.kind, key: e.key }))).toEqual([
      { kind: 'added', key: 'b' },
    ])
  })

  it('真数据：memory 页 modified 只认「紧跟快照前那条 memory.write」，未重写的键不出行', async () => {
    const trace = await runScenario(scenario('memory'), 'ok')
    const entries = buildStateLog(trace.events)

    // 每条 modified 都必须由「紧随其前的 memory.write 且 key 相同」背书
    for (const row of entries.filter((e) => e.kind === 'modified')) {
      const trig = trace.events[row.eventIndex - 1]
      expect(trig?.type, `eventIndex=${row.eventIndex}（key=${row.key}）的 modified 前一条不是 memory.write`).toBe(
        'memory.write',
      )
      expect(String(trig?.key), `eventIndex=${row.eventIndex} 的 modified 与前置 write 的 key 不一致`).toBe(row.key)
    }

    // 期望值用循环算（不写死常数）：快照 i 的前一条是 memory.write、
    // 且该 key 在上一条快照里已在（= 覆盖写）→ 应有一条 modified。
    let expectedModified = 0
    let prevKeys: string[] = []
    trace.events.forEach((e, i) => {
      if (e.type !== 'state.snapshot') return
      const keys = Array.isArray(e.memory) ? e.memory.map(String) : []
      const trig = trace.events[i - 1]
      const triggerKey = trig?.type === 'memory.write' ? String(trig.key) : null
      if (triggerKey !== null && prevKeys.includes(triggerKey) && keys.includes(triggerKey)) expectedModified += 1
      prevKeys = keys
    })
    expect(entries.filter((e) => e.kind === 'modified')).toHaveLength(expectedModified)

    // 逐快照核对「该出哪些行」：added / modified / 无行 三态都要对得上真数据
    const rowsAt = (idx: number, key: string) => entries.filter((e) => e.eventIndex === idx && e.key === key)
    let quietKeys = 0 // 两边都在但没被重写的键：旧实现会把它们错报成 modified
    let sawAdded = 0
    let sawModified = 0
    prevKeys = []
    trace.events.forEach((e, i) => {
      if (e.type !== 'state.snapshot') return
      const keys = Array.isArray(e.memory) ? e.memory.map(String) : []
      const trig = trace.events[i - 1]
      const triggerKey = trig?.type === 'memory.write' ? String(trig.key) : null
      for (const key of keys) {
        const rows = rowsAt(i, key).map((r) => r.kind)
        if (!prevKeys.includes(key)) {
          expect(rows, `eventIndex=${i} key=${key} 是新键，应只有 added`).toEqual(['added'])
          sawAdded += 1
        } else if (key === triggerKey) {
          expect(rows, `eventIndex=${i} key=${key} 是紧随其前的 write，应为 modified`).toEqual(['modified'])
          sawModified += 1
        } else {
          expect(rows, `eventIndex=${i} key=${key} 两边都在且不是 triggerKey（无变化），不该有 diff 行`).toEqual([])
          quietKeys += 1
        }
      }
      prevKeys = keys
    })
    // 分母护栏：这段 trace 必须真的含有这三类键，否则上面的断言会空转
    expect(sawAdded, 'memory 页没有新键，added 断言会空转').toBeGreaterThan(0)
    expect(quietKeys, 'memory 页没有「两边都在但未重写」的键，负向断言会空转').toBeGreaterThan(0)
    expect(sawModified, 'memory 页没有覆盖写，modified 断言会空转').toBe(0) // 本页只追加不覆盖
    expect(expectedModified).toBe(0)
  })

  it('guardrails / hitl 真跑：guard.block 与 hitl.ask 各成形一行摘要', async () => {
    const gd = await runScenario(scenario('guardrails'), 'fail')
    const guardRows = buildStateLog(gd.events).filter((e) => e.kind === 'guard')
    expect(guardRows.length, 'guardrails 页没有 guard 行').toBeGreaterThan(0)
    expect(guardRows[0].text).toMatch(/^guard\.block rule=/)
    expect(gd.events[guardRows[0].eventIndex].type).toBe('guard.block')

    const hitl = await runScenario(scenario('hitl'), 'ok')
    const hitlRows = buildStateLog(hitl.events).filter((e) => e.kind === 'hitl')
    expect(hitlRows.length, 'hitl 页没有 hitl 行').toBeGreaterThan(0)
    expect(hitlRows[0].text).toMatch(/^hitl\.ask question=/)

    const noteRows = buildStateLog(hitl.events).filter((e) => e.kind === 'note')
    expect(noteRows.length, 'hitl 页没有 note 行').toBeGreaterThan(0)
    expect(noteRows[0].text).toMatch(/^note /)
  })

  it('SSR：state-log 里每条日志都带 data-kind 与 data-event-index', async () => {
    const trace = await runScenario(scenario('memory'), 'ok')
    const entries = buildStateLog(trace.events)
    const html = await ssr(MsgPane, {
      messages: trace.messages ?? [],
      events: trace.events,
      hasRun: true,
      linkedSeq: null,
    })
    expect(html).toContain('data-testid="state-log"')
    // K4 起同一个面板里还挂着第三段「输出」（RunPane 的事件行也带 data-event-index），
    // 所以计数必须**收回到 state-log 这一段**里数 —— 判据（每条 state 行都带两个属性）不变，
    // 只是分母不再被输出段的行污染。
    const logAt = html.indexOf('data-testid="state-log"')
    const logHtml = html.slice(logAt, html.indexOf('</section>', logAt))
    expect(count(logHtml, 'data-kind=')).toBe(entries.length)
    expect(count(logHtml, 'data-event-index=')).toBe(entries.length)
  })
})

describe('C2b · ⑥ 纯函数：clip', () => {
  it('clip 折叠空白并按字符截断（中文/emoji 算一个字符），超长加省略号', () => {
    expect(clip('  一   二\n三  ')).toBe('一 二 三')
    expect(clip('a'.repeat(41), 40)).toBe(`${'a'.repeat(40)}…`)
    expect(clip('a'.repeat(40), 40)).toBe('a'.repeat(40))
    // Array.from 计数：4 个 emoji 截 2 个 = 2 个字形 + 省略号，不会切出半个代理对
    expect(clip('😀😀😀😀', 2)).toBe('😀😀…')
    expect(Array.from(clip('中文内容很长', 3))).toEqual(['中', '文', '内', '…'])
  })
})

// 回归卡 t_1c174fe6：message 数组是**平面**的（user 与 assistant 同级条目），
// 「树形」只体现在单条 message 的 JSON 字段结构（parentSeq 指向上一跳，展开后看得见）。
// 所以行内不许再有按 parentSeq 深度算出来的 padding-left —— 改回缩进，下面 ③ 立刻红。
// （v6 C2c 起：版面上唯一的嵌套来自 loop 归属，缩进只由 agent/loopId 决定；react 没有 handoff，
//   所以这里仍是「全部 0px」。loop 页的 12px 由下面的 C2c 负责。）
describe('C2b · ⑥b message 数组是平面列表：零缩进 + #seq 号列', () => {
  it('react：号列 = messages 的 seq 序列、parent N 保留、且所有行 padding-left 都是 0px', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const messages = trace.messages ?? []
    expect(messages.length, 'react 没有消息，下面的断言会空转').toBeGreaterThan(2)
    // 分母护栏：真数据里必须有「父指针不为空」的条目，否则缩进本来就不会出现，③ 等于空转
    expect(
      messages.filter((m) => m.parentSeq !== null).length,
      'react 的消息全都没有父指针，缩进回归断言会空转',
    ).toBeGreaterThan(0)

    const msg = await ssr(MsgPane, { messages, events: trace.events, hasRun: true, linkedSeq: null })

    // ① 号列：行数 = messages.length，每行首列是**自己的** seq（不是循环下标，也不许漏行）
    const cells = [...msg.matchAll(/class="row-index"[^>]*>#(\d+)</g)].map((x) => Number(x[1]))
    expect(cells, 'message 行的 #seq 号列与 messages 的 seq 序列不一致').toEqual(messages.map((m) => m.seq))

    // ② parent N 保留：去掉缩进后它是唯一的跳链展示
    for (const m of messages) {
      const label = m.parentSeq === null ? '−' : String(m.parentSeq)
      expect(msg, `seq=${m.seq} 的行丢了 parent 跳链`).toMatch(
        new RegExp(`class="row-parent"[^>]*>parent ${label}<`),
      )
    }

    // ③ 平面：react 没有 handoff → 所有消息都在顶层 group，行内缩进一律 0px。
    //    （断言的是**每行**的 0px，不只是「没出现非 0 值」：行内不再写 padding-left 也算红 ——
    //      缩进必须来自行元素的内联样式，而不是某个容器的 CSS。）
    const pads = [...msg.matchAll(/padding-left:\s*(-?[\d.]+)px/g)].map((x) => Number(x[1]))
    expect(pads, '平面页每行都该有内联 padding-left（0px）').toHaveLength(messages.length)
    expect(pads.filter((v) => v !== 0), `message 行出现了缩进（padding-left: ${pads.join(', ')}px）`).toEqual([])

    // ④ 范围边界：react 没有 handoff → 没有 loop 块（loop 包裹块归 C2c 的用例守）
    expect(count(msg, 'data-loop-id'), 'react 不该出现 loop 包裹块').toBe(0)
  })
})

// v6 C2c · loop 归属渲染：版面嵌套只由写入侧的 agent/loopId 决定（不按 parentSeq 数层级）。
// 缩进只有一档 —— 顶层 0px、块内 12px；出现 24/36 就是「按 loopId 或深度累加」的缺陷复活。
describe('C2c · loop 归属：按 loop 嵌套，缩进恰好一级', () => {
  const padsOf = (html: string) => [...html.matchAll(/padding-left:\s*(-?[\d.]+)px/g)].map((x) => Number(x[1]))
  const levelsOf = (html: string) => new Set(padsOf(html))

  it('loop-interop：有 loop 块、块头带非空 agent、缩进只有 0/12 两档且两档都出现', async () => {
    const trace = await runScenario(scenario('loop-interop'), 'ok')
    const messages = trace.messages ?? []
    // 分母护栏：真 trace 里必须有归属于非 main loop 的消息，否则下面全是空转
    expect(
      messages.filter((m) => typeof m.agent === 'string' && m.agent !== 'main').length,
      'loop-interop 没有带 loop 归属的消息，嵌套断言会空转',
    ).toBeGreaterThan(0)

    const msg = await ssr(MsgPane, { messages, events: trace.events, hasRun: true, linkedSeq: null })

    const blocks = count(msg, 'data-loop-id')
    expect(blocks, '没有任何 loop 块').toBeGreaterThanOrEqual(1)

    // 每个 loop 块的 data-agent 都非空，且与块头文案里的 agent 对得上
    const agents = [...msg.matchAll(/data-agent="([^"]*)"/g)].map((x) => x[1])
    expect(agents, 'data-agent 的个数应与 loop 块数一致').toHaveLength(blocks)
    for (const a of agents) expect(a.length, 'loop 块的 data-agent 是空的').toBeGreaterThan(0)

    // 块头文案逐字：loop #<id> · <agent>
    expect(msg, '缺 loop #N · agent 块头').toMatch(/loop #\d+ · [a-z]+/)

    const pads = padsOf(msg)
    expect(pads, '每行都该有内联 padding-left（顶层 0px / 块内 12px）').toHaveLength(messages.length)
    const levels = levelsOf(msg)
    expect([...levels].every((v) => v === 0 || v === 12), `缩进出现了第三档：${[...levels].join(', ')}`).toBe(true)
    expect(levels.has(0), '顶层行没有 0px').toBe(true)
    expect(levels.has(12), 'loop 块内的行没有 12px').toBe(true)
    // 显式点名：24 / 36 = 按 loopId 或 parentSeq 累加的缺陷复活
    expect(pads, '出现了 24px（缩进累加了）').not.toContain(24)
    expect(pads, '出现了 36px（缩进累加了）').not.toContain(36)
  })

  it('prompt-chaining（无 handoff）：没有 loop 块，所有行都在顶层 0px', async () => {
    const trace = await runScenario(scenario('prompt-chaining'), 'ok')
    const messages = trace.messages ?? []
    expect(messages.length, 'prompt-chaining 没有消息').toBeGreaterThan(0)

    const msg = await ssr(MsgPane, { messages, events: trace.events, hasRun: true, linkedSeq: null })

    expect(count(msg, 'data-loop-id'), '平面页误标了 loop 块').toBe(0)
    const pads = padsOf(msg)
    expect(pads, '平面页每行都该有内联 padding-left（0px）').toHaveLength(messages.length)
    expect(pads.every((v) => v === 0), `平面页出现了缩进：${pads.join(', ')}px`).toBe(true)
  })

  it('loop-interop：tool 行在块内再嵌一层（左边框块 + 标题行），但不产生第三档缩进', async () => {
    const trace = await runScenario(scenario('loop-interop'), 'ok')
    const messages = trace.messages ?? []
    const tools = messages.filter((m) => m.role === 'tool')
    expect(tools.length, 'loop-interop 没有 tool 消息，嵌套断言会空转').toBeGreaterThan(0)

    const msg = await ssr(MsgPane, { messages, events: trace.events, hasRun: true, linkedSeq: null })

    expect(msg, '没有 tool-block 嵌套').toContain('class="tool-block"')
    // 用该页真实工具名（fixture 不变，工具名来自 scenario 的 tools 声明）
    expect(msg, 'tool 标题行缺工具名').toContain('tool: check-dye-lot')
    const levels = levelsOf(msg)
    expect([...levels].every((v) => v === 0 || v === 12), `tool 嵌套多出了一档缩进：${[...levels].join(', ')}`).toBe(true)
    expect(padsOf(msg), '出现了 24px（tool 再嵌一层又加了缩进）').not.toContain(24)
  })
})

describe('C2b · ⑦ 联动高亮定时器（createLinkHighlight）', () => {
  it('set 后 2000ms 恰好回调一次；1999ms 时不回调', () => {
    vi.useFakeTimers()
    try {
      let clears = 0
      const link = createLinkHighlight(2000, () => (clears += 1))
      link.set()
      vi.advanceTimersByTime(1999)
      expect(clears, '不到 2000ms 就清了高亮').toBe(0)
      vi.advanceTimersByTime(1)
      expect(clears).toBe(1)
      vi.advanceTimersByTime(5000)
      expect(clears, '定时器没有在回调后失效').toBe(1)
      link.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('重复 set 只保留最后一次（重置计时器），只回调一次', () => {
    vi.useFakeTimers()
    try {
      let clears = 0
      const link = createLinkHighlight(2000, () => (clears += 1))
      link.set()
      vi.advanceTimersByTime(1500)
      link.set() // 再点一次：重置计时器
      vi.advanceTimersByTime(1999)
      expect(clears, '重置没生效（旧定时器还在跑）').toBe(0)
      vi.advanceTimersByTime(1)
      expect(clears).toBe(1)
      vi.advanceTimersByTime(4000)
      expect(clears, '两次 set 触发了两次回调').toBe(1)
      link.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('clear 立即取消；dispose 幂等且之后不抛错不回调', () => {
    vi.useFakeTimers()
    try {
      let clears = 0
      const link = createLinkHighlight(2000, () => (clears += 1))
      link.set()
      link.clear()
      vi.advanceTimersByTime(5000)
      expect(clears, 'clear 之后仍然回调了').toBe(0)

      link.set()
      link.dispose()
      link.dispose() // 幂等
      expect(() => vi.advanceTimersByTime(5000)).not.toThrow()
      expect(clears, 'dispose 之后仍然回调了').toBe(0)
      // dispose 之后再 set 也不该复活定时器
      expect(() => link.set()).not.toThrow()
      vi.advanceTimersByTime(5000)
      expect(clears).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('C2b · ⑧ 源码层：App.vue 真接线（只放 props，不再自己解析事件）', () => {
  it('两个视图组件从 App.vue 的 props 拿数据；组件内不解析事件流', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const REPO = new URL('..', import.meta.url).pathname
    const app = readFileSync(join(REPO, 'src/App.vue'), 'utf8')
    for (const name of ['ChatPane', 'MessagePane']) {
      expect(app, `App.vue 没有静态 import ${name}`).toMatch(new RegExp(`import ${name} from './components/${name}\\.vue'`))
      expect(app, `App.vue 模板里没有 <${name}`).toContain(`<${name}`)
    }
    // 数据同源：两份视图只吃 props，不在组件里再解析事件（不许二次请求、不许自拼消息）
    const chat = readFileSync(join(REPO, 'src/components/ChatPane.vue'), 'utf8')
    const msg = readFileSync(join(REPO, 'src/components/MessagePane.vue'), 'utf8')
    expect(chat, 'ChatPane 自己解析了事件流').not.toMatch(/from '\.\.\/runtime\/(?!schema)/)
    expect(msg, 'MessagePane 自己造消息（导入了 toMessages）').not.toMatch(/import\s*\{[^}]*\btoMessages\b/)
    expect(msg, 'MessagePane 自己序列化（copy 的唯一出口应是 copyPayload）').not.toContain('JSON.stringify(props.messages')
    // 反向断言的反面：唯一出口必须真的被调（只删掉自拼 JSON 而没接上 copyPayload 也算红）
    expect(msg, 'copy 没有走 copyPayload(props.messages)').toContain('copyPayload(props.messages)')
  })

  it('代码滚顶不空转：归零的是 code-stack 子树里真滚过的元素，而不是不可滚的 .code-stack 自身', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const REPO = new URL('..', import.meta.url).pathname
    const app = readFileSync(join(REPO, 'src/App.vue'), 'utf8')

    // 只看 scrollCodeTop 自己的函数体：断言必须落在「谁被赋 scrollTop」上，而不是全文里随便一串字
    const at = app.indexOf('function scrollCodeTop')
    expect(at, 'App.vue 里没有 scrollCodeTop').toBeGreaterThanOrEqual(0)
    const body = app.slice(at, app.indexOf('\n}', at))
    expect(body).toContain('codeStackRef.value')
    // 真滚动器在 CodePane 内部：扫子树，逐个把 scrollTop 归零
    expect(body, 'scrollCodeTop 没有扫 stack 子树里的滚动器').toMatch(/querySelectorAll<HTMLElement>\(/)
    expect(body, 'scrollCodeTop 没有给扫到的元素赋 scrollTop').toContain('el.scrollTop = 0')
    // 正向的「不是空转」判据：不再对 .code-stack 自身赋值（grid + overflow:hidden，赋了也永远是 0）
    expect(body, '仍在给 .code-stack 自身赋 scrollTop（死代码）').not.toMatch(/stack\.scrollTop\s*=/)

    // 入口 chunk 不许出现 CodeMirror 特征串（tests/ui-shell.test.ts 门 ② ）：
    // 所以这里按「谁滚过就清谁」扫子树，而不是写死 .cm-scroller 选择器
    expect(app, 'App.vue 写死了 CodeMirror 类名，入口 chunk 会被门 ② 判红').not.toMatch(/cm-(editor|scroller|content)/)
  })
})