// 门 1 · `schema:prompt-hash`（U11，docs/acceptance-gates.md §6.0.1 U11 的处置 + §1 的门 1 表）。
//
// U11 原文：「`llm.call` 没有内容标识，同输入判据只到『等长』」——
// 等长异文、同长重排、ReAct args 内容不可比都会被当成同一次调用，proxy 复放无法对齐。
//
// 本文件钉两件事，两件都必须是**会红的断言**：
//   ① 算法正确：自实现的 SHA-256 与 node:crypto 逐条相等（含多块、UTF-8 中文、emoji）。
//      —— 不比对就等于让门自己证明自己。
//   ② 契约成立（门 1 断言）：同一输入两次运行 → 指纹相等；改一个字符 → 必变；
//      而且「改一个字符」用**等长替换**构造，专门证明它比 promptChars 强（长度相同、指纹不同）。
//   ③ schema 真源：`promptHash` 进 events.schema.json 的 `llm.call` 必填字段，validate 会报缺。
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { execute } from '../src/runtime/core'
import { PROMPT_HASH_PREFIX, promptHash, sha256Hex } from '../src/runtime/hash'
import { createMockContext } from '../src/runtime/mock'
import { validate } from '../src/runtime/schema'
import raw from '../src/runtime/events.schema.json'

const nodeSha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

/** 跑一段「只调一次模型」的页面代码，返回事件流里的 llm.call。 */
async function callOnce(prompt: string) {
  const code = `export default async function run(ctx){ await ctx.llm(${JSON.stringify(prompt)}) }`
  return execute({ code, createContext: createMockContext })
}

describe('门 1 · schema:prompt-hash ① 算法：自实现 SHA-256 == node:crypto', () => {
  // 取这些长度是有讲究的：55/56 卡在 512 位块的补位边界，64 正好整块，1000 是多块循环。
  const VECTORS = [
    '',
    'abc',
    'a'.repeat(55),
    'a'.repeat(56),
    'a'.repeat(63),
    'a'.repeat(64),
    'a'.repeat(65),
    'x'.repeat(1000),
    '扩写：列出三个要点',
    '中文🙂emoji 混排',
  ]

  it('10 个向量逐条相等（含补位边界与多块）', () => {
    for (const v of VECTORS) {
      expect(sha256Hex(v), `向量长度 ${v.length}`).toBe(nodeSha(v))
    }
  })

  it('promptHash 形态：前缀 + 64 位小写十六进制，值 == sha256(UTF-8 输入)', () => {
    for (const v of VECTORS) {
      const h = promptHash(v)
      expect(h.startsWith(PROMPT_HASH_PREFIX), h).toBe(true)
      expect(h.slice(PROMPT_HASH_PREFIX.length)).toMatch(/^[0-9a-f]{64}$/)
      expect(h).toBe(`${PROMPT_HASH_PREFIX}${nodeSha(v)}`)
    }
  })

  it('已知答案：promptHash("abc") 钉死（防止「改算法后又自己证明自己」）', () => {
    expect(promptHash('abc')).toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('门 1 · schema:prompt-hash ② 契约：同输入相等、改一字必变（走真 execute）', () => {
  it('同一输入跑两次 → 指纹相等（确定性，不掺 now/seed）', async () => {
    const a = await callOnce('列出 3 个要点')
    const b = await callOnce('列出 3 个要点')
    const ha = a.events.find((e) => e.type === 'llm.call')?.promptHash
    const hb = b.events.find((e) => e.type === 'llm.call')?.promptHash
    expect(ha).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(hb).toBe(ha)
  })

  it('改一个字符（等长替换）→ 指纹必变；而 promptChars 相同（证明比长度强）', async () => {
    const a = await callOnce('列出 3 个要点')
    const b = await callOnce('列出 4 个要点') // 只改一个字符，长度不变
    const ea = a.events.find((e) => e.type === 'llm.call')
    const eb = b.events.find((e) => e.type === 'llm.call')
    expect(ea?.promptChars).toBe(eb?.promptChars) // 旧判据在这里看不出差别
    expect(ea?.promptHash).not.toBe(eb?.promptHash) // 新判据看得出
  })

  it('不同输入（长度不同）→ 指纹也不同（不退化成长度）', async () => {
    const a = await callOnce('列出 3 个要点')
    const b = await callOnce('列出 30 个要点')
    const ha = a.events.find((e) => e.type === 'llm.call')?.promptHash
    const hb = b.events.find((e) => e.type === 'llm.call')?.promptHash
    expect(ha).not.toBe(hb)
  })
})

describe('门 1 · schema:prompt-hash ③ schema 真源：promptHash 是 llm.call 的必填字段', () => {
  it('events.schema.json 的 llm.call 必填字段含 promptHash', () => {
    expect((raw.types as Record<string, string[]>)['llm.call']).toContain('promptHash')
  })

  it('validate 对缺 promptHash 的 llm.call 报 field-required（fail-closed）', async () => {
    // 手工造一条没有 promptHash 的 trace：字段缺失必须是红，而不是「旧事件流也能过」。
    const trace = await callOnce('列出 3 个要点')
    const stripped = {
      ...trace,
      events: trace.events.map((e) => (e.type === 'llm.call' ? { type: e.type, model: e.model, promptChars: e.promptChars } : e)),
    }
    expect(validate(trace)).toEqual([])
    expect(validate(stripped)).toContain('field-required:llm.call.promptHash')
  })

  it('全 16 页 ok/fail 两态的真事件流里，每条 llm.call 都带合法指纹', async () => {
    const { scenarios } = await import('../src/registry')
    const { runScenario } = await import('./helpers')
    let calls = 0
    for (const s of scenarios) {
      for (const tone of ['ok', 'fail'] as const) {
        const trace = await runScenario(s, tone)
        for (const e of trace.events.filter((x) => x.type === 'llm.call')) {
          calls += 1
          expect(e.promptHash, `${s.id}/${tone} 的 llm.call 缺合法 promptHash`).toMatch(/^sha256:[0-9a-f]{64}$/)
        }
      }
    }
    // 分母护栏：一页都没有 llm.call 时上面那句就是空转（「没跑过」不等于「守住了」）。
    expect(calls).toBeGreaterThan(10)
  })
})