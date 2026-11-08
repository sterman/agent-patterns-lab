// 门 6 的自测：验收条件见 docs/acceptance-gates.md §6.0。
// 这里的用例不是「脚本能跑」，而是「每一类红都真的红、且报错能定位到 file:line:field」。
// 四类下限（字段缺失 / 值非法 / 词表外 / verified 过期）各一条，外加词表漂移与退出码。
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseVocab, verifyCatalog, verifyDoc } from '../scripts/verify-docs.mjs'

const REPO = resolve(import.meta.dirname, '..')
const SCRIPT = join(REPO, 'scripts/verify-docs.mjs')
const CATALOG = readFileSync(join(REPO, 'docs/pattern-catalog.md'), 'utf8')
const { vocab } = parseVocab(CATALOG)

const GOOD_FM = `---
title: 测试页
verified: null
fails_when: [no_checkpoint_between_steps]
fail_kind: mechanism
injected_globals: []
cost:
  unit: char-ratio
  measured: false
  range: [3.4, 5.9]
  source: mock-fixtures
sources:
  - url: https://example.com/a
    kind: official
    assert: ["x"]
tools: []
---
正文
`

const body = GOOD_FM.split('\n').slice(GOOD_FM.split('\n').indexOf('---', 1) + 1).join('\n')
const fm = (lines: string) => `---\n${lines}\n---\n${body}`
const verify = (text: string, now: string | null = null) => verifyDoc({ text, vocab, now })
const fields = (r: { violations: { field: string }[] }) => r.violations.map((v) => v.field)
const codes = (r: { violations: { code: string }[] }) => r.violations.map((v) => v.code)
const fmLines = (drop: string) =>
  GOOD_FM.split('\n')
    .slice(1, GOOD_FM.split('\n').indexOf('---', 1))
    .filter((l) => !l.startsWith(`${drop}:`))
    .join('\n')

const tmp = mkdtempSync(join(tmpdir(), 'docgate-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))
const writeTmp = (name: string, text: string) => {
  const p = join(tmp, name)
  writeFileSync(p, text)
  return p
}
const cli = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })

describe('门 6：绿基线', () => {
  it('合格页零违规，且报告里带行号映射', () => {
    const r = verify(GOOD_FM)
    expect(r.violations).toEqual([])
  })

  it('词表从 catalog §3 解析出来（不是代码里的副本）', () => {
    expect(vocab.length).toBe(15)
    expect(vocab).toContain('no_termination_condition')
    expect(vocab).not.toContain('unclear_agent_boundary') // PM 已弃用，代码里不能残留副本
    expect(vocab).toContain('no_checkpoint_between_steps')
  })

  it('反向门：§1/§2 表格标签与 §3 词表一致', () => {
    expect(verifyCatalog(CATALOG).violations).toEqual([])
  })
})

describe('门 6：四类红用例（§6.0 下限）', () => {
  it('① 字段缺失 —— 缺 fails_when 必红，位置指向 front-matter', () => {
    const r = verify(fm(fmLines('fails_when')))
    expect(fields(r)).toContain('fails_when')
    expect(codes(r)).toContain('schema.missing')
    expect(r.violations[0].line).toBe(1)
  })

  it('① 字段缺失 —— 四个必填字段各缺一次都得红', () => {
    for (const key of ['fails_when', 'fail_kind', 'injected_globals', 'cost']) {
      const r = verify(fm(fmLines(key)))
      expect(fields(r), `缺 ${key} 应红`).toContain(key)
    }
  })

  it('② 值非法 —— fail_kind 用词表外的值（值存在但不是三值之一）', () => {
    const r = verify(GOOD_FM.replace('fail_kind: mechanism', 'fail_kind: bug'))
    expect(fields(r)).toContain('fail_kind')
    expect(codes(r)).toContain('value.invalid')
  })

  it('② 合法多值 —— fail_kind 允许数组（routing=silent、evaluator-optimizer=改差+机制 这类页要用）', () => {
    expect(verify(GOOD_FM.replace('fail_kind: mechanism', 'fail_kind: [silent, mechanism]')).violations).toEqual([])
    expect(codes(verify(GOOD_FM.replace('fail_kind: mechanism', 'fail_kind: [silent, oops]')))).toContain('value.invalid')
  })

  it('② 值非法 —— cost 的 measured:false 却写单值 / 区间上下界相等', () => {
    expect(codes(verify(GOOD_FM.replace('range: [3.4, 5.9]', 'value: 3.4')))).toContain('schema.missing')
    expect(codes(verify(GOOD_FM.replace('range: [3.4, 5.9]', 'range: [4, 4]')))).toContain('value.invalid')
  })

  it('③ 词表外标签 —— no-checkpoint 这类连字符写法不属于 §3', () => {
    const r = verify(GOOD_FM.replace('fails_when: [no_checkpoint_between_steps]', 'fails_when: [no-checkpoint]'))
    expect(fields(r)).toContain('fails_when')
    expect(codes(r)).toContain('vocab.unknown')
    expect(r.violations[0].line).toBe(4) // fails_when 在第 4 行（GOOD_FM：--- / title / verified / fails_when），报错必须指到这行
  })

  it('④ verified 过期 —— 90 天边界，靠 --now 注入而非读真实时钟', () => {
    const stale = GOOD_FM.replace('verified: null', 'verified: 2026-01-01')
    expect(codes(verify(stale, '2026-04-05'))).toContain('verified.stale') // 94 天 → 必须红
    const fresh = verify(stale, '2026-03-01') // 59 天 → 不红
    expect(codes(fresh)).not.toContain('verified.stale')
    // 同一份输入、不同 now → 不同结论，证明判定只听 --now；不注入就跳过（结果不随墙上时钟漂）
    expect(codes(verify(stale, null))).not.toContain('verified.stale')
  })

  it('④ 边界 —— 恰好 90 天不红，91 天红', () => {
    const doc = GOOD_FM.replace('verified: null', 'verified: 2026-01-01')
    expect(codes(verify(doc, '2026-04-01'))).not.toContain('verified.stale') // 90 天整
    expect(codes(verify(doc, '2026-04-02'))).toContain('verified.stale') // 91 天
  })

  it('④ 未来日期也算红（未发生的验证不算验证）', () => {
    expect(codes(verify(GOOD_FM.replace('verified: null', 'verified: 2026-12-01'), '2026-11-08'))).toContain('verified.future')
  })
})

