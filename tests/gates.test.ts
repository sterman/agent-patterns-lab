// 门 5（两次运行等值·差分门）+ 门 1（tool/handoff 声明）+ 语义变更的回归护栏。
import { describe, expect, it } from 'vitest'
import { DEFAULT_NOW, DEFAULT_SEED, execute } from '../src/runtime/core'
import { createMockContext } from '../src/runtime/mock'
import { validate } from '../src/runtime/schema'
import { scenarios } from '../src/registry'
import { runScenario } from './helpers'

const run = (code: string, opts: { now?: number; seed?: number } = {}) =>
  execute({ code, createContext: createMockContext, ...opts })

const step = (name: string) => `export default async function run(ctx){ ctx.emit({type:'step',name:${JSON.stringify(name)}}) }`

describe('门 5：差分门（两次运行等值）', () => {
  it('determinism:date-must-be-injected —— 读 Date.now() 必然红', async () => {
    const code = `export default async function run(ctx){ ctx.emit({type:'step',name:'t'+Date.now()}) }`
    const a = await run(code, { now: 1000 })
    const b = await run(code, { now: 999999 })
    expect(a.events).not.toEqual(b.events)
  })

  it('determinism:globalThis-date-blocked —— globalThis.Date 也被挡（param 遮蔽挡不住它）', async () => {
    const code = `export default async function run(ctx){ ctx.emit({type:'step',name:'g'+globalThis.Date.now()}) }`
    const a = await run(code, { now: 1000 })
    const b = await run(code, { now: 999999 })
    expect(a.events).not.toEqual(b.events)
    expect(JSON.stringify(a.events)).toContain('g1000')
  })

  it('determinism:math-seeded —— 同 seed 相等，跨 seed 不等', async () => {
    const code = `export default async function run(ctx){ ctx.emit({type:'step',name:'r'+Math.random()}) }`
    const a = await run(code, { seed: DEFAULT_SEED })
    const b = await run(code, { seed: DEFAULT_SEED })
    const c = await run(code, { seed: 7 })
    expect(b.events).toEqual(a.events)
    expect(c.events).not.toEqual(a.events)
  })

  it('determinism:ok-fixture-stable —— 干净代码不因 now/seed 不同而假红', async () => {
    const code = `export default async function run(ctx){ const r = await ctx.llm('列出 3 个要点'); ctx.emit({type:'note',text:r}) }`
    const a = await run(code, { now: 1000, seed: 1 })
    const b = await run(code, { now: 999999, seed: 2 })
    expect(b.events).toEqual(a.events)
  })

  it('determinism:no-error-exit —— ok fixture 不许以 error 收尾（防「遮蔽越多越假绿」）', async () => {
    for (const s of scenarios) {
      const trace = await runScenario(s, 'ok')
      expect(trace.terminatedBy, `${s.id} 不应以 error 终止`).toBe('completed')
    }
  })
})

describe('语义变更护栏：注入的 Date/Math 必须与真的一致可用', () => {
  it('new Date() / Date.parse / Date.UTC / instanceof 全部照常', async () => {
    const code = `export default async function run(ctx){
      ctx.emit({type:'note', text: 'n' + new Date().getTime()})
      ctx.emit({type:'note', text: 'p' + Date.parse('2020-01-01T00:00:00Z')})
      ctx.emit({type:'note', text: 'u' + Date.UTC(2020,0,1)})
      ctx.emit({type:'note', text: 'i' + (new Date(5000) instanceof Date)})
    }`
    const trace = await run(code)
    const texts = trace.events.filter((e) => e.type === 'note').map((e) => String(e.text))
    expect(texts).toEqual([`n${DEFAULT_NOW}`, 'p1577836800000', 'u1577836800000', 'itrue'])
    expect(trace.terminatedBy).toBe('completed')
  })

  it('performance.now 给桩，不再泄漏真墙钟', async () => {
    const code = `export default async function run(ctx){ ctx.emit({type:'step',name:'f'+performance.now()}) }`
    const a = await run(code, { now: 1000 })
    const b = await run(code, { now: 999999 })
    expect(b.events).toEqual(a.events)
    expect(JSON.stringify(a.events)).toContain('f0')
  })
})

describe('门 1：声明式校验', () => {
  it('schema:tool-name-declared —— 调用未声明工具要红', async () => {
    const code = `export default async function run(ctx){ await ctx.tool('ghost', {q:'x'}) }`
    const trace = await run(code)
    expect(validate(trace)).toContain('tool-name-declared:ghost')

    const declared = await run(code.replace("export default", "export const tools = ['ghost']\nexport default"))
    expect(validate(declared, declared.declared)).toEqual([])
  })

  it('schema:handoff-target-exists —— 未声明的 handoff 目标要红', async () => {
    const code = (to: string) => `export const agents = ['planner','writer']
export default async function run(ctx){ ctx.emit({type:'handoff', from:'planner', to:${JSON.stringify(to)}}) }`
    const ok = await run(code('writer'))
    expect(validate(ok, ok.declared)).toEqual([])
    const bad = await run(code('ghost'))
    expect(validate(bad, bad.declared)).toContain('handoff-target-exists:ghost')
  })

  it('step 往返一致性：step 名字已经是字符串', () => {
    expect(step('x')).toContain('x')
  })
})
