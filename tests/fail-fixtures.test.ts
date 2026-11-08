// 门 6 · fail fixture 档的两条底线：
//   1) 门自己跑出的 trace 必须与 vitest 侧（tests/helpers.ts → 真 core）逐字段相等 ——
//      否则门跑的是「另一个执行核心」，它证明的不是页面会坏，而是副本会坏。
//   2) 映射表 ↔ registry ↔ doc.md 三处页与标签必须同集 —— 任一处漂移都要在测试里红，
//      而不是等读者发现「表里写了 fixture、页面上根本没有」。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FIXTURE_TONE_RE, checkKinds, evidenceHolds, normalizeKinds } from '../scripts/lib/fail-fixtures.mjs'
import { runPageFixture } from '../scripts/verify-docs.mjs'
import { scenarios } from '../src/registry'
import { validate } from '../src/runtime/schema'
import { runScenario } from './helpers'

const REPO = join(import.meta.dirname, '..')
const MAP_PATH = join(REPO, 'src/registry/fail-fixtures.json')
const failMap = JSON.parse(readFileSync(MAP_PATH, 'utf8')) as {
  pages: Record<
    string,
    { runtime: string; tags: Record<string, { fixture: string; fail_kind?: string; evidence: { kind: string }[] }> }
  >
}

const docTags = (dir: string) => {
  const text = readFileSync(join(REPO, `src/scenarios/${dir}/doc.md`), 'utf8')
  const block = text.split('---')[1] ?? ''
  const line = block.split('\n').find((l) => l.trimStart().startsWith('fails_when:')) ?? ''
  const inner = line.slice(line.indexOf('[') + 1, line.lastIndexOf(']'))
  return inner.split(',').map((s) => s.trim()).filter(Boolean)
}

const scenarioDir = (pageId: string) => {
  const s = scenarios.find((x) => x.id === pageId)
  if (!s) throw new Error(`registry 里没有 ${pageId}`)
  // registry 的 id 与场景目录名同源；这里从 fixtures 的引用反推目录不靠谱，直接按 id 找目录
  const dir = ['base', 'orchestration', 'memory', 'quality', 'advanced'].map((g) => `${g}/${pageId}`)
  return dir.find((d) => {
    try {
      readFileSync(join(REPO, 'src/scenarios', d, 'doc.md'))
      return true
    } catch {
      return false
    }
  }) as string
}

describe('门 6 · fail fixture：门跑的是真核心（不是副本）', () => {
  for (const s of scenarios) {
    for (const tone of ['ok', 'fail'] as const) {
      it(`${s.id} · ${tone}：门侧 trace 与 vitest 侧 trace 完全相等`, async () => {
        const viaGate = await runPageFixture({ scenarioDir: join(REPO, 'src/scenarios', scenarioDir(s.id)), tone, runtime: s.runtime })
        const viaTest = await runScenario(s, tone)
        // runId 由调用方序号决定，两侧都是 1；其余逐字段比
        expect(viaGate.events).toEqual(viaTest.events)
        expect(viaGate.terminatedBy).toBe(viaTest.terminatedBy)
        expect(viaGate.limit).toBe(viaTest.limit)
        expect(validate(viaGate, viaGate.declared)).toEqual([]) // fail 态也得坏得合法
      })
    }
  }
})