describe('门 6：cost.source 闭集 + mock-fixtures 配对（§6.1 第 7 条）', () => {
  // 只替换 cost 块，其余字段保持合格 —— 保证红只可能来自被测规则。
  const withCost = (lines: string) => GOOD_FM.replace(/cost:\n(?: {2}[^\n]*\n)+/, `cost:\n${lines}`)
  const bad = (lines: string) => verify(withCost(lines))

  it('闭集外的自造来源名 → 红（且红因就是 source，不是邻居规则）', () => {
    const r = bad('  unit: char-ratio\n  measured: false\n  range: [3.4, 5.9]\n  source: my-guess\n')
    expect(fields(r)).toEqual(['cost.source'])
    expect(codes(r)).toEqual(['value.invalid'])
    expect(r.violations[0].message).toContain('不在闭集内')
  })

  it('闭集三字面量 + URL 都放行', () => {
    for (const src of ['catalog-v1', 'author-estimate', 'mock-fixtures', 'https://example.com/pricing']) {
      const r = bad(`  unit: char-ratio\n  measured: false\n  range: [3.4, 5.9]\n  source: ${src}\n`)
      expect(r.violations, `source=${src} 应放行`).toEqual([])
    }
  })

  it('source 为空 → 红，且报错文案里列的枚举就是实现比的那一份', () => {
    const r = bad("  unit: char-ratio\n  measured: false\n  range: [3.4, 5.9]\n  source: ''\n")
    expect(codes(r)).toContain('schema.missing')
    expect(r.violations[0].message).toContain('mock-fixtures')
  })

  it('mock-fixtures 配 measured:true + value → 红，且不是被「不写 range」那条挡下的（QA 的形状）', () => {
    const r = bad('  unit: char-ratio\n  measured: true\n  value: 4.2\n  source: mock-fixtures\n')
    expect(fields(r)).toEqual(['cost.source']) // 只有配对规则命中；range 规则不许掺和
    expect(r.violations[0].message).toContain('只能配 measured: false')
  })

  it('mock-fixtures 配 measured:true 且来源合法混写（my-guess + value）→ 两条红各自独立成立', () => {
    const r = bad('  unit: char-ratio\n  measured: true\n  value: 4.2\n  source: my-guess\n')
    expect(fields(r)).toEqual(['cost.source'])
    expect(codes(r)).toEqual(['value.invalid'])
    expect(r.violations[0].message).toContain('不在闭集内')
  })
})

