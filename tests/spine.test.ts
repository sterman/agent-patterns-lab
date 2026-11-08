// 门 1 + 门 5：不变量断言与确定性，跑在 node 里，不需要浏览器。
import { describe, expect, it } from 'vitest'
import { execute } from '../src/runtime/core'
import { createMockContext } from '../src/runtime/mock'
import { validate } from '../src/runtime/schema'
import { scenarios } from '../src/registry'
import { runScenario } from './helpers'

describe('runtime spine', () => {
  for (const s of scenarios) {
    it(`${s.id}: schema 不变量`, async () => {
      const trace = await runScenario(s)
      expect(validate(trace, trace.declared)).toEqual([])
      expect(trace.terminatedBy).toBe('completed')
    })

    it(`${s.id}: determinism:twice-equal-events`, async () => {
      const a = await runScenario(s, 'ok', { runId: 1 })
      const b = await runScenario(s, 'ok', { runId: 1 })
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
    // 上限语义：用户事件被 maxSteps 挡住，只允许多出三条 runtime 收尾
    // —— §1.1 的 guard.block{rule:'steps-over-max'} + error note + run.end。
    expect(trace.events.filter((e) => e.type === 'step').length).toBeLessThanOrEqual(10)
    expect(trace.events.length).toBeLessThanOrEqual(13)
    // 预算耗尽的类型化证据恰好一条（重复记账也是缺陷）
    expect(trace.events.filter((e) => e.type === 'guard.block' && e.rule === 'steps-over-max')).toHaveLength(1)
    // 两条预算不变量：证据在（§1.1）、步数没超（runtime 收尾不记进用户步数）。
    // 整份 validate 不判空：这里显式传了 maxSteps=10，`limit-override-rejected` 本来就会报（API 契约）。
    const fails = validate(trace, trace.declared)
    expect(fails).not.toContain('budget-exhaustion-typed')
    expect(fails).not.toContain('steps-under-max')
  })
})
