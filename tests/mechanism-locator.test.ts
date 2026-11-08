// A12（PM 裁，v5.9）：`mechanism` 必须有**定位证据**，且 `guard.block` 的匹配 fail-closed。
//
// 两条是同一件事的两面，且顺序不能反：
//   1) `evidenceHolds` 的 guard.block 分支曾是 `(!ev.rule || e.rule === ev.rule)` —— 缺 rule 就退化成
//      「有一种 guard 拦过」，与它上面那句注释（「有一种 guard 拦过」不是证据）相反。**先 fail-closed**；
//   2) `mechanism` 的下限曾是「只要 terminatedBy ≠ completed」——「它崩了」谁都能造（让 mock 抛错即可），
//      门看不到「怎么崩的」。**再加下限**。顺序反了，新下限自己能被 `{kind:'guard.block'}` 空壳满足。
//
// 本文件的三条是验收合同点名的用例（变异 / ruleless 空壳 / 现表回归）；
// 第四条是反向护栏：`model-flake` **不许**被顺手框上（U9：单 trace 证明不了抖动，形态待设计卡）。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkKinds, evidenceHolds } from '../scripts/lib/fail-fixtures.mjs'
import { gateSpawn } from './helpers/gate-spawn'

const REPO = resolve(import.meta.dirname, '..')
const REAL_MAP = JSON.parse(readFileSync(join(REPO, 'src/registry/fail-fixtures.json'), 'utf8'))
// prompt-chaining 现在是「两档两标签」：`no_schema_retry` 才是 mechanism 档（绑通用 fail，
// 证据 guard.block{checkpoint-failed} + terminatedBy ≠ completed）；`no_checkpoint_between_steps`
// 已改绑 failSilent 的 silent 档 —— 拿它做「机制缺定位证据」的变异只会撞上 silent 的形态规则。
const TAG = 'no_schema_retry'
const GATE = join(REPO, 'scripts/verify-docs.mjs')

const tmpDirs: string[] = []
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

/**
 * 改一份真表写进临时文件，走与 CI 同一条 CLI —— `--fail-map` 只是测试注入面（A8），
 * 这样「红」是门的判定，不是本测试自己的推论。
 */
const gateWith = (mutate: (m: any) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'gate6-a12-'))
  tmpDirs.push(dir)
  const map = JSON.parse(JSON.stringify(REAL_MAP))
  mutate(map)
  const file = join(dir, 'fail-map.json')
  writeFileSync(file, JSON.stringify(map, null, 2))
  // 30s 上限 + [gate-diag] 诊断在 helper 里（t_b9e695c3），这里只管传参。
  return gateSpawn(['--now', '2026-11-08', '--fail-map', file], {
    script: GATE,
    cwd: REPO,
    env: { ...process.env, NO_COLOR: '1' },
  })
}

/** checkKinds 的纯数据入口：一个页、一条标签。 */
const onePage = (tag: string, kinds: string[]) => ({
  pageId: 'p',
  file: 'p/doc.md',
  tags: [{ tag, line: 1 }],
  kinds,
})
const oneMap = (tags: Record<string, any>) => ({ pages: { p: { runtime: 'hand-written', tags } } }) as any

describe('门 6 · A12：mechanism 必须有定位证据（只加在 mechanism 上）', () => {
  it('变异：删掉 prompt-chaining 的 no_schema_retry（mechanism 档）的 guard.block、只留 notEquals → 红，码 fixture.evidence-weak', () => {
    // 这条在 A12 之前是**绿**的（当时实测 EXIT=0）：旧下限只问「崩了没」。
    const r = gateWith((m) => {
      m.pages['prompt-chaining'].tags[TAG].evidence = [{ kind: 'terminatedBy', notEquals: 'completed' }]
    })
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain('[fixture.evidence-weak]')
    // 报错要指名缺的是哪一类证据，不许只写「证据不足」
    expect(r.stdout).toContain('缺的是定位证据（guard.block{rule} 或 note{contains}）')
    expect(r.stdout).toContain('只证明「它崩了」')
  })

  it('ruleless 空壳：`{kind:"guard.block"}`（无 rule）→ 红，且不算定位证据（fail-closed 生效）', () => {
    // ① 匹配层 fail-closed：证据与事件两边都缺 rule 时，`undefined === undefined` 不许假成立
    expect(evidenceHolds({ kind: 'guard.block' }, { terminatedBy: 'error', events: [{ type: 'guard.block' }] })).toBe(false)
    // 事件侧有 rule、证据侧没写 rule —— 同样是「有一种 guard 拦过」，不成立
    expect(evidenceHolds({ kind: 'guard.block' }, { terminatedBy: 'error', events: [{ type: 'guard.block', rule: 'checkpoint-failed' }] })).toBe(false)

    // ② 下限层：空壳顶不了定位证据（这一条是本卡最容易漏的：只看「有没有 guard.block 这个 kind」就会放行）
    const shell = {
      fixture: 'fail',
      fail_kind: 'mechanism',
      evidence: [{ kind: 'guard.block' }, { kind: 'terminatedBy', notEquals: 'completed' }],
    }
    const v = checkKinds(oneMap({ t: shell }), [onePage('t', ['mechanism'])])
    expect(v.map((x) => x.code)).toEqual(['fixture.evidence-weak'])
    expect(v[0].message).toContain('缺的是定位证据')

    // ③ 端到端：催同样的表进真门 → 红（空壳连表形状都过不了，定位到 .evidence）
    const r = gateWith((m) => {
      m.pages['prompt-chaining'].tags[TAG].evidence = [{ kind: 'guard.block' }, { kind: 'terminatedBy', notEquals: 'completed' }]
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('✗')
  })

  it('现表回归：真表 16 页 21 标签仍绿，fixtures=21/21（零回归：每条本来的定位证据都带 rule/contains）', () => {
    const r = gateWith(() => {})
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('门 6：16 页')
    expect(r.stdout).toContain('fixtures=21/21')
    expect(r.stdout).not.toContain('✗')
    expect(r.stdout.trim().split('\n').pop()).toMatch(/绿$/)
  })
})

describe('门 6 · A12 反向护栏：model-flake 不框（U9 未定形态前不许顺手加限制）', () => {
  it('model-flake 条目只有 terminatedBy ≠ completed → 零违规（定位下限只管 mechanism）', () => {
    const flake = { fixture: 'fail', fail_kind: 'model-flake', evidence: [{ kind: 'terminatedBy', notEquals: 'completed' }] }
    expect(checkKinds(oneMap({ t: flake }), [onePage('t', ['model-flake'])])).toEqual([])
  })
})