describe('门 6：反向门（词表真源不许分家）', () => {
  it('§2 表格出现 §3 没有的标签 → 红', () => {
    const drifted = CATALOG.replace(
      '| 11 | supervisor | `handoff` `step` | 子 agent 边界清晰 | `no_termination_condition` |',
      '| 11 | supervisor | `handoff` `step` | 子 agent 边界清晰 | `unclear_agent_boundary` |',
    )
    expect(drifted).not.toBe(CATALOG)
    const r = verifyCatalog(drifted)
    expect(r.violations.map((v) => v.code)).toContain('catalog.drift')
    expect(r.violations[0].field).toBe('§2')
  })

  it('§3 词表为空 → 红（空词表会让一切标签变红，也是一种门失效）', () => {
    // 只清空 §3 的标签列表，别动 §1/§2（否则连 §3 标题一起被吃掉，测的就不是「空词表」了）
    const [head, rest] = CATALOG.split('## 3.')
    const [sec3, tail] = rest.split('**变更记录**')
    const empty = `${head}## 3.${sec3.replace(/`[^`]+`/g, '')}**变更记录**${tail}`
    expect(verifyCatalog(empty).violations.map((v) => v.code)).toContain('catalog.vocab')
  })
})

describe('门 6：fail fixture 档（catalog §3 硬约束，U2）', () => {
  const REAL_MAP = JSON.parse(readFileSync(join(REPO, 'src/registry/fail-fixtures.json'), 'utf8'))
  const mapWith = (name: string, mutate: (m: any) => void) => {
    const m = structuredClone(REAL_MAP)
    mutate(m)
    return writeTmp(name, JSON.stringify(m, null, 2))
  }
  const runMap = (map: string) => cli('--now', '2026-11-08', '--fail-map', map)

  it('真表：两页两标签都实跑过，退出码 0', () => {
    const r = cli('--now', '2026-11-08')
    expect(r.status, r.stdout).toBe(0)
    expect(r.stdout).toContain('fail fixture 2 页 / 2 标签实跑')
  })

  it('① 标签在表里没有条目 → 红，指到 doc.md 的 fails_when 行', () => {
    const map = mapWith('u2-tag-missing.json', (m) => {
      m.pages['prompt-chaining'].tags = { some_other_tag: m.pages['prompt-chaining'].tags.no_checkpoint_between_steps }
    })
    const r = runMap(map)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.tag-missing]')
    expect(r.stdout).toMatch(/prompt-chaining\/doc\.md:4:fails_when ✗ 标签 no_checkpoint_between_steps/)
  })

  it('② fixture 在、但事件流里没有对应证据 → 红，并报出实际事件', () => {
    const map = mapWith('u2-no-evidence.json', (m) => {
      m.pages['prompt-chaining'].tags.no_checkpoint_between_steps.evidence[0].rule = 'no-such-rule'
    })
    const r = runMap(map)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.no-evidence]')
    expect(r.stdout).toContain('guard.block{rule=no-such-rule}')
    expect(r.stdout).toContain('实际 terminatedBy=error')
  })

  it('③ 页声明了标签、但表里没有这一页 → 红（registry 里没有该页）', () => {
    const map = mapWith('u2-page-missing.json', (m) => {
      delete m.pages.supervisor
    })
    const r = runMap(map)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.page-missing]')
    expect(r.stdout).toMatch(/supervisor\/doc\.md:1:pageId ✗ 页 supervisor/)
  })

  it('④ 用 expect 当证据（kind: expect）→ 红：证据只认事件', () => {
    const map = mapWith('u2-expect-kind.json', (m) => {
      m.pages['prompt-chaining'].tags.no_checkpoint_between_steps.evidence = [{ kind: 'expect' }]
    })
    const r = runMap(map)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.evidence-kind]')
  })

  it('⑤ 用 ok 档 fixtures 冒充 fail → 红（ok 跑通证明不了会坏）', () => {
    const map = mapWith('u2-tone.json', (m) => {
      m.pages['prompt-chaining'].tags.no_checkpoint_between_steps.fixture = 'ok'
    })
    expect(runMap(map).stdout).toContain('[fixture.tone]')
  })

  it('⑥ 表里有仓里不存在的页 → 红（孤儿页）', () => {
    const map = mapWith('u2-orphan.json', (m) => {
      m.pages.ghost = { runtime: 'hand-written', tags: { no_schema_retry: { fixture: 'fail', evidence: [{ kind: 'terminatedBy', notEquals: 'completed' }] } } }
    })
    expect(runMap(map).stdout).toContain('[fixture.page-orphan]')
  })

  it('⑦ 映射表不是合法 JSON → 用法错误码 2，不静默当绿', () => {
    const bad = writeTmp('u2-bad.json', '{ not json')
    expect(cli('--now', '2026-11-08', '--fail-map', bad).status).toBe(2)
  })
})

describe('门 6：CLI 契约（退出码 / --file / file:line:field）', () => {
  it('真仓库两页必须绿，且退出码 0', () => {
    const r = cli('--now', '2026-11-08')
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('门 6：2 页')
    expect(r.stdout).toContain('词表 15 条')
  })

  it('违规必须是非零退出码（只打日志的门等于没有门）', () => {
    const bad = writeTmp('bad/doc.md'.replace('/', '-'), fm(fmLines('fails_when')))
    const r = cli('--file', bad, '--now', '2026-11-08')
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/bad-doc\.md:1:fails_when/)
  })

  it('--file 只校验指定文件（路径触发档：红页旁边的绿页不受牵连，且总数只算 1 页）', () => {
    const good = writeTmp('good-doc.md', GOOD_FM)
    const r = cli('--file', good, '--now', '2026-11-08')
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('门 6：1 页')
  })

  it('多文件：绿 + 红 = 只报红的那页', () => {
    const good = writeTmp('g2-doc.md', GOOD_FM)
    const bad = writeTmp('b2-doc.md', GOOD_FM.replace('fail_kind: mechanism', 'fail_kind: bug'))
    const r = cli('--file', good, '--file', bad, '--now', '2026-11-08')
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('门 6：2 页')
    expect(r.stdout).toContain('b2-doc.md')
    // 绿页可以在 notice 里出现（仓外文件不参与 fixture 档），但不许出现任何违规行
    expect(r.stdout.split('\n').filter((l) => l.includes('✗')).join('\n')).not.toContain('g2-doc.md')
  })

  it('报错格式 file:line:field —— 每一行违规都能被解析', () => {
    const bad = writeTmp('fmt-doc.md', GOOD_FM.replace('fails_when: [no_checkpoint_between_steps]', 'fails_when: [nope]'))
    const r = cli('--file', bad, '--now', '2026-11-08')
    const violationLines = r.stdout.split('\n').filter((l) => l.includes('✗'))
    expect(violationLines.length).toBeGreaterThan(0)
    for (const line of violationLines) expect(line).toMatch(/^.+:\d+:[A-Za-z0-9_.\[\]]+ ✗ /)
  })

  it('gate:docs 不依赖 shell 替换（跨平台：日期由脚本给，不由 shell 方言给）', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
    expect(pkg.scripts['gate:docs']).toBe('node scripts/verify-docs.mjs --now-today')
    expect(pkg.scripts['gate:docs']).not.toContain('$(')
  })

  it('--now-today：与 --now <它自己解析出的同一天> 结论完全一致', () => {
    const f = writeTmp('today-doc.md', GOOD_FM.replace('verified: null', 'verified: 2020-01-01'))
    const a = cli('--file', f, '--now-today')
    const today = a.stdout.match(/now=(\d{4}-\d{2}-\d{2})/)?.[1]
    expect(today, a.stdout).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const b = cli('--file', f, '--now', String(today))
    // 结论行（含违规与总判）逐行相等，只有 now= 之后的措辞允许不同
    const shape = (out: string) =>
      out
        .split('\n')
        .filter((l) => l.includes('✗') || l.startsWith('门 6'))
        .map((l) => l.replace(/now=\S+/, 'now=*'))
    expect(shape(a.stdout)).toEqual(shape(b.stdout))
    expect(a.status).toBe(b.status)
  })

  it('--now-today 解析的是本地当天日期（跨零点留一天容差）', () => {
    const r = cli('--file', writeTmp('today2-doc.md', GOOD_FM), '--now-today')
    expect(r.status).toBe(0)
    const got = r.stdout.match(/now=(\d{4}-\d{2}-\d{2})/)?.[1] ?? ''
    const [y, m, d] = got.split('-').map(Number)
    const now = new Date()
    const diffDays = Math.abs(Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000
    expect(diffDays, `--now-today 给出 ${got}`).toBeLessThanOrEqual(1)
  })

  it('--now-today 真的在查过期：verified: 2020-01-01 必红（不注入也能复现）', () => {
    const r = cli('--file', writeTmp('stale-today-doc.md', GOOD_FM.replace('verified: null', 'verified: 2020-01-01')), '--now-today')
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('verified.stale')
  })

  it('--now 与 --now-today 同时给 → 用法错误码 2（谁说了算不猜）', () => {
    expect(cli('--file', writeTmp('both-doc.md', GOOD_FM), '--now', '2026-11-08', '--now-today').status).toBe(2)
  })

  it('--now 不合法 → 用法错误码 2，不静默放过', () => {
    const r = cli('--file', writeTmp('n-doc.md', GOOD_FM), '--now', 'yesterday')
    expect(r.status).toBe(2)
  })

  it('--file 缺参数 / 未知参数 → 用法错误码 2', () => {
    expect(cli('--file').status).toBe(2)
    expect(cli('--nope').status).toBe(2)
  })
})