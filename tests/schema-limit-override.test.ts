// 门 1 · `schema:limit-override` 的可红用例（G1）。
//
// 病：src/runtime/schema.ts:71 判 `trace.limit !== MAX_STEPS` → `limit-override-rejected:<limit>`，
// 但在此之前**没有任何用例会因这条变红** —— 把那行删掉，整套测试照样全绿。
// 一条永远为空的断言等于没有断言（门看着绿，什么也没守）。
//
// 本文件把三个方向都钉上：
//   ① 正向：调用方真的传了 maxSteps=10 → execute 把它写回 trace.limit，validate 必须报红；
//   ② 手工 trace：不经过 execute 也必须报红（判据在 validate 里，不在 execute 里）；
//   ③ 负向对照：默认上限 / limit 缺省 → 一条 limit-override 都不许报（防「无脑加严」：
//      把这条改成永真，① 会绿、③ 会红，两个方向一起才夹住判据）；
//   ④ MAX_STEPS 必须来自 events.schema.json（不是代码里另抄的 40）。
import { describe, expect, it } from 'vitest'
import { execute } from '../src/runtime/core'
import { createMockContext } from '../src/runtime/mock'
import { MAX_STEPS, validate, type Trace } from '../src/runtime/schema'
import raw from '../src/runtime/events.schema.json'

// 只发两条事件（llm.call + llm.result）的页面：远低于任何上限，跑得完，terminatedBy=completed。
const ONE_CALL = `export default async function run(ctx){ await ctx.llm('列出 3 个要点') }`
const PREFIX = 'limit-override-rejected'

const overrides = (fails: string[]) => fails.filter((f) => f.startsWith(PREFIX))

describe('门 1 · limit-override ① 正向：execute 真的收到非默认 maxSteps → validate 必红', () => {
  it('execute({ maxSteps: 10 }) 的 trace：limit 写回 10，且违规清单里正好是 limit-override-rejected:10', async () => {
    const trace = await execute({ code: ONE_CALL, createContext: createMockContext, maxSteps: 10 })
    // 前提：这条 trace 是「跑完了的」而不是被上限截断的 —— 否则红可能来自别的判据。
    expect(trace.limit).toBe(10)
    expect(trace.terminatedBy).toBe('completed')
    expect(trace.events.filter((e) => e.type === 'llm.call')).toHaveLength(1)

    const fails = validate(trace)
    // 精确断言：这一条是**唯一**的违规 —— 别的判据替它红，等于没测到它。
    expect(fails, `validate 的违规清单：${JSON.stringify(fails)}`).toEqual([`${PREFIX}:10`])
  })
})

describe('门 1 · limit-override ② 手工 trace：判据在 validate 里，不依赖 execute', () => {
  it('{ runId: 1, limit: 10, events: [run.start, run.end] } → 精确含 limit-override-rejected:10', () => {
    // events.schema.json：run.start 必填 runId，run.end 必填 terminatedBy；
    // validate 另有 first-start-last-end，所以首尾顺序必须是 start → end。
    const trace: Trace = {
      runId: 1,
      limit: 10,
      events: [
        { type: 'run.start', runId: 1 },
        { type: 'run.end', terminatedBy: 'completed' },
      ],
      terminatedBy: 'completed',
    }
    const fails = validate(trace)
    expect(fails, `validate 的违规清单：${JSON.stringify(fails)}`).toEqual([`${PREFIX}:10`])
  })

  it('limit 越过上限到别的值也报（报的是实际值，不是常量）：maxSteps=41 → limit-override-rejected:41', () => {
    // 反向也守：把判据写成 `limit > MAX_STEPS` 才报，就会漏掉「调小上限」这一类 —— 这条是那一侧的钉子。
    const trace: Trace = {
      runId: 1,
      limit: MAX_STEPS + 1,
      events: [
        { type: 'run.start', runId: 1 },
        { type: 'run.end', terminatedBy: 'completed' },
      ],
      terminatedBy: 'completed',
    }
    expect(validate(trace)).toEqual([`${PREFIX}:${MAX_STEPS + 1}`])
  })
})

describe('门 1 · limit-override ③ 负向对照：默认上限与 limit 缺省都不许报', () => {
  it('execute 不传 maxSteps → trace.limit === MAX_STEPS，违规清单为空', async () => {
    const trace = await execute({ code: ONE_CALL, createContext: createMockContext })
    expect(trace.limit).toBe(MAX_STEPS)
    const fails = validate(trace)
    expect(overrides(fails), `不该出现的 limit-override：${JSON.stringify(overrides(fails))}`).toEqual([])
    expect(fails).toEqual([])
  })

  it('limit 显式为 undefined → 同样一条 limit-override 都不报（缺省 ≠ 覆盖）', async () => {
    const trace = await execute({ code: ONE_CALL, createContext: createMockContext })
    const withoutLimit: Trace = { ...trace, limit: undefined }
    expect(overrides(validate(withoutLimit))).toEqual([])
    expect(validate(withoutLimit)).toEqual([])
  })

  it('limit === MAX_STEPS（手工写全）→ 不报（只有「非默认」才红）', () => {
    const trace: Trace = {
      runId: 1,
      limit: MAX_STEPS,
      events: [
        { type: 'run.start', runId: 1 },
        { type: 'run.end', terminatedBy: 'completed' },
      ],
      terminatedBy: 'completed',
    }
    expect(validate(trace)).toEqual([])
  })
})

describe('门 1 · limit-override ④ 真源：MAX_STEPS 来自 events.schema.json', () => {
  it('MAX_STEPS === raw.maxSteps（不是代码里硬编码的副本）', () => {
    expect(MAX_STEPS).toBe(raw.maxSteps)
    // 顺带钉住真源本身：真源被改成别的值时，上面那条跟着动 —— 说明比的是同一份数据，不是两个常量互相比。
    expect(typeof raw.maxSteps).toBe('number')
    expect(raw.maxSteps).toBeGreaterThan(0)
  })
})