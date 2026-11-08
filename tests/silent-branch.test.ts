// A6 的正面判据要做到端到端：合规 silent 条目必须绿。
// 仓库里已经有 silent 页（routing / evaluator-optimizer），但「silent 绿」仍然在一份
// **加了一页 silent-demo 的临时仓库副本**上验：不往产品里塞假页，
// 也不给门加第二个注入面（那会削弱 A8）。副本里除了新增那一页，脚本与数据都是原物。
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { gateSpawn } from './helpers/gate-spawn'
import { registerCopyPage } from './helpers'

const REPO = resolve(import.meta.dirname, '..')
// 副本 = 真仓 + 1 个 silent 页（1 条标签）。总数从真表现算、不写死：这条用例要断言的是
// 「副本里每条标签都被门实跑过」，写死一个数字会让每次加页都来改它，还会把基线漂移藏进去。
const BASE_TAGS = (() => {
  const map = JSON.parse(readFileSync(join(REPO, 'src/registry/fail-fixtures.json'), 'utf8')) as {
    pages: Record<string, { tags: Record<string, unknown> }>
  }
  return Object.values(map.pages).reduce((n, p) => n + Object.keys(p.tags).length, 0)
})()
const COPY_TAGS = BASE_TAGS + 1

const SILENT_DOC = `---
title: 质量门 silent 示范页
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_checkpoint_between_steps] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 跑完了、但内容是次品，只被质量门拦下（catalog §9.1）
injected_globals: []
cost:
  unit: char-ratio
  measured: false
  range: [1, 2]
  source: mock-fixtures
sources:
  - url: https://example.com/silent
    kind: official
    assert: ["quality-gate"]
tools: []
---

## 这个示范页证明什么

流程正常结束（terminatedBy = completed），但内容不合格，只有质量门看得见 —— 这是 silent 失效。
`

const SILENT_SCENARIO = `// 跑完但内容次品：两章写成同一段，质量门发 guard.block 后函数照常返回。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export default async function run(ctx: Ctx) {
  const a = await ctx.llm('写第一章')
  const b = await ctx.llm('写第二章')
  ctx.emit({ type: 'note', text: \`\${b} [marker:第二章完成]\` })
  if (a.slice(0, 6) === b.slice(0, 6)) ctx.emit({ type: 'guard.block', rule: 'quality-gate:chapters-duplicate' })
}
`

// A11：silent 页的标签绑**专项档** failSilent —— silent 要 terminatedBy=completed，
// 同页的 mechanism 标签要 ≠completed，一条通用 fail trace 满足不了两边。
const SILENT_FIXTURES = `// 专项档 failSilent：两章拿到同一段文本 —— 输入合法、流程合法，坏的是内容。
import type { Fixture } from '../../../runtime/mock'

export const fail: Fixture = {
  llm: () => '同一个开头，于是两章重复。',
}

export const failSilent: Fixture = {
  llm: () => '同一个开头，于是两章重复。',
}
`

const SILENT_TAG = 'no_checkpoint_between_steps'
// prompt-chaining 的 mechanism 档标签：它绑通用 fail（终止证据是 notEquals），
// silent 标签现在绑 failSilent（终止证据是 equals: completed）—— 反面判据要挑前者。
const MECH_TAG = 'no_schema_retry'
const tmpDirs: string[] = []

/**
 * 临时副本要软链到一份**真的** node_modules：worktree 里 `REPO/node_modules` 可能只是
 * vite/vitest 的缓存空目录，软它过去副本里的门会 ERR_MODULE_NOT_FOUND（sucrase）。
 * 按真实包解析结果取第一个 node_modules 目录，主树与 worktree 都对。
 */
const MODULES_ROOT = (() => {
  const entry = createRequire(join(REPO, 'package.json')).resolve('sucrase')
  return entry.slice(0, entry.indexOf('node_modules') + 'node_modules'.length)
})()

