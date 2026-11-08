// 门 1 + 门 5：不变量断言与确定性，跑在 node 里，不需要浏览器。
import { describe, expect, it } from 'vitest'
import { execute } from '../src/runtime/core'
import { createMockContext } from '../src/runtime/mock'
import { validate } from '../src/runtime/schema'
import { scenarios } from '../src/registry'

describe('runtime spine', () => {
  for (const s of scenarios) {
    it(`${s.id}: schema 不变量`, async () => {
      const trace = await execute({ code: s.code, createContext: createMockContext })
      expect(validate(trace, [])).toEqual([])
      expect(trace.terminatedBy).toBe('completed')
    })

    it(`${s.id}: determinism:twice-equal-events`, async () => {
      const a = await execute({ code: s.code, runId: 1, createContext: createMockContext })
      const b = await execute({ code: s.code, runId: 1, createContext: createMockContext })
      expect(b.events).toEqual(a.events)
    })
  }

  it('schema: 能抓出违约事件流', async () => {
    const trace = {
      runId: 1,
      terminatedBy: 'error' as const,
      events: [
        { type: 'step', name: 'x' },
        { type: 'handoff', from: 'a', to: 'ghost' },
        { type: 'telemetry' },
        { type: 'run.end', terminatedBy: 'exploded' },
      ],
    }
    const fails = validate(trace, ['a'])
    expect(fails).toContain('types-in-whitelist:telemetry')
    expect(fails).toContain('first-start-last-end:head')
    expect(fails).toContain('terminated-by-enum')
    expect(fails).toContain('handoff-target-exists:ghost')
  })

  it('sandbox: 语法错误不抛出，收敛为 error 终止', async () => {
    const trace = await execute({ code: 'export default async function run(ctx) { const = }', createContext: createMockContext })
    expect(trace.terminatedBy).toBe('error')
    expect(validate(trace, [])).toEqual([])
  })

  it('sandbox: 步数上限生效', async () => {
    const code = `export default async function run(ctx){ for(;;){ ctx.emit({type:'step',name:'x'}) } }`
    const trace = await execute({ code, createContext: createMockContext, maxSteps: 10 })
    expect(trace.terminatedBy).toBe('error')
    // 上限语义：事件总数被 maxSteps 挡住，只允许多出 run.end / 错误 note 两条收尾
    expect(trace.events.length).toBeLessThanOrEqual(12)
  })
})
