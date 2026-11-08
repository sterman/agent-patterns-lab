// 尾巴三条的机器判据自测：U3（`oneshot` 基线 = 有基线才准报倍数）、U5（`injected_globals` 必须
// 等于页面源码实际用到的注入源）。第三条 U13（页 13 的 silent 侧）的判据在门 6 的既有 A6/A4 上
// （`fail-fixtures.json` 的 silent 条目 + `tests/scenario-gates.test.ts` 的 silent 金值），本文件不重复。
//
// 四类必须证明的事：
//   1. 绿基线：真实 16 页全量跑仍是 EXIT=0（新规则没有误伤现状）。
//   2. 判据本身能红：每条规则各有一条真红用例，且违规码与定位正确。
//   3. 信号不是自证：U5 的信号来自页面源码 token，U3 的基线来自 fixtures.ts —— 都由 CLI 端到端证明。
//   4. 变异可红：临时 doc「去基线却仍写倍数」「用 Math 却声明 []」→ EXIT=1。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkCostBaseline, splitBody } from '../scripts/lib/cost-baseline.mjs'
import { checkInjectedGlobals, detectInjectedGlobals } from '../scripts/lib/injected-globals.mjs'
import { parseFrontMatter, verifyDoc } from '../scripts/verify-docs.mjs'
import { scenarios } from '../src/registry'
import { gateSpawn } from './helpers/gate-spawn'

