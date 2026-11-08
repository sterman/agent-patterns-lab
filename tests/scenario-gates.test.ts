// 门 2b：每页 ok / fail 两态。断言全是精确值 + 该页 marker，不用「不等于」。
import { describe, expect, it } from 'vitest'
import { execute } from '../src/runtime/core'
import { createMockContext } from '../src/runtime/mock'
import { validate } from '../src/runtime/schema'
import { scenarios } from '../src/registry'

const json = (trace: { events: unknown[] }) => JSON.stringify(trace.events)

describe('门 2b：scenario:fixture-marker（ok / fail 两态）', () => {
  for (const s of scenarios) {
    it(`${s.id} · ok 态：completed + 本页 marker`, async () => {
      const trace = await execute({ code: s.code, createContext: (emit) => createMockContext(emit, s.fixtures.ok) })
      expect(trace.terminatedBy).toBe(s.expect.ok.terminatedBy)
      expect(json(trace)).toContain(s.expect.ok.marker)
      expect(trace.events.some((e) => e.type === 'llm.result')).toBe(true)
      expect(trace.events.every((e) => e.cost_measured !== true)).toBe(true)
    })

    it(`${s.id} · fail 态：精确 terminatedBy + 本页 fail marker`, async () => {
      const trace = await execute({ code: s.code, createContext: (emit) => createMockContext(emit, s.fixtures.fail) })
      expect(trace.terminatedBy).toBe(s.expect.fail.terminatedBy)
      expect(json(trace)).toContain(s.expect.fail.marker)
    })

    it(`${s.id} · ok 态不调用未声明工具，且没有绕过 step 上限`, async () => {
      const trace = await execute({ code: s.code, createContext: (emit) => createMockContext(emit, s.fixtures.ok) })
      expect(validate(trace, trace.declared)).toEqual([])
    })

    it(`${s.id} · fixture 表不是兜底：ok fixture 未命中本页时必须有专属输出`, async () => {
      const trace = await execute({ code: s.code, createContext: (emit) => createMockContext(emit, s.fixtures.ok) })
      expect(json(trace)).not.toContain('回应：')
    })
  }
})

describe('步骤上限：比的是 trace 里的实际 limit，不是常量', () => {
  const code = `export default async function run(ctx){ for(;;){ ctx.emit({type:'step',name:'x'}) } }`

  it('默认 limit=40：事件被挡住', async () => {
    const trace = await execute({ code, createContext: createMockContext })
    expect(trace.terminatedBy).toBe('error')
    expect(trace.limit).toBe(40)
    expect(trace.events.length).toBeLessThanOrEqual(42)
  })

  it('limit-not-overridden：页面把上限调大就要红', async () => {
    const trace = await execute({ code: `export default async function run(ctx){ ctx.emit({type:'step',name:'a'}) }`, createContext: createMockContext, maxSteps: 400 })
    expect(validate(trace)).toContain('limit-not-overridden:400')
  })
})
