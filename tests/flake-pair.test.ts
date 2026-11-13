// A13（PM 签，v5.11）：`model-flake` 必须有**可判别的对照证据**（pair），且差异恰好等于声明。
//
// 为什么不能靠单条 trace：A12 已裁定 `evidenceHolds` 能表达 flake 形态（note{contains} 在白名单内），
// 但「同输入两次不同结果」是**两条 trace 之间的关系**，单档一条 trace 证明不了。所以证据形态 =
// 同页两档（`fixture` + `also`）各跑一次，差异落在判别器闭集内、且**恰好等于**条目声明的 `diverges`。
//
// 用例分两层：
//   单元层 —— 直接给假 trace，逐条判据（A13.2–A13.6）各自一个红，另加 A13.1 的正反半边；
//   端到端层 —— 走与 CI 同一条 CLI（`--fail-map` 只是测试注入面，A8），改真表看门怎么说话。
// 四类**新**红（pair-identical / pair-undeclared / pair-input / pair-weak）+ 一条绿 + 一条变异
// （`diverges` 改一个字 → 必红）。`fixture.no-evidence` 沿用 A4 既有用例（缺 trace），这里只补 A13.2 的
// 「缺的是对照档」那一半。
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkFlakePairs, checkMapShape, diffSet, sameInput } from '../scripts/lib/fail-fixtures.mjs'
import { gateSpawn } from './helpers/gate-spawn'
import { registerCopyPage } from './helpers'

const REPO = resolve(import.meta.dirname, '..')
const GATE = join(REPO, 'scripts/verify-docs.mjs')
const REAL_MAP = JSON.parse(readFileSync(join(REPO, 'src/registry/fail-fixtures.json'), 'utf8'))
const MODULES_ROOT = (() => {
  const entry = createRequire(join(REPO, 'package.json')).resolve('sucrase')
  return entry.slice(0, entry.indexOf('node_modules') + 'node_modules'.length)
})()

const tmpDirs: string[] = []
const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix))
  tmpDirs.push(d)
  return d
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

// ── 单元层的假数据（形状与 events.schema.json 一致）────────────────────────────
// U11 起 `llm.call` 带 `promptHash`（输入的内容标识）：A13.3 的「同输入」判据看它，
// 不再看 promptChars —— 长度只到「等长」。假数据用「同一个 chars → 同一个假 hash」构造，
// 这样 `call(64)` 与 `call(64)` 同输入、`call(32)` 与 `call(64)` 不同输入，语义与真 trace 一致。
const fakeHash = (chars: number) => `sha256:${String(chars).padStart(16, '0')}${'0'.repeat(48)}`
const call = (chars: number, hash: string = fakeHash(chars)) => ({ type: 'llm.call', model: 'mock', promptChars: chars, promptHash: hash })
const result = (chars: number) => ({ type: 'llm.result', model: 'mock', outputChars: chars, cost_measured: false })
const guard = (rule: string) => ({ type: 'guard.block', rule })
const note = (text: string) => ({ type: 'note', text })
const trace = (terminatedBy: string, events: any[]) => ({ terminatedBy, events })

// 主档：error + 一条 guard.block，输出 10 字；对照档：completed、无 guard，输出 12 字。
const PRIMARY = trace('error', [call(64), result(10), guard('demo-block')])
const ALSO = trace('completed', [call(64), result(12)])
const D_PAIR = diffSet(PRIMARY, ALSO) // = ['event-count:guard.block','guard.block.rule','outputChars','terminatedBy']

const PAGE = (kinds: string[]) => ({ pageId: 'p', file: 'p/doc.md', tags: [{ tag: 't', line: 1 }], kinds })
const MAP = (entry: Record<string, unknown>) => ({ pages: { p: { runtime: 'hand-written', tags: { t: entry } } } }) as any
const flakeEntry = (extra: Record<string, unknown> = {}) => ({
  fixture: 'fail',
  fail_kind: 'model-flake',
  evidence: [{ kind: 'terminatedBy', notEquals: 'completed' }],
  ...extra,
})