const REPO = resolve(import.meta.dirname, '..')
const SCRIPT = join(REPO, 'scripts/verify-docs.mjs')
const tmp = mkdtempSync(join(tmpdir(), 'gate6-tail-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))
const writeTmp = (name: string, text: string) => {
  const p = join(tmp, name)
  writeFileSync(p, text)
  return p
}
// 30s 上限 + [gate-diag] 诊断在 helper 里（t_b9e695c3），这里只管传参。
const cli = (...args: string[]) => gateSpawn(args, { script: SCRIPT })

// ── U5：注入源信号 ────────────────────────────────────────────────────────────

describe('U5 · 注入源从页面源码取（词法器，不是正则）', () => {
  it('真实 16 页源码当前都没引用注入源（与各处 injected_globals: [] 一致）', () => {
    for (const s of scenarios) {
      const r = detectInjectedGlobals(s.code)
      expect(r.sources, `页 ${s.id} 的源码引用了注入源：${JSON.stringify(r.hits)}（要么改源码，要么改 doc 的 injected_globals）`).toEqual([])
    }
  })

  it('三种注入源都能识别，并给出行号', () => {
    const src = ['const a = 1', 'const d = new Date()', 'const m = Math.random()', 'const p = performance.now()'].join('\n')
    const r = detectInjectedGlobals(src)
    expect(r.sources).toEqual(['Date', 'Math', 'performance'])
    expect(r.hits).toEqual([
      { name: 'Date', line: 2 },
      { name: 'Math', line: 3 },
      { name: 'performance', line: 4 },
    ])
  })

  it('globalThis.Date / globalThis.performance 同样算（遮蔽窗口里 globalThis 也被换名）', () => {
    expect(detectInjectedGlobals('const t = globalThis.performance.timeOrigin').sources).toEqual(['performance'])
    expect(detectInjectedGlobals('const n = globalThis.Date.now()').sources).toEqual(['Date'])
  })

  it('文案/注释/模板串/对象键/属性访问/类型位置都不算引用', () => {
    const cases: Record<string, string> = {
      '行注释': '// Math.random 很危险\nconst a = 1',
      '块注释': '/* new Date() */\nconst a = 1',
      '字符串': 'const s = "Math.random and new Date()"',
      '模板串': 'const s = `Date ${1} Math`',
      '对象键': 'const k = { Date: 1, Math: 2, performance: 3 }',
      '别人的属性': 'const x = foo.Date + bar.performance',
      '类型位置': 'let d: Date\nlet p: performance',
    }
    for (const [label, src] of Object.entries(cases)) {
      expect(detectInjectedGlobals(src).sources, `${label} 不该被当成注入源引用`).toEqual([])
    }
  })

  it('checkInjectedGlobals：少写 / 多写 / 闭集外写法 / 重复各有一码', () => {
    const usesMath = 'const r = Math.random()\n'
    const miss = checkInjectedGlobals({ declared: [], source: usesMath, file: 'a/doc.md', sourceFile: 'a/scenario.ts' })
    expect(miss.map((v) => v.code)).toEqual(['injected.missing'])
    expect(miss[0].field).toBe('injected_globals')
    expect(miss[0].message).toContain('a/scenario.ts:1')

    const extra = checkInjectedGlobals({ declared: ['Math', 'Date'], source: usesMath, file: 'a/doc.md', sourceFile: 'a/scenario.ts' })
    expect(extra.map((v) => v.code)).toEqual(['injected.orphan'])
    // 少写与多写同时出现时两条都要报（差集两个方向各有一条，不互相抵消）。
    const both = checkInjectedGlobals({ declared: ['Date'], source: usesMath, file: 'a/doc.md', sourceFile: 'a/scenario.ts' })
    expect(both.map((v) => v.code)).toEqual(['injected.missing', 'injected.orphan'])

    const fine = checkInjectedGlobals({ declared: ['Math'], source: usesMath, file: 'a/doc.md', sourceFile: 'a/scenario.ts' })
    expect(fine).toEqual([])

    const unknownName = checkInjectedGlobals({ declared: ['Math.random'], source: usesMath, file: 'a/doc.md', sourceFile: 'a/scenario.ts' })
    // 两个事实各报一条：写法不在闭集（value.invalid）+ 闭集里的 Math 因此没被声明（injected.missing）。
    expect(unknownName.map((v) => v.code)).toEqual(['value.invalid', 'injected.missing'])
    expect(unknownName[0].message).toContain('Math.random')

    const dup = checkInjectedGlobals({ declared: ['Math', 'Math'], source: usesMath, file: 'a/doc.md', sourceFile: 'a/scenario.ts' })
    expect(dup.map((v) => v.code)).toEqual(['value.invalid'])
  })

  it('读不懂源码 → injected.parse（fail-closed，不把解析失败当「没用到」）', () => {
    const r = checkInjectedGlobals({ declared: [], source: 'export default async function (', file: 'a/doc.md', sourceFile: 'a/scenario.ts' })
    expect(r.map((v) => v.code)).toEqual(['injected.parse'])
  })
})

// ── U3：oneshot 基线 ─────────────────────────────────────────────────────────

const COST_DOC = (costLines: string, body = '正文') =>
  `---\ntitle: 测试页\nverified: null\nfails_when: [hidden_branch_dependency]\nfail_kind: mechanism\ninjected_globals: []\ncost:\n${costLines}\nsources:\n  - url: https://example.com/a\n    kind: official\n    assert: ["x"]\ntools: []\n---\n${body}\n`

const BASE_COST = '  unit: char-ratio\n  measured: false\n  range: [3.4, 5.9]\n  source: mock-fixtures\n'
const withOneshot = (p: number, o: number) => `${BASE_COST}  oneshot:\n    promptChars: ${p}\n    outputChars: ${o}\n`
const TONES_17_100 = { ok: true as const, tones: [{ tone: 'failSilent', promptChars: 17, outputChars: 100 }, { tone: 'ok', promptChars: 17, outputChars: 100 }] }

// 与 CLI 同一条解析路径：front-matter 由 verify-docs 自己解析（不在测试里复制一份 YAML 语义）。
const check = (opts: { costLines: string; body?: string; fixtureOneshots?: unknown }) => {
  const text = COST_DOC(opts.costLines, opts.body)
  const { data } = parseFrontMatter(text)
  return checkCostBaseline({
    cost: (data as { cost?: unknown } | null)?.cost,
    text,
    file: 'a/doc.md',
    fixtureOneshots: (opts.fixtureOneshots ?? null) as never,
  })
}

describe('U3 · cost.oneshot 形状', () => {
  it('cost 的键是闭集：拼错的 oneShot → schema.unknown（不是静默忽略）', () => {
    const r = verifyDoc({ text: COST_DOC(`${BASE_COST}  oneShot:\n    promptChars: 1\n    outputChars: 1\n`), vocab: ['hidden_branch_dependency'], now: null })
    expect(r.violations.map((v) => v.code)).toContain('schema.unknown')
    expect(r.violations.map((v) => v.field)).toContain('cost.oneShot')
  })

  it('非映射 / 负数 / 字符和为 0 / 多余键 各有一码', () => {
    const bad = (lines: string) => check({ costLines: lines }).map((v) => v.code)
    expect(bad(`${BASE_COST}  oneshot: 117\n`)).toEqual(['schema.invalid'])
    expect(bad(`${BASE_COST}  oneshot:\n    promptChars: -1\n    outputChars: 100\n`)).toEqual(['schema.invalid'])
    expect(bad(`${BASE_COST}  oneshot:\n    promptChars: 0\n    outputChars: 0\n`)).toEqual(['value.invalid'])
    expect(bad(`${BASE_COST}  oneshot:\n    promptChars: 17\n    outputChars: 100\n    model: mock\n`)).toEqual(['schema.unknown'])
  })
})

describe('U3 · 基线与 fixture 对账（有基线才准报倍数）', () => {
  const codes = (opts: Parameters<typeof check>[0]) => check(opts).map((v) => v.code)

  it('fixture 声明了基线、doc 没写 → cost.oneshot.missing（页面会显示倍数却没有基线位）', () => {
    expect(codes({ costLines: BASE_COST, fixtureOneshots: TONES_17_100 })).toEqual(['cost.oneshot.missing'])
  })

  it('doc 与 fixture 值不等 → cost.oneshot.mismatch', () => {
    expect(codes({ costLines: withOneshot(18, 100), fixtureOneshots: TONES_17_100 })).toEqual(['cost.oneshot.mismatch'])
  })

  it('两处一致 → 零违规（这是页 16 的现状）', () => {
    expect(codes({ costLines: withOneshot(17, 100), fixtureOneshots: TONES_17_100 })).toEqual([])
  })

  it('doc 写了基线但 fixture 没有 → cost.oneshot.orphan（基线成了自证）', () => {
    expect(codes({ costLines: withOneshot(17, 100), fixtureOneshots: { ok: true, tones: [] } })).toEqual(['cost.oneshot.orphan'])
  })

  it('同页各档基线不同 → cost.oneshot.tone-drift（两个倍数不可比）', () => {
    const drift = { ok: true as const, tones: [{ tone: 'ok', promptChars: 17, outputChars: 100 }, { tone: 'failSilent', promptChars: 20, outputChars: 100 }] }
    expect(codes({ costLines: withOneshot(17, 100), fixtureOneshots: drift })).toEqual(['cost.oneshot.tone-drift'])
  })

  it('fixtures.ts 读不了 → cost.oneshot.unreadable（fail-closed）', () => {
    expect(codes({ costLines: withOneshot(17, 100), fixtureOneshots: { ok: false, error: 'boom' } })).toEqual(['cost.oneshot.unreadable'])
  })

  it('没绑页（fixtureOneshots 缺省）→ 对账整层跳过，不误报', () => {
    expect(codes({ costLines: withOneshot(17, 100) })).toEqual([])
  })
})

describe('U3 · 无基线时的倍数禁句（规则 2）', () => {
  it('正文出现「贵 3 倍」→ cost.premium-wording，行号落在正文那一行', () => {
    const body = '第一行\n比单次调用贵 3 倍\n'
    const v = check({ costLines: BASE_COST, body, fixtureOneshots: { ok: true, tones: [] } })
    expect(v.map((x) => x.code)).toEqual(['cost.premium-wording'])
    // 行号必须指向那句文案本身（不是 front-matter 第 1 行）—— 期望值从文本里数出来，不写死。
    const expectedLine = COST_DOC(BASE_COST, body).split('\n').findIndex((l) => l.includes('贵 3 倍')) + 1
    expect(v[0].line).toBe(expectedLine)
  })

  it('「贵几倍」不含数字 → 不在机器判据内（残余风险靠人审，测试把边界钉住）', () => {
    expect(check({ costLines: BASE_COST, body: '本页不回答「比单次直调贵几倍」\n', fixtureOneshots: { ok: true, tones: [] } })).toEqual([])
  })

  it('有基线时同样的措辞放行（页 16 会这样写）', () => {
    expect(check({ costLines: withOneshot(17, 100), body: '这才是「贵 4 倍」\n', fixtureOneshots: TONES_17_100 })).toEqual([])
  })

  it('front-matter 注释里的「贵 3 倍」不算正文（splitBody 只取 --- 之后）', () => {
    const cost = `${BASE_COST}  # 注释：贵 3 倍\n`
    expect(check({ costLines: cost, body: '正文\n', fixtureOneshots: { ok: true, tones: [] } })).toEqual([])
  })
})

// ── 端到端：CLI 变异（信号来自页面源码 / fixtures，不是测试自己声明） ────────────

describe('端到端变异（CLI）', () => {
  // parallelization：单标签 mechanism，页面源码不碰注入源、fixture 没有 oneshot。
  const PAR_DOC = (fmLines: string, body = '正文') =>
    `---\ntitle: 测试页\nverified: null\nfails_when: [hidden_branch_dependency]\nfail_kind: mechanism\n${fmLines}sources:\n  - url: https://example.com/a\n    kind: official\n    assert: ["x"]\ntools: []\n---\n${body}\n`
  // cost-budget：silent 单档，fixtures.ts 两档都声明 oneshot 17+100。
  const COST_DOC_E2E = (costLines: string, body = '正文') =>
    `---\ntitle: 测试页\nverified: null\nfails_when: [unmeasured_cost]\nfail_kind: silent\ninjected_globals: []\ncost:\n${costLines}\nsources:\n  - url: https://example.com/a\n    kind: official\n    assert: ["x"]\ntools: []\n---\n${body}\n`

  it('U5 变异：声明 [Math] 但页面源码没引用 → EXIT=1 + [injected.orphan]', () => {
    const doc = writeTmp('u5-orphan.md', PAR_DOC('injected_globals: [Math]\ncost:\n' + BASE_COST))
    const r = cli('--file', doc, '--page', 'parallelization', '--now', '2026-11-08')
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain('[injected.orphan]')
    expect(r.stdout).toContain('parallelization/scenario.ts')
  })

  it('U3 变异：去掉基线字段却仍报倍数（cost-budget 的 fixture 有基线）→ EXIT=1 + [cost.oneshot.missing]', () => {
    const doc = writeTmp('u3-nobase.md', COST_DOC_E2E(BASE_COST))
    const r = cli('--file', doc, '--page', 'cost-budget', '--now', '2026-11-08')
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain('[cost.oneshot.missing]')
    expect(r.stdout).toContain('cost-budget/fixtures.ts')
  })

  it('U3 变异：基线值与 fixture 不等 → EXIT=1 + [cost.oneshot.mismatch]', () => {
    const doc = writeTmp('u3-mismatch.md', COST_DOC_E2E(withOneshot(18, 100)))
    const r = cli('--file', doc, '--page', 'cost-budget', '--now', '2026-11-08')
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain('[cost.oneshot.mismatch]')
  })

  it('U3 规则 2：无基线页写「贵 3 倍」→ EXIT=1 + [cost.premium-wording]', () => {
    const doc = writeTmp('u3-wording.md', COST_DOC_E2E(BASE_COST, '比单次调用贵 3 倍\n'))
    const r = cli('--file', doc, '--page', 'cost-budget', '--now', '2026-11-08')
    // cost-budget 有基线 ⇒ 措辞不检，只报缺基线；改用无基线的页证明措辞那一条
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[cost.oneshot.missing]')
    const doc2 = writeTmp('u3-wording2.md', PAR_DOC('injected_globals: []\ncost:\n' + BASE_COST, '比单次调用贵 3 倍\n'))
    const r2 = cli('--file', doc2, '--page', 'parallelization', '--now', '2026-11-08')
    expect(r2.status, r2.stdout + r2.stderr).toBe(1)
    expect(r2.stdout).toContain('[cost.premium-wording]')
  })

  it('真实 16 页全量：新规则不误伤 → EXIT=0', () => {
    const r = cli('--now', '2026-11-08')
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('fixtures=21/21')
  })
})

// splitBody 是措辞检查的边界工具：这里只钉住「正文起点」，避免措辞检查把 front-matter 当正文。
describe('U3 · splitBody 边界', () => {
  it('返回 --- 之后的正文与绝对偏移', () => {
    const text = '---\ntitle: t\ncost:\n  unit: x\n---\n正文第一行\n'
    const { body, offset } = splitBody(text)
    expect(body).toBe('正文第一行\n')
    expect(text.slice(offset)).toBe('正文第一行\n')
  })
})