/** 复制一份可跑的仓库副本（含依赖软链），在里面加一个 silent 页与它的映射表条目。 */
const fixtureRepo = (mutateMap?: (m: any) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'gate6-silent-'))
  tmpDirs.push(dir)
  for (const p of ['scripts', 'docs', 'src', 'package.json']) cpSync(join(REPO, p), join(dir, p), { recursive: true })
  symlinkSync(MODULES_ROOT, join(dir, 'node_modules'), 'dir')
  const pageDir = join(dir, 'src/scenarios/quality/silent-demo')
  mkdirSync(pageDir, { recursive: true })
  writeFileSync(join(pageDir, 'doc.md'), SILENT_DOC)
  writeFileSync(join(pageDir, 'scenario.ts'), SILENT_SCENARIO)
  writeFileSync(join(pageDir, 'fixtures.ts'), SILENT_FIXTURES)
  const mapPath = join(dir, 'src/registry/fail-fixtures.json')
  const map = JSON.parse(readFileSync(mapPath, 'utf8'))
  map.pages['silent-demo'] = {
    runtime: 'hand-written',
    tags: {
      [SILENT_TAG]: {
        fixture: 'failSilent',
        fail_kind: 'silent',
        why: '两章写成同一段：流程正常结束，只有质量门看得见',
        evidence: [
          { kind: 'terminatedBy', equals: 'completed' },
          { kind: 'guard.block', rule: 'quality-gate:chapters-duplicate' },
        ],
      },
    },
  }
  mutateMap?.(map)
  writeFileSync(mapPath, JSON.stringify(map, null, 2))
  // G4 分母双向闭合：盘上有 doc.md 就必须在 registry.ts 里（未注册 = page.unregistered = 红），
  // 所以副本页也要真的注册 —— 只往 fail 映射表加条目已经不够了。
  registerCopyPage(dir, {
    id: 'silent-demo',
    dirRel: 'scenarios/quality/silent-demo',
    title: '质量门 silent 示范页',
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

afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

describe('门 6 · A6 正面判据：合规 silent 条目端到端必须绿', () => {
  it(`带一个 silent 页的副本仓库 → EXIT=0，fixtures=${COPY_TAGS}/${COPY_TAGS}（P0：这些页以前写不出合规证据）`, () => {
    const r = runGate(fixtureRepo())
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain(`fixtures=${COPY_TAGS}/${COPY_TAGS}`)
    expect(r.stdout).not.toContain('✗')
  })

  it('同一副本里 silent 条目写成 notEquals: completed → 红（分支不是两个方向都放行）', () => {
    const dir = fixtureRepo((m) => {
      m.pages['silent-demo'].tags[SILENT_TAG].evidence = [{ kind: 'terminatedBy', notEquals: 'completed' }]
    })
    const r = runGate(dir)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.evidence-kind]')
    expect(r.stdout).toContain('silent 形态必须同时有')
  })

  it('副本里 silent 页缺 guard.block{quality-gate:*} → 红（completed 单独不够）', () => {
    const dir = fixtureRepo((m) => {
      m.pages['silent-demo'].tags[SILENT_TAG].evidence = [{ kind: 'terminatedBy', equals: 'completed' }]
    })
    const r = runGate(dir)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('quality-gate')
  })
})

describe('门 6 · A6 反面判据：mechanism 页不许用 equals: completed', () => {
  it('真表把 prompt-chaining 的 mechanism 条目（no_schema_retry）终止证据换成 equals: completed → 红，码恰为 fixture.evidence-weak', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate6-mech-'))
    tmpDirs.push(dir)
    const map = JSON.parse(readFileSync(join(REPO, 'src/registry/fail-fixtures.json'), 'utf8'))
    map.pages['prompt-chaining'].tags[MECH_TAG].evidence = [{ kind: 'terminatedBy', equals: 'completed' }]
    const mapFile = join(dir, 'mech.json')
    writeFileSync(mapFile, JSON.stringify(map))
    const r = gateSpawn(['--now', '2026-11-08', '--fail-map', mapFile], {
      script: join(REPO, 'scripts/verify-docs.mjs'),
      cwd: REPO,
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.evidence-weak]')
    expect(r.stdout).toContain('mechanism 形态必须有 terminatedBy ≠ completed')
  })
})