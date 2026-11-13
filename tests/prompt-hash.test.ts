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

  it('全 20 页 ok/fail 两态的真事件流里，每条 llm.call 都带合法指纹', async () => {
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

// 门 1 · ④ 调用点钉死（G5）。
//
// 病：上面 ①②③ 测的都是**哈希函数**与两条短 prompt（差异在前 10 个字符内）。
// 把 src/runtime/mock.ts:50 的调用点从 `promptHash(prompt)` 改成 `promptHash(prompt.slice(0, 10))`，
// 既有用例全绿：短 prompt 不足 10 字符时两者等价，长 prompt 又没人拿「调用点实参」去比。
// 门于是守的是「函数没错」，不是「函数被正确调用」。
//
// 本档把 emit 时收到的 prompt **从 ctx.llm 的实参那一侧**抓下来（helpers.createCapturingContext），
// 再要求 event.promptHash === promptHash(整条 prompt) —— 调用点做了 slice/trim/拼接都会当场变红。
describe('门 1 · ④ 调用点钉死：event.promptHash 必须是整条 prompt 的哈希', () => {
  it('单条调用：调用点收到的 prompt == 原文，event.promptHash == promptHash(整条)', async () => {
    const { createCapturingContext } = await import('./helpers')
    const prompt = '列出 3 个要点：把这段教程拆成三步，并给出每步的验收标准'
    const prompts: string[] = []
    const code = `export default async function run(ctx){ await ctx.llm(${JSON.stringify(prompt)}) }`
    const trace = await execute({
      code,
      createContext: createCapturingContext((emit) => createMockContext(emit), prompts),
    })

    const calls = trace.events.filter((e) => e.type === 'llm.call')
    expect(calls).toHaveLength(1)
    // 调用点实参：没被截断、没被 trim（这条是「抓得到」的证据，否则下面的对比无从谈起）
    expect(prompts).toEqual([prompt])
    expect(calls[0].promptHash).toBe(promptHash(prompt))
    // 前提：这条 prompt 足够长，slice(0,10) 的变异会给出**不同**的哈希 ——
    // 否则「整条 vs 前缀」在这条用例上本来就分辨不出来（测试自身的有效性护栏）。
    expect(prompt.length).toBeGreaterThan(10)
    expect(promptHash(prompt)).not.toBe(promptHash(prompt.slice(0, 10)))
  })

  it('长 prompt 且差异落在第 10 字符之后 → 两个指纹必须不同（专治 promptHash(prompt.slice(0,10))）', async () => {
    const head = 'AAAAAAAAAA' // 前 10 个字符完全相同
    const a = `${head}${'甲'.repeat(20)}`
    const b = `${head}${'乙'.repeat(20)}`
    expect(a.length).toBeGreaterThanOrEqual(30)
    expect(b.length).toBeGreaterThanOrEqual(30)
    expect(a.slice(0, 10)).toBe(b.slice(0, 10)) // 前缀相同
    expect(a).not.toBe(b) // 整条不同
    // slice(0,10) 那种实现会把两条压成同一个指纹 —— 这一行是「变异真的会被这条抓住」的实证。
    expect(promptHash(a.slice(0, 10))).toBe(promptHash(b.slice(0, 10)))

    const ea = (await callOnce(a)).events.find((e) => e.type === 'llm.call')
    const eb = (await callOnce(b)).events.find((e) => e.type === 'llm.call')
    expect(ea?.promptHash).not.toBe(eb?.promptHash)
    // 且各自都等于整条的哈希（不是前缀的哈希）
    expect(ea?.promptHash).toBe(promptHash(a))
    expect(eb?.promptHash).toBe(promptHash(b))
    expect(ea?.promptHash).not.toBe(promptHash(a.slice(0, 10)))
    expect(eb?.promptHash).not.toBe(promptHash(b.slice(0, 10)))
  })

  it('真 20 页 × ok/fail：每条 llm.call 的 promptHash 都等于该次调用实参的哈希（按索引对齐）', async () => {
    const { scenarios } = await import('../src/registry')
    const { runScenarioCapturing } = await import('./helpers')
    let totalCalls = 0
    for (const s of scenarios) {
      for (const tone of ['ok', 'fail'] as const) {
        const { trace, prompts } = await runScenarioCapturing(s, tone)
        const calls = trace.events.filter((e) => e.type === 'llm.call')
        // 调用点数与捕获数必须一一对应，否则「按索引对齐」是假对齐
        expect(prompts.length, `${s.id}/${tone}：捕获 ${prompts.length} 条 prompt，事件里 ${calls.length} 条 llm.call`).toBe(
          calls.length,
        )
        calls.forEach((e, i) => {
          totalCalls += 1
          expect(e.promptChars, `${s.id}/${tone} 第 ${i} 次调用：promptChars 与调用点实参长度不符`).toBe(prompts[i].length)
          expect(e.promptHash, `${s.id}/${tone} 第 ${i} 次调用：promptHash 不是整条 prompt 的哈希`).toBe(promptHash(prompts[i]))
        })
      }
    }
    expect(totalCalls).toBeGreaterThan(10)
  })
})
