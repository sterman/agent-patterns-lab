// 门 2（docs/acceptance-gates.md §2）：快照钉死，不许 `-u`。
//
// 快照只证明「没变」，不证明「对」—— 对错由门 1 / 门 2b 守（§2 原文：必须配门 1）。
// 这里钉两类东西：
//   1. 每页 doc.md 原文：页面文案一字未改。改文案 = 必须显式改 .snap 并进 PR 审，
//      不能靠「跑一遍就绿」把改动消化掉（这正是本门代价，卡里标注 Risk=2 就是它）。
//   2. 沙箱注入物：`performance.timeOrigin` / `Date` / `Math.random` 属「跨机器常量」——
//      进程内稳定，差分门（§5）永远看不见，只有换机器跑同一份 .snap 才会红。
//      §2 给了前提：**该值必须被 emit 进事件流**，没被 emit 的没人知道。所以这里用一个探针页
//      把这些值 emit 出来再快照；探针页不碰任何业务语义，只读 runtime 的「常量供给」。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_NOW, DEFAULT_SEED, execute } from '../src/runtime/core'
import type { Msg } from '../src/runtime/schema'
import { scenarios } from '../src/registry'
import { runScenario } from './helpers'

const SNAPSHOT_FILE = join(import.meta.dirname, '__snapshots__', 'snapshot.test.ts.snap')
const DOC_SUITE = '门 2 · 页面文案快照（doc.md 原文）'
const ENV_SUITE = '门 2 · 沙箱注入物（跨机器常量）'
const ENV_CASE = '默认 now/seed：Date / performance / Math.random'
const MSG_SUITE = '门 2 · 消息域结构（每页 messages 摘要）'

describe(DOC_SUITE, () => {
  for (const s of scenarios) {
    it(`${s.id} doc.md`, () => {
      expect(s.doc).toMatchSnapshot()
    })
  }
})

// 消息域（v6 C2a）：只钉**结构**（角色 / 序号 / 事件下标 / 父指针 / content 是否非空 / 工具调用数），
// 不钉正文 —— 正文是 prompt 与 fixture 的产物，C5 文案改写会成批改它；门 2 在这里守的是
// 「消息数组的形状没被悄悄改掉」（少一条、角色错位、互链断掉），那是双视角面板的地基。
// v6 C2c 追加两列：agent / loopId —— 归属是写入侧注入的，它漂了版面就会把消息归错 loop。
// 2026-11-23（K9 补账 D2）：`content.length`（精确字符数）→ `content ? 'y' : 'n'`（非空标记）。
// 钉字符数等于把「文案多一个字」也算成结构变化：给 fixture 文案加一个字符就红，而形状完全没变。
// 门 2 要守的是形状，长度不是形状 —— 只留「非空」这一位（空消息才是结构异常）。
const digest = (messages: Msg[]) =>
  messages.map(
    (m) =>
      `${m.seq}|${m.role}|${m.eventIndex}|${m.parentSeq ?? '-'}|${m.content ? 'y' : 'n'}|${m.tool_calls?.length ?? 0}|${
        m.tool_call_id ?? '-'
      }|${m.name ?? '-'}|${m.agent ?? '-'}|${m.loopId ?? '-'}`,
  )

describe(MSG_SUITE, () => {
  for (const s of scenarios) {
    it(`${s.id} messages`, async () => {
      const trace = await runScenario(s, 'ok')
      expect(digest(trace.messages ?? [])).toMatchSnapshot()
    })
  }
})

// 探针页：读注入物 → 一条 note。故意只用 Date / performance / Math.random，
// 这三样正是「进程内稳定、换机器才会红」的那类值（§2）。
const PROBE = `export default async function run(ctx) {
  ctx.emit({ type: 'note', text: JSON.stringify({
    dateNow: Date.now(),
    newDate: new Date().toISOString(),
    dateParse: Date.parse('2020-01-01T00:00:00.000Z'),
    timeOrigin: performance.timeOrigin,
    perfNow: performance.now(),
    randoms: [Math.random(), Math.random(), Math.random()],
  }) })
}`

const runProbe = (extra: { now?: number; seed?: number } = {}) =>
  execute({ code: PROBE, createContext: (emit) => ({ emit }), ...extra })

describe(ENV_SUITE, () => {
  it(ENV_CASE, async () => {
    const trace = await runProbe()
    const note = trace.events.find((e) => e.type === 'note')
    expect(note, '探针没有 emit 出注入物，快照会钉住一个空值').toBeDefined()
    expect(trace.terminatedBy).toBe('completed')
    // 一次快照同时钉住「值」与「run 骨架」：limit/runId 也是跨版本会漂的常量。
    expect({
      probe: String(note?.text),
      runId: trace.runId,
      limit: trace.limit,
      terminatedBy: trace.terminatedBy,
      defaults: { now: DEFAULT_NOW, seed: DEFAULT_SEED },
    }).toMatchSnapshot()
  })
})

// 快照自身的不变量：.snap 入库、有内容、没有孤立快照。
// 孤立快照 = 断言被删/改名后仍留在文件里的旧值，它会让「全绿」变成一句空话
//（vitest 在 update:'none' 时也会报 unchecked，这里再显式钉一次，红了能指名道姓）。
describe('门 2 · snapshot:no-obsolete（无孤立快照）', () => {
  it('.snap 入库且每条快照都有对应断言', () => {
    expect(existsSync(SNAPSHOT_FILE), `.snap 必须入库：${SNAPSHOT_FILE}`).toBe(true)
    const keys = [...readFileSync(SNAPSHOT_FILE, 'utf8').matchAll(/^exports\[`(.+?)`\] = /gm)].map((m) => m[1])
    expect(keys.length, '.snap 为空 = 门 2 没有内容可守').toBeGreaterThan(0)
    const expected = [
      ...scenarios.map((s) => `${DOC_SUITE} > ${s.id} doc.md 1`),
      ...scenarios.map((s) => `${MSG_SUITE} > ${s.id} messages 1`),
      `${ENV_SUITE} > ${ENV_CASE} 1`,
    ]
    expect([...keys].sort()).toEqual([...expected].sort())
  })
})