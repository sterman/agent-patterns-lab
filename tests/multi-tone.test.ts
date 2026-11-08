// A11（U8）：多档页 —— 同页不同标签各绑一条 fail fixture，trace 按 (pageId, fixture) 建键。
//
// 为什么必须端到端：这两件事只有真跑才看得见 ——
//   1) 同一页两个标签要能拿到**不同**的 trace（silent 要 completed、mechanism 要 ≠completed，
//      按页覆盖的旧实现让两者物理互斥）；
//   2) 档名必须与页面 fixtures.ts 的导出同名（写个不存在的档，跑不动就得红，不许拿别的档顶替）。
// 仓库里现在有两页 mechanism（supervisor / parallelization）、两页 silent（routing / evaluator-optimizer）
// 与一页多档（prompt-chaining / evaluator-optimizer），但「同页两档各绑一条 fixture」的正面判据
// 仍在**带多档页的临时仓库副本**上跑（与 A6 同一套方案）：不往产品里塞假页（只加副本页），
// 也不给门加第二个注入面。
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkEvidence, checkKinds, checkMapShape, verifyFailFixtures } from '../scripts/lib/fail-fixtures.mjs'
import { gateSpawn } from './helpers/gate-spawn'
import { registerCopyPage } from './helpers'

const REPO = resolve(import.meta.dirname, '..')
// 副本 = 真仓 + 1 个双档页（2 条标签）。总数从真表现算、不写死（与 A6 用例同一口径）：
// 断言的是「副本里每条标签都被门实跑过」，不是某个固定数字。
const BASE_TAGS = (() => {
  const map = JSON.parse(readFileSync(join(REPO, 'src/registry/fail-fixtures.json'), 'utf8')) as {
    pages: Record<string, { tags: Record<string, unknown> }>
  }
  return Object.values(map.pages).reduce((n, p) => n + Object.keys(p.tags).length, 0)
})()
const COPY_TAGS = BASE_TAGS + 2

/**
 * 临时副本要软链到一份**真的** node_modules：worktree 里 `REPO/node_modules` 可能只是
 * vite/vitest 的缓存空目录，软它过去副本里的门会 ERR_MODULE_NOT_FOUND（sucrase）。
 */
const MODULES_ROOT = (() => {
  const entry = createRequire(join(REPO, 'package.json')).resolve('sucrase')
  return entry.slice(0, entry.indexOf('node_modules') + 'node_modules'.length)
})()

const MULTI_DOC = `---
title: 多档页示范（silent + mechanism）
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [same_source_judge_no_signal, no_checkpoint_between_steps] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [silent, mechanism] # 同页两档：一档跑完但内容是次品，一档没跑完（catalog §9.1）
injected_globals: []
cost:
  unit: char-ratio
  measured: false
  range: [1, 2]
  source: mock-fixtures
sources:
  - url: https://example.com/multi-tone
    kind: official
    assert: ["multi-tone"]
tools: []
---

## 这个示范页证明什么

同一页两种失效形态：silent 档流程正常结束、只有质量门看得见；mechanism 档被校验点拦下、真的没跑完。
两条证据分别来自**两条** fail fixture，一条 trace 满足不了两边。
`

const MULTI_SCENARIO = `// 两章写成同一段 → silent（质量门拦下，函数照常返回）；
// 第二章与第一章无关 → mechanism（校验点拦下并抛错）。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export default async function run(ctx: Ctx) {
  const a = await ctx.llm('写第一章')
  const b = await ctx.llm('写第二章')
  ctx.emit({ type: 'note', text: b + ' [marker:第二章完成]' })
  if (a.slice(0, 6) === b.slice(0, 6)) ctx.emit({ type: 'guard.block', rule: 'quality-gate:chapters-duplicate' })
  if (!b.includes(a.slice(0, 4))) {
    ctx.emit({ type: 'guard.block', rule: 'checkpoint-failed' })
    throw new Error('checkpoint-failed: 2/2 段跑偏')
  }
}
`

const MULTI_FIXTURES = `// 两条档：fail（通用档，mechanism 形态）/ failSilent（该页专项档，silent 形态）。
import type { Fixture } from '../../../runtime/mock'

export const fail: Fixture = {
  llm: (prompt) => (prompt.includes('第一章') ? '第一章：讲导入。' : '完全无关的第二章。'),
}

export const failSilent: Fixture = {
  llm: () => '同一个开头，于是两章重复。',
}
`

