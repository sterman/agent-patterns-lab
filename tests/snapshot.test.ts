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
import { scenarios } from '../src/registry'

const SNAPSHOT_FILE = join(import.meta.dirname, '__snapshots__', 'snapshot.test.ts.snap')
const DOC_SUITE = '门 2 · 页面文案快照（doc.md 原文）'
const ENV_SUITE = '门 2 · 沙箱注入物（跨机器常量）'
const ENV_CASE = '默认 now/seed：Date / performance / Math.random'

describe(DOC_SUITE, () => {
  for (const s of scenarios) {
    it(`${s.id} doc.md`, () => {
      expect(s.doc).toMatchSnapshot()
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
      `${ENV_SUITE} > ${ENV_CASE} 1`,
    ]
    expect([...keys].sort()).toEqual([...expected].sort())
  })
})