const pairOf = (entry: Record<string, unknown>, traces: Record<string, any>, opts: Record<string, unknown> = {}) =>
  checkFlakePairs(MAP(entry), [PAGE(['model-flake'])], { p: traces } as any, 'm.json', opts)

describe('门 6 · A13 单元：四条新红 + 绿（判据在 checkFlakePairs 里）', () => {
  it('绿：D 恰好等于 diverges → 零违规（两档真差异 = 声明）', () => {
    const entry = flakeEntry({ also: 'failAlt', diverges: D_PAIR })
    expect(pairOf(entry, { fail: PRIMARY, failAlt: ALSO })).toEqual([])
    // 探针的判定口径：同输入看 promptHash 公共前缀，差异只看闭集
    expect(sameInput(PRIMARY, ALSO)).toBe(true)
    expect(D_PAIR).toEqual(['event-count:guard.block', 'guard.block.rule', 'outputChars', 'terminatedBy'])
  })

  it('pair-identical：两档只在 note 文案上不同 → 拒，码 fixture.pair-identical（D=∅）', () => {
    // note 是诊断通道，不是判别器：改一个字不算抖动 —— 这正是「改一字就能造绿」的镜像。
    const a = trace('error', [call(64), result(10), note('工具结果已核对')])
    const b = trace('error', [call(64), result(10), note('tool-result verified')])
    const v = pairOf(flakeEntry({ also: 'failAlt', diverges: ['terminatedBy'] }), { fail: a, failAlt: b })
    expect(v.map((x) => x.code)).toEqual(['fixture.pair-identical'])
    expect(v[0].message).toContain('D=∅')
    expect(v[0].message).toContain('改判 mechanism')
  })

  it('pair-input：首问 promptChars 就不同 → 拒，码 fixture.pair-input（报出公共前缀与两档序列）', () => {
    const b = trace('completed', [call(32), result(12)])
    const v = pairOf(flakeEntry({ also: 'failAlt', diverges: D_PAIR }), { fail: PRIMARY, failAlt: b })
    expect(v.map((x) => x.code)).toEqual(['fixture.pair-input'])
    expect(v[0].message).toContain('公共前缀 = 0')
    expect(v[0].message).toContain('差异可能来自任务输入本身')
  })

  it('pair-input（U11）：等长异文 → 拒。长度相同但 promptHash 不同 = 不是同一次输入', () => {
    // 旧判据（promptChars 公共前缀）在这里会判成「同输入」而放行：这正是 U11 说的洞。
    const a = trace('error', [call(64), result(10), guard('demo-block')])
    const b = trace('completed', [call(64, fakeHash(99)), result(12)])
    const v = pairOf(flakeEntry({ also: 'failAlt', diverges: D_PAIR }), { fail: a, failAlt: b })
    expect(v.map((x) => x.code)).toEqual(['fixture.pair-input'])
    expect(v[0].message).toContain('公共前缀 = 0')
  })

  it('pair-input（U11 fail-closed）：llm.call 缺 promptHash → 拒，不因「两边都没 hash」假成立', () => {
    // 两侧都缺 hash 时若写成 a[i] === b[i] 会以 undefined === undefined 判成同输入。
    const bare = (chars: number) => ({ type: 'llm.call', model: 'mock', promptChars: chars })
    const a = trace('error', [bare(64), result(10), guard('demo-block')])
    const b = trace('completed', [bare(64), result(12)])
    const v = pairOf(flakeEntry({ also: 'failAlt', diverges: D_PAIR }), { fail: a, failAlt: b })
    expect(v.map((x) => x.code)).toEqual(['fixture.pair-input'])
    expect(v[0].message).toContain('缺 promptHash')
    expect(sameInput(a, b)).toBe(false)
  })

  it('pair-weak：只声明 outputChars → 拒，码 fixture.pair-weak（辅助判别器不得单独出现）', () => {
    const a = trace('error', [call(64), result(10)])
    const b = trace('error', [call(64), result(12)])
    const v = pairOf(flakeEntry({ also: 'failAlt', diverges: ['outputChars'] }), { fail: a, failAlt: b })
    expect(v.map((x) => x.code)).toEqual(['fixture.pair-weak'])
    expect(v[0].message).toContain('没有结构判别器')
  })

  it('pair-weak：闭集外的判别器（event-count:note / note.text）→ 拒，且先于同输入判定', () => {
    for (const bad of ['event-count:note', 'note.text', 'note']) {
      const v = pairOf(flakeEntry({ also: 'failAlt', diverges: [bad] }), { fail: PRIMARY, failAlt: ALSO })
      expect(v.map((x) => x.code), bad).toEqual(['fixture.pair-weak'])
      expect(v[0].message).toContain('闭集外')
    }
  })

  it('pair-undeclared：声明漏掉实际差异 → 拒，码 fixture.pair-undeclared，且**打印实际 D**（照抄即修）', () => {
    const declared = D_PAIR.filter((id) => id !== 'outputChars')
    const v = pairOf(flakeEntry({ also: 'failAlt', diverges: declared }), { fail: PRIMARY, failAlt: ALSO })
    expect(v.map((x) => x.code)).toEqual(['fixture.pair-undeclared'])
    expect(v[0].message).toContain(`实际差异 D=[${D_PAIR.join(',')}]`)
    expect(v[0].message).toContain(`声明 diverges=[${declared.join(',')}]`)
  })

  it('A13.2：对照档没有 trace → 拒，码 fixture.no-evidence 且**点名是哪一档**', () => {
    const v = pairOf(flakeEntry({ also: 'failAlt', diverges: D_PAIR }), { fail: PRIMARY })
    expect(v.map((x) => x.code)).toEqual(['fixture.no-evidence'])
    expect(v[0].message).toContain('对照档 also="failAlt"')
    expect(v[0].message).not.toContain('主档')
  })

  it('A13.2：对照档跑不起来（已由 fixture.run-failed 报）→ 不重复报 no-evidence', () => {
    const v = pairOf(flakeEntry({ also: 'failAlt', diverges: D_PAIR }), { fail: PRIMARY }, { skipped: new Set(['p::failAlt']) })
    expect(v).toEqual([])
  })
})