const SILENT_TAG = 'same_source_judge_no_signal'
const MECH_TAG = 'no_checkpoint_between_steps'

const MULTI_TAGS = () => ({
  [SILENT_TAG]: {
    fixture: 'failSilent',
    fail_kind: 'silent',
    why: '两章写成同一段：流程正常结束，只有质量门看得见',
    evidence: [
      { kind: 'terminatedBy', equals: 'completed' },
      { kind: 'guard.block', rule: 'quality-gate:chapters-duplicate' },
    ],
  },
  [MECH_TAG]: {
    fixture: 'fail',
    fail_kind: 'mechanism',
    why: '第二章与第一章无关：缺校验点，内容跑偏直到末尾才被拦下',
    evidence: [
      { kind: 'terminatedBy', notEquals: 'completed' },
      { kind: 'guard.block', rule: 'checkpoint-failed' },
    ],
  },
})

const tmpDirs: string[] = []
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

/** 复制一份可跑的仓库副本，并在里面加一个 silent + mechanism 双档页。 */
const fixtureRepo = (mutateMap?: (m: any) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'gate6-multi-'))
  tmpDirs.push(dir)
  for (const p of ['scripts', 'docs', 'src', 'package.json']) cpSync(join(REPO, p), join(dir, p), { recursive: true })
  symlinkSync(MODULES_ROOT, join(dir, 'node_modules'), 'dir')
  const pageDir = join(dir, 'src/scenarios/quality/multi-demo')
  mkdirSync(pageDir, { recursive: true })
  writeFileSync(join(pageDir, 'doc.md'), MULTI_DOC)
  writeFileSync(join(pageDir, 'scenario.ts'), MULTI_SCENARIO)
  writeFileSync(join(pageDir, 'fixtures.ts'), MULTI_FIXTURES)
  const mapPath = join(dir, 'src/registry/fail-fixtures.json')
  const map = JSON.parse(readFileSync(mapPath, 'utf8'))
  map.pages['multi-demo'] = { runtime: 'hand-written', tags: MULTI_TAGS() }
  mutateMap?.(map)
  writeFileSync(mapPath, JSON.stringify(map, null, 2))
  // G4 分母双向闭合：盘上有 doc.md 就必须在 registry.ts 里（未注册 = page.unregistered = 红）。
  registerCopyPage(dir, {
    id: 'multi-demo',
    dirRel: 'scenarios/quality/multi-demo',
    title: '多档页示范（silent + mechanism）',
    failExport: 'failSilent',
  })
  return dir
}

// 30s 上限 + [gate-diag] 诊断在 helper 里（t_b9e695c3），这里只管传参。
const runGate = (dir: string, args: string[] = []) =>
  gateSpawn(['--now', '2026-11-08', ...args], {
    script: join(dir, 'scripts/verify-docs.mjs'),
    cwd: dir,
    env: { ...process.env, NO_COLOR: '1' },
  })

const multiDoc = (dir: string) => join(dir, 'src/scenarios/quality/multi-demo/doc.md')

describe('门 6 · A11 正面：同页两档各绑一条 fixture，证据各取各的 trace', () => {
  it(`副本全量跑 → EXIT=0，${COPY_TAGS} 条标签全跑过（fixtures=${COPY_TAGS}/${COPY_TAGS}），多档页不再互相覆盖`, () => {
    const r = runGate(fixtureRepo())
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain(`fixtures=${COPY_TAGS}/${COPY_TAGS}`)
    expect(r.stdout).not.toContain('✗')
  })

  it('只跑多档页（--file）→ EXIT=0 且 fixtures=2/2（分子按标签数：两条标签、两条真跑）', () => {
    const dir = fixtureRepo()
    const r = runGate(dir, ['--file', multiDoc(dir)])
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('fixtures=2/2')
  })
})