describe('门 6 · fail fixture：映射表 ↔ registry ↔ doc.md 同集', () => {
  it('页集合一致（registry / 表 / 场景目录）', () => {
    const registryIds = scenarios.map((s) => s.id).sort()
    const mapIds = Object.keys(failMap.pages).sort()
    expect(mapIds).toEqual(registryIds)
  })

  it('每页的 runtime 与 registry 一致（否则框架页会被当手写页跑，langgraph 注入不上）', () => {
    for (const s of scenarios) {
      expect(failMap.pages[s.id].runtime, `${s.id} runtime`).toBe(s.runtime)
    }
  })

  it('每页的标签集合与 doc.md 的 fails_when 一致（双向，不许有死条目）', () => {
    for (const s of scenarios) {
      expect(Object.keys(failMap.pages[s.id].tags).sort(), `${s.id} tags`).toEqual(docTags(scenarioDir(s.id)).sort())
    }
  })

  it('真表按 fail_kind 分档无违例（A6：mechanism 页走 notEquals，silent 页走 completed + quality-gate）', () => {
    for (const s of scenarios) {
      const dir = scenarioDir(s.id)
      const text = readFileSync(join(REPO, 'src/scenarios', dir, 'doc.md'), 'utf8')
      const kindLine = (text.split('---')[1] ?? '').split('\n').find((l) => l.trimStart().startsWith('fail_kind:')) ?? ''
      const kinds = normalizeKinds(kindLine.replace('fail_kind:', '').split('#')[0].trim().replace(/^\[(.*)\]$/, '$1').split(',').map((k) => k.trim().replace(/['"]/g, '')).filter(Boolean))
      const page = { pageId: s.id, file: `src/scenarios/${dir}/doc.md`, tags: docTags(dir).map((tag) => ({ tag, line: 1 })), kinds }
      expect(checkKinds(failMap as any, [page]), `${s.id} 分档`).toEqual([])
    }
  })

  it('每条标签的 fixture 都是 fail* 形态（A11：不再只认 "fail" 一个档名），且有 terminatedBy 证据', () => {
    for (const [pageId, page] of Object.entries(failMap.pages)) {
      for (const [tag, entry] of Object.entries(page.tags)) {
        expect(entry.fixture, `${pageId}/${tag} fixture`).toMatch(FIXTURE_TONE_RE)
        expect(entry.evidence.some((e) => e.kind === 'terminatedBy'), `${pageId}/${tag} 缺 terminatedBy`).toBe(true)
      }
    }
  })

  it('真表里 silent 条目绑的是专项档（A11：同页两档各跑各的 trace）', () => {
    for (const [pageId, page] of Object.entries(failMap.pages)) {
      for (const [tag, entry] of Object.entries(page.tags)) {
        if (entry.fail_kind !== 'silent') continue
        expect(entry.fixture, `${pageId}/${tag} 是 silent 条目，必须绑非 "fail" 的专项档`).not.toBe('fail')
      }
    }
  })
})

describe('门 6 · fail fixture：证据只认事件，不认断言字段', () => {
  const trace = {
    terminatedBy: 'error',
    events: [
      { type: 'guard.block', rule: 'checkpoint-failed' },
      { type: 'note', text: 'error: steps-over-max:40' },
      { type: 'note', text: 'marker:终稿 turns=2' },
    ],
  }

  it('terminatedBy 用 notEquals 判「没跑完」', () => {
    expect(evidenceHolds({ kind: 'terminatedBy', notEquals: 'completed' }, trace)).toBe(true)
    expect(evidenceHolds({ kind: 'terminatedBy', notEquals: 'completed' }, { ...trace, terminatedBy: 'completed' })).toBe(false)
  })

  it('guard.block 按 rule 精确匹配（不匹配 = 没有这条证据）', () => {
    expect(evidenceHolds({ kind: 'guard.block', rule: 'checkpoint-failed' }, trace)).toBe(true)
    expect(evidenceHolds({ kind: 'guard.block', rule: 'other-rule' }, trace)).toBe(false)
  })

  it('note 按文本子串匹配，且只认事件流里的 note', () => {
    expect(evidenceHolds({ kind: 'note', contains: 'steps-over-max' }, trace)).toBe(true)
    expect(evidenceHolds({ kind: 'note', contains: 'marker:终稿' }, trace)).toBe(true)
    expect(evidenceHolds({ kind: 'note', contains: 'steps-over-max' }, { ...trace, events: [] })).toBe(false)
  })

  it('实现里不读 fixture 的 expect 字段（只声明、不演示的形态从机制上被排除）', () => {
    const lib = readFileSync(join(REPO, 'scripts/lib/fail-fixtures.mjs'), 'utf8')
    expect(lib).not.toMatch(/\.expect\b/)
    expect(lib).not.toMatch(/expect\.(marker|terminatedBy)/)
  })
})