describe('门 6 · A13.1：pair 字段只准出现在 model-flake 条目上（正反两边）', () => {
  it('形状层：also 与主档同名 / diverges 为空数组 → 红，码 fixture.flake-pair', () => {
    const shapeOf = (entry: Record<string, unknown>) => {
      const base = { fixture: 'fail', evidence: [{ kind: 'terminatedBy', notEquals: 'completed' }], ...entry }
      return checkMapShape({ pages: { p: { runtime: 'hand-written', tags: { t: base } } } } as any, 'm.json').map((x) => x.code)
    }
    // 拿自己对照自己：闭集上必然 D=∅，这条对照没有意义
    expect(shapeOf({ also: 'fail', diverges: ['terminatedBy'] })).toEqual(['fixture.flake-pair'])
    // 空数组 = 什么都没声明（与「没有 diverges」同义，不许绕过 A13.1）
    expect(shapeOf({ also: 'failAlt', diverges: [] })).toEqual(['fixture.flake-pair'])
    // 合法形态零违规
    expect(shapeOf({ also: 'failAlt', diverges: ['terminatedBy'] })).toEqual([])
  })
  it('model-flake 缺 also + diverges → 拒，码 fixture.flake-pair（单档只有声明没有对照）', () => {
    const v = pairOf(flakeEntry(), { fail: PRIMARY })
    expect(v.map((x) => x.code)).toEqual(['fixture.flake-pair'])
    expect(v[0].message).toContain('缺 also + diverges')
    expect(v[0].message).toContain('改判 fail_kind')
  })

  it('mechanism 条目带 pair → 拒，码 fixture.flake-pair（不许借对照免掉 A12 的定位证据）', () => {
    // 反向半边：pair 是 model-flake 的专属形态；mechanism 的对照是 A12 的 hasLocator，不是这个。
    const mech = {
      fixture: 'fail',
      fail_kind: 'mechanism',
      also: 'failAlt',
      diverges: ['terminatedBy'],
      evidence: [{ kind: 'terminatedBy', notEquals: 'completed' }, { kind: 'guard.block', rule: 'demo-block' }],
    }
    const v = checkFlakePairs(MAP(mech), [PAGE(['mechanism'])], { p: { fail: PRIMARY, failAlt: ALSO } } as any, 'm.json')
    expect(v.map((x) => x.code)).toEqual(['fixture.flake-pair'])
    expect(v[0].message).toContain('只允许出现在含 model-flake 的条目上')
  })
})