describe('门 6 · A11 反面：档位绑错必须红', () => {
  it('silent 标签只绑通用 fail（没有专项档）→ 红，码 fixture.tone', () => {
    const dir = fixtureRepo((m) => {
      const tags = m.pages['multi-demo'].tags
      tags[SILENT_TAG].fixture = 'fail'
    })
    const r = runGate(dir)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.tone]')
    expect(r.stdout).toContain('没有任何标签绑到专项档')
  })

  it('标签写了 fixtures.ts 没导出的 failNoSuch → 红，码 fixture.run-failed（不拿别的档顶替）', () => {
    const dir = fixtureRepo((m) => {
      m.pages['multi-demo'].tags[MECH_TAG].fixture = 'failNoSuch'
    })
    const r = runGate(dir)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.run-failed]')
    expect(r.stdout).toContain('failNoSuch')
    expect(r.stdout).not.toContain('[fixture.no-evidence]') // 跑不动已由 run-failed 报，不重复报
  })

  it('标签写 ok 档 → 红，码 fixture.tone（ok 跑通证明不了会坏）', () => {
    const dir = fixtureRepo((m) => {
      m.pages['multi-demo'].tags[MECH_TAG].fixture = 'ok'
    })
    const r = runGate(dir)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.tone]')
  })
})

describe('门 6 · A11 单元：trace 按 (pageId, fixture) 取，缺档不拿别的档顶替', () => {
  const map = {
    pages: {
      p: {
        runtime: 'hand-written',
        tags: {
          t_silent: { fixture: 'failSilent', fail_kind: 'silent', evidence: [{ kind: 'terminatedBy', equals: 'completed' }] },
          t_mech: { fixture: 'fail', fail_kind: 'mechanism', evidence: [{ kind: 'terminatedBy', notEquals: 'completed' }] },
        },
      },
    },
  } as any
  const docPage = {
    pageId: 'p',
    file: 'p/doc.md',
    tags: [
      { tag: 't_silent', line: 3 },
      { tag: 't_mech', line: 4 },
    ],
    kinds: ['silent', 'mechanism'],
  }
  const both = { p: { failSilent: { terminatedBy: 'completed', events: [] }, fail: { terminatedBy: 'error', events: [] } } } as any

  it('两个标签各取自己那一档 → 零违规（按页覆盖的旧实现下必红两条）', () => {
    expect(checkEvidence(map, both, 'm.json', { runPages: [docPage] })).toEqual([])
  })

  it('同页只剩一条 trace（两档共用一份）→ 没被跑遍的那一档红 no-evidence', () => {
    const v = checkEvidence(map, { p: { fail: both.p.fail } } as any, 'm.json', { runPages: [docPage] })
    expect(v.map((x) => x.code)).toEqual(['fixture.no-evidence'])
    expect(v[0].message).toContain('failSilent')
    expect(v[0].message).toContain('这一档没被跑过')
  })

  it('跑不动的档（skipped）不重复报 no-evidence', () => {
    const v = checkEvidence(map, { p: { fail: both.p.fail } } as any, 'm.json', {
      runPages: [docPage],
      skipped: new Set(['p::failSilent']),
    })
    expect(v).toEqual([])
  })

  it('档名形态：fail / failSilent / failGuard 合法，ok 与带分隔符的档名不合法', () => {
    const mapOf = (fixture: unknown) =>
      ({ pages: { p: { runtime: 'hand-written', tags: { t: { fixture, evidence: [{ kind: 'terminatedBy', notEquals: 'completed' }] } } } } }) as any
    for (const ok of ['fail', 'failSilent', 'failGuard']) expect(checkMapShape(mapOf(ok)), ok).toEqual([])
    for (const bad of ['ok', 'silent', 'fail-silent'])
      expect(checkMapShape(mapOf(bad)).map((x) => x.code), bad).toEqual(['fixture.tone'])
  })

  it('silent 页没有任何专项档 → 红 fixture.tone；绑了专项档就绿', () => {
    const pageOf = (tags: Record<string, any>) => ({
      pageId: 'p',
      file: 'p/doc.md',
      tags: Object.keys(tags).map((t) => ({ tag: t, line: 1 })),
      kinds: ['silent', 'mechanism'],
    })
    const silent = {
      fixture: 'failSilent',
      fail_kind: 'silent',
      evidence: [
        { kind: 'terminatedBy', equals: 'completed' },
        { kind: 'guard.block', rule: 'quality-gate:x' },
      ],
    }
    const mech = {
      fixture: 'fail',
      fail_kind: 'mechanism',
      evidence: [
        { kind: 'terminatedBy', notEquals: 'completed' },
        { kind: 'guard.block', rule: 'checkpoint-failed' }, // A12：定位证据（本用例只比 checkKinds，不跑 trace）
      ],
    }
    const good = { s: silent, m: mech }
    expect(checkKinds({ pages: { p: { runtime: 'hand-written', tags: good } } } as any, [pageOf(good)])).toEqual([])
    const bad = { s: { ...silent, fixture: 'fail' }, m: mech }
    const v = checkKinds({ pages: { p: { runtime: 'hand-written', tags: bad } } } as any, [pageOf(bad)])
    expect(v.map((x) => x.code)).toEqual(['fixture.tone'])
  })
})

describe('门 6 · A7.1：守恒是「归因穷尽」，分子按标签数', () => {
  const mechTag = (fixture: string) => ({
    fixture,
    fail_kind: 'mechanism',
    // A12：mechanism 除 notEquals 外还要一条定位证据，且它必须在 trace 上成立（下面 trace 带这条 guard.block）。
    evidence: [
      { kind: 'terminatedBy', notEquals: 'completed' },
      { kind: 'guard.block', rule: 'checkpoint-failed' },
    ],
  })
  const pagesOne = (tags: string[]) => [
    { pageId: 'p', file: 'p/doc.md', tags: tags.map((tag) => ({ tag, line: 1 })), kinds: ['mechanism'] },
  ]
  const mapOne = (tags: Record<string, any>) => ({ pages: { p: { runtime: 'hand-written', tags } } }) as any
  const trace = { terminatedBy: 'error', events: [{ type: 'guard.block', rule: 'checkpoint-failed' }] }

  it('N = 有 trace 的标签数：两条标签共用一个档也是 2/2（不是 1/2 的 fixture 数）', async () => {
    const map = mapOne({ a: mechTag('fail'), b: mechTag('fail') })
    const r = await verifyFailFixtures({ map, pages: pagesOne(['a', 'b']), runPage: async () => trace })
    expect(r.counts).toEqual({ ran: 2, expected: 2, unbound: 0 })
    expect(r.violations).toEqual([])
  })

  it('run-failed 只扣该档绑定的标签：同页另一条标签照常取证，且不双报守恒', async () => {
    const map = mapOne({ a: mechTag('fail'), b: mechTag('failNoSuch') })
    const r = await verifyFailFixtures({
      map,
      pages: [{ ...pagesOne(['a', 'b'])[0], fixturesFile: 'src/scenarios/x/p/fixtures.ts' }],
      runPage: async (_p: string, tone: string) => {
        if (tone === 'failNoSuch') throw new Error('fixtures.ts 里没有导出 "failNoSuch"')
        return trace
      },
    })
    expect(r.counts).toEqual({ ran: 1, expected: 2, unbound: 0 })
    expect(r.violations.map((v) => v.code)).toEqual(['fixture.run-failed'])
    // PM 裁定：缺陷指到 fixtures.ts 的导出，不指 doc.md
    expect(r.violations[0].file).toBe('src/scenarios/x/p/fixtures.ts')
    expect(r.violations[0].field).toBe('export:failNoSuch')
  })

  it('无法归因的 N<M（有表条目、既没跑成也没报 run-failed）→ 红 fixture.coverage-mismatch', async () => {
    const map = mapOne({ a: mechTag('fail') })
    const r = await verifyFailFixtures({ map, pages: pagesOne(['a']), runPage: async () => undefined as any })
    expect(r.counts).toEqual({ ran: 0, expected: 1, unbound: 0 })
    expect(r.violations.map((v) => v.code)).toContain('fixture.coverage-mismatch')
    expect(r.violations.find((v) => v.code === 'fixture.coverage-mismatch')!.message).toContain('fixtures=0/1')
  })

  it('归因得到解释的 N<M（tag-missing）不开火守恒断言', async () => {
    const map = mapOne({ other: mechTag('fail') })
    const r = await verifyFailFixtures({ map, pages: pagesOne(['a']), runPage: async () => trace })
    expect(r.counts.ran).toBe(0)
    const codes = r.violations.map((v) => v.code)
    expect(codes).toContain('fixture.tag-missing')
    expect(codes).not.toContain('fixture.coverage-mismatch') // 有归因就不开火守恒断言
  })
})
