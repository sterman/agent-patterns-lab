// 门 2b：每页 ok / fail 两态。断言全是精确值 + 该页 marker，不用「不等于」。
// fail 态也走契约校验：坏得对，也是契约的一部分。
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { execute } from '../src/runtime/core'
import { costRatio } from '../src/runtime/cost'
import { FALLBACK_MARKER, createMockContext } from '../src/runtime/mock'
import { validate, type Ev } from '../src/runtime/schema'
import { scenarios } from '../src/registry'

const json = (trace: { events: unknown[] }) => JSON.stringify(trace.events)
const hasNote = (events: Ev[], needle: string) => events.some((e) => e.type === 'note' && String(e.text).includes(needle))

describe('门 2b：scenario:fixture-marker（ok / fail 两态）', () => {
  for (const s of scenarios) {
    it(`${s.id} · ok 态：completed + 本页 marker + 契约干净`, async () => {
      const trace = await execute({ code: s.code, createContext: (emit) => createMockContext(emit, s.fixtures.ok) })
      expect(trace.terminatedBy).toBe(s.expect.ok.terminatedBy)
      expect(json(trace)).toContain(s.expect.ok.marker)
      expect(validate(trace, trace.declared)).toEqual([])
      expect(hasNote(trace.events, FALLBACK_MARKER)).toBe(false)
      expect(trace.events.every((e) => e.cost_measured !== true)).toBe(true)
    })

    it(`${s.id} · fail 态：精确 terminatedBy + 本页 fail marker + 契约干净（坏得对）`, async () => {
      const trace = await execute({ code: s.code, createContext: (emit) => createMockContext(emit, s.fixtures.fail) })
      expect(trace.terminatedBy).toBe(s.expect.fail.terminatedBy)
      expect(json(trace)).toContain(s.expect.fail.marker)
      // 异常路径最容易随手 emit 一个没进白名单的类型
      expect(validate(trace, trace.declared)).toEqual([])
      expect(hasNote(trace.events, FALLBACK_MARKER)).toBe(false)
    })
  }
})

describe('scenario:no-maxsteps-in-source —— 页面源码里不许出现 maxSteps（静态门）', () => {
  const root = join(process.cwd(), 'src/scenarios')
  const files = readdirSync(root, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.ts') && !f.includes('fixtures'))

  it(`扫了 ${files.length} 个页面源码文件`, () => {
    expect(files.length).toBeGreaterThan(0)
    const offenders = files.filter((f) => /\bmaxSteps\b/.test(readFileSync(join(root, f), 'utf8')))
    expect(offenders).toEqual([])
  })
})

describe('成本口径：唯一实现 + 金值，不靠测试自己复算', () => {
  const crafted: Ev[] = [
    { type: 'llm.call', model: 'mock', promptChars: 10 },
    { type: 'llm.result', model: 'mock', outputChars: 5, cost_measured: false },
    { type: 'llm.call', model: 'mock', promptChars: 20 },
    { type: 'llm.result', model: 'mock', outputChars: 10, cost_measured: false },
  ]

  it('charRatio：总字符 / 单次基线，一位小数', () => {
    expect(costRatio(crafted)).toEqual({ calls: 2, promptChars: 30, outputChars: 15, charRatio: 3 })
  })

  it('分母钉死为第一次调用：多算一轮基线不变，分子才变', () => {
    const more = [...crafted, { type: 'llm.call', model: 'mock', promptChars: 20 }, { type: 'llm.result', model: 'mock', outputChars: 10, cost_measured: false }]
    const snap = costRatio(more)
    expect(snap.charRatio).toBe(5) // 75/15，分母仍是第一次调用
    expect(snap.promptChars).toBe(50)
  })

  it('页面上的倍数必须能由事件流重算（本页 ok 态金值）', async () => {
    const s = scenarios[0]
    const trace = await execute({ code: s.code, createContext: (emit) => createMockContext(emit, s.fixtures.ok) })
    // 金值手算：4 次调用，prompt 8+5+5+5=23，output 8+8+8+8=32，基线 8+8=16 → 55/16=3.4
    expect(costRatio(trace.events)).toEqual({ calls: 4, promptChars: 23, outputChars: 32, charRatio: 3.4 })
  })
})