// ── 端到端：与 CI 同一条 CLI ───────────────────────────────────────────────────

// 30s 上限 + [gate-diag] 诊断在 helper 里（t_b9e695c3），这里只管传参。
const runGate = (args: string[]) =>
  gateSpawn(['--now', '2026-11-08', ...args], {
    script: GATE,
    cwd: REPO,
    env: { ...process.env, NO_COLOR: '1' },
  })

/** 改一份真表写进临时文件，走与 CI 同一条 CLI —— 红是门的判定，不是本测试的推论。 */
const gateWithMap = (mutate: (m: any) => void) => {
  const dir = tmp('gate6-a13-')
  const map = JSON.parse(JSON.stringify(REAL_MAP))
  mutate(map)
  const file = join(dir, 'fail-map.json')
  writeFileSync(file, JSON.stringify(map, null, 2))
  return runGate(['--fail-map', file])
}

describe('门 6 · A13 端到端：三页 pair 判定逐页可见，真表绿', () => {
  it('真表全量 → EXIT=0，fixtures=23/23（对照档已进要跑的档集合，计数仍按标签）', () => {
    const r = runGate([])
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('fixtures=23/23')
    expect(r.stdout).not.toContain('✗')
  })

  it('逐页（--file）：三页各自的 pair 判定都通过', () => {
    const cases = [
      { dir: 'base/react', fixtures: 'fixtures=2/2' }, // 两条标签（model-flake + mechanism）
      { dir: 'quality/structured-output', fixtures: 'fixtures=1/1' },
      { dir: 'advanced/self-consistency', fixtures: 'fixtures=2/2' }, // 两条标签（model-flake + silent）
    ]
    for (const c of cases) {
      const r = runGate(['--file', join(REPO, 'src/scenarios', c.dir, 'doc.md')])
      expect(r.status, `${c.dir}\n${r.stdout}`).toBe(0)
      expect(r.stdout, c.dir).toContain(c.fixtures)
      expect(r.stdout, c.dir).not.toContain('✗')
    }
  })

  it('删掉 react diverges 里的一项 → EXIT=1，码 fixture.pair-undeclared，并按实际 D 打印', () => {
    const r = gateWithMap((m) => {
      m.pages.react.tags.unverifiable_tool_result.diverges = ['event-count:guard.block', 'guard.block.rule', 'terminatedBy']
    })
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain('[fixture.pair-undeclared]')
    // 「照抄即修」：报错里的 D 就是真跑出来的那一份
    expect(r.stdout).toContain('实际差异 D=[event-count:guard.block,guard.block.rule,outputChars,terminatedBy]')
  })

  it('变异：self-consistency 的 diverges 改一个字（event-count:llm.call → event-count:handoff）→ 必红', () => {
    const r = gateWithMap((m) => {
      const entry = m.pages['self-consistency'].tags.correlated_samples
      entry.diverges = entry.diverges.map((id: string) => (id === 'event-count:llm.call' ? 'event-count:handoff' : id))
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.pair-undeclared]')
    expect(r.stdout).toContain('event-count:llm.call')
  })

  it('把 mechanism 条目也写上 pair → EXIT=1，码 fixture.flake-pair（反向半边在门上同样生效）', () => {
    const r = gateWithMap((m) => {
      m.pages.react.tags.no_termination_condition.also = 'fail'
      m.pages.react.tags.no_termination_condition.diverges = ['terminatedBy']
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.flake-pair]')
    expect(r.stdout).toContain('只允许出现在含 model-flake 的条目上')
  })
})

describe('门 6 · A13 端到端：两档写成一致 → pair-identical', () => {
  const SAME_DOC = `---
title: 假抖动示范页（两档一致）
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_schema_retry] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: model-flake
injected_globals: []
cost:
  unit: char-ratio
  measured: false
  range: [1, 2]
  source: mock-fixtures
sources:
  - url: https://example.com/same-pair
    kind: official
    assert: ["pair"]
tools: []
---

两档跑出完全一样的事件流：这条对照是声明出来的，不是跑出来的。
`
  const SAME_SCENARIO = `interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export default async function run(ctx: Ctx) {
  const out = await ctx.llm('写一句')
  ctx.emit({ type: 'guard.block', rule: 'demo-block' })
  throw new Error('demo-block: ' + out)
}
`
  const SAME_FIXTURES = `import type { Fixture } from '../../../runtime/mock'

// 两档返回同一句话：闭集上算不出任何差异（D=∅）。
export const fail: Fixture = { llm: () => '同一句回答' }
export const failSame: Fixture = { llm: () => '同一句回答' }
`

  /** 复制一份可跑的仓库副本，并在里面加一个「两档一致」的页。 */
  const fixtureRepo = () => {
    const dir = tmp('gate6-same-pair-')
    for (const p of ['scripts', 'docs', 'src', 'package.json']) cpSync(join(REPO, p), join(dir, p), { recursive: true })
    symlinkSync(MODULES_ROOT, join(dir, 'node_modules'), 'dir')
    const pageDir = join(dir, 'src/scenarios/quality/same-pair')
    mkdirSync(pageDir, { recursive: true })
    writeFileSync(join(pageDir, 'doc.md'), SAME_DOC)
    writeFileSync(join(pageDir, 'scenario.ts'), SAME_SCENARIO)
    writeFileSync(join(pageDir, 'fixtures.ts'), SAME_FIXTURES)
    const mapPath = join(dir, 'src/registry/fail-fixtures.json')
    const map = JSON.parse(readFileSync(mapPath, 'utf8'))
    map.pages['same-pair'] = {
      runtime: 'hand-written',
      tags: {
        no_schema_retry: {
          fixture: 'fail',
          also: 'failSame',
          fail_kind: 'model-flake',
          why: '两档完全一致：用来验证 A13.4 会拒',
          diverges: ['terminatedBy'],
          evidence: [
            { kind: 'terminatedBy', notEquals: 'completed' },
            { kind: 'guard.block', rule: 'demo-block' },
          ],
        },
      },
    }
    writeFileSync(mapPath, JSON.stringify(map, null, 2))
    // G4 分母双向闭合：盘上有 doc.md 就必须在 registry.ts 里（未注册 = page.unregistered = 红）。
    registerCopyPage(dir, {
      id: 'same-pair',
      dirRel: 'scenarios/quality/same-pair',
      title: '假抖动示范页（两档一致）',
      failExport: 'fail',
    })
    return dir
  }

  it('副本里两档事件流一致 → EXIT=1，且违规只有 fixture.pair-identical 一条', () => {
    const dir = fixtureRepo()
    const r = gateSpawn(['--now', '2026-11-08'], {
      script: join(dir, 'scripts/verify-docs.mjs'),
      cwd: dir,
      env: { ...process.env, NO_COLOR: '1' },
    })
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain('[fixture.pair-identical]')
    // 证据只有一条：其它判据（A4/A5/A12 不框 model-flake）都不该被这对「一致」触发
    const violations = r.stdout.split('\n').filter((l) => l.includes('✗'))
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('same-pair')
  })
})