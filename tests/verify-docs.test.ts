// 门 6 的自测：验收条件见 docs/acceptance-gates.md §6.0。
// 这里的用例不是「脚本能跑」，而是「每一类红都真的红、且报错能定位到 file:line:field」。
// 四类下限（字段缺失 / 值非法 / 词表外 / verified 过期）各一条，外加词表漂移与退出码。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkEntrypoints, checkKinds } from '../scripts/lib/fail-fixtures.mjs'
import { parseVocab, verifyCatalog, verifyDoc } from '../scripts/verify-docs.mjs'
import { AUTHOR_ESTIMATE_BANNER_TEXT } from '../src/render/banners'
import { gateSpawn } from './helpers/gate-spawn'

const REPO = resolve(import.meta.dirname, '..')
const SCRIPT = join(REPO, 'scripts/verify-docs.mjs')
const CATALOG = readFileSync(join(REPO, 'docs/pattern-catalog.md'), 'utf8')
const { vocab } = parseVocab(CATALOG)
// 真映射表：多处用例以它为基线做注入，放在模块级，避免各 describe 各抄一份。
const REAL_MAP = JSON.parse(readFileSync(join(REPO, 'src/registry/fail-fixtures.json'), 'utf8'))

const GOOD_FM = `---
title: 测试页
verified: null
fails_when: [hidden_branch_dependency]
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
// 30s 上限 + [gate-diag] 诊断在 helper 里（t_b9e695c3），这里只管传参。
const cli = (...args: string[]) => gateSpawn(args, { script: SCRIPT })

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
    const r = verify(GOOD_FM.replace('fails_when: [hidden_branch_dependency]', 'fails_when: [no-checkpoint]'))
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

  it('source=author-estimate → 放行但打 notice，且文案逐字引用 §6.1（改写成「估算」就红）', () => {
    const r = bad('  unit: char-ratio\n  measured: false\n  range: [3.4, 5.9]\n  source: author-estimate\n')
    expect(r.violations).toEqual([])
    const srcNotices = r.notices.filter((n: { field: string }) => n.field === 'cost.source')
    expect(srcNotices, 'author-estimate 必须打一条人审 notice').toHaveLength(1)
    // 文案真源是 src/render/banners.ts 的 AUTHOR_ESTIMATE_BANNER_TEXT（§6.1 第 7 条钉死）。
    // notice 是给人审看的指路牌：指错文案等于让人去核对另一句话，所以这里直连真源常量，不抄副本。
    expect(srcNotices[0].message).toContain(AUTHOR_ESTIMATE_BANNER_TEXT)
    expect(srcNotices[0].message).not.toContain('估算')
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
    // 锚定「行 11 的最后一个单元格」而不写死列数：v5.15 给 §1/§2 表格加了 `落地` / `doc` 两列，
    // 这条反向门要证明的是「表里的标签必须 ⊆ §3」，不该因为排版加列而变红（也不该靠改测试来“修”）。
    const drifted = CATALOG.replace(
      /^(\| 11 \| supervisor \|.*\| )`no_termination_condition`( \|)$/m,
      '$1`unclear_agent_boundary`$2',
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
  const mapWith = (name: string, mutate: (m: any) => void) => {
    const m = structuredClone(REAL_MAP)
    mutate(m)
    return writeTmp(name, JSON.stringify(m, null, 2))
  }
  const runMap = (map: string) => cli('--now', '2026-11-08', '--fail-map', map)

  it('真表：20 页 29 标签都实跑过，退出码 0', () => {
    const r = cli('--now', '2026-11-08')
    expect(r.status, r.stdout).toBe(0)
    expect(r.stdout).toContain('门 6：20 页')
    expect(r.stdout).toContain('fixtures=29/29')
  })

  it('① 标签在表里没有条目 → 红，指到 doc.md 的 fails_when 行', () => {
    const map = mapWith('u2-tag-missing.json', (m) => {
      m.pages['prompt-chaining'].tags = { some_other_tag: m.pages['prompt-chaining'].tags.no_checkpoint_between_steps }
    })
    const r = runMap(map)
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.tag-missing]')
    // 行号 5：front-matter 第 3 行是双栈的 `stacks:` 行（K1 新增，doc 是页级资产），fails_when 顺移到第 5 行。
    expect(r.stdout).toMatch(/prompt-chaining\/doc\.md:5:fails_when ✗ 标签 no_checkpoint_between_steps/)
  })

  it('② fixture 在、但事件流里没有对应证据 → 红，并报出实际事件', () => {
    // 指向 mechanism 条目（no_schema_retry，绑通用 fail）：silent 条目的 evidence[0] 是 terminatedBy，
    // 没有 rule 字段可改 —— 改它只会测到别的规则。
    const map = mapWith('u2-no-evidence.json', (m) => {
      m.pages['prompt-chaining'].tags.no_schema_retry.evidence[0].rule = 'no-such-rule'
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
  it('真仓库 20 页必须绿，且退出码 0', () => {
    const r = cli('--now', '2026-11-08')
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('门 6：20 页')
    expect(r.stdout).toContain('词表 15 条')
  })

  it('汇总行必须同时带 langgraph 与 ai-sdk 两个版本 token（缺一个即红）', () => {
    // 2026-11-23（K9 补账 D3）：双栈的重试面各有判据 —— ai-sdk 栈靠源码里显式 `maxRetries: 0`
    // （tests/dual-stack-pages.test.ts 的正面锚点），langgraph 栈靠「无 retryPolicy」。汇总行只写
    // langgraph 一个版本时，另一栈看起来像没人读。版本一律取「已装包 package.json 的实测值」，
    // 断言也按实测值比 —— 写死 7.0.173 会让升级日变成假红。
    const installed = (rel: string) => JSON.parse(readFileSync(join(REPO, rel), 'utf8')).version as string
    const lgVersion = installed('node_modules/@langchain/langgraph/package.json')
    const aiVersion = installed('node_modules/ai/package.json')
    const r = cli('--now', '2026-11-08')
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout, `汇总行缺 langgraph ${lgVersion}`).toContain(`langgraph ${lgVersion}`)
    expect(r.stdout, `汇总行缺 ai-sdk ${aiVersion} 自检（删掉这半个 token 这条就红）`).toContain(`ai-sdk ${aiVersion} 自检`)
    expect(r.stdout).toMatch(/framework=3\/3（langgraph \S+；ai-sdk \S+ 自检）/)
  })

  it('违规必须是非零退出码（只打日志的门等于没有门）', () => {
    const bad = writeTmp('bad/doc.md'.replace('/', '-'), fm(fmLines('fails_when')))
    const r = cli('--file', bad, '--now', '2026-11-08')
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/bad-doc\.md:1:fails_when/)
  })

  it('--file 只校验指定文件（路径触发档：红页旁边的绿页不受牵连，且总数只算 1 页）', () => {
    const good = writeTmp('good-doc.md', GOOD_FM)
    // 仓外 doc 必须用 --page 绑页：绑不上就没有 fail fixture 可验，门不许当绿放过（A7）
    const r = cli('--file', good, '--page', 'parallelization', '--now', '2026-11-08')
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('门 6：1 页')
  })

  it('--file 撞上 author-estimate → stdout 的 note 行带 §6.1 逐字文案（notice 仍不进退出码）', () => {
    const f = writeTmp('author-estimate-doc.md', GOOD_FM.replace('  source: mock-fixtures', '  source: author-estimate'))
    const r = cli('--file', f, '--page', 'parallelization', '--now', '2026-11-08')
    expect(r.status, 'notice 不许改退出码').toBe(0)
    expect(r.stdout).toContain('cost.source')
    expect(r.stdout).toContain(AUTHOR_ESTIMATE_BANNER_TEXT)
    expect(r.stdout).not.toContain('估算')
  })

  it('多文件：绿 + 红 = 只报红的那页', () => {
    const good = writeTmp('g2-doc.md', GOOD_FM)
    const bad = writeTmp('b2-doc.md', GOOD_FM.replace('fail_kind: mechanism', 'fail_kind: bug'))
    const r = cli('--file', good, '--page', 'parallelization', '--file', bad, '--page', 'parallelization', '--now', '2026-11-08')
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
    const r = cli('--file', writeTmp('today2-doc.md', GOOD_FM), '--page', 'parallelization', '--now-today')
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

describe('门 6：A6 分档 —— silent 走 completed + quality-gate，其余走 notEquals', () => {
  // A11：silent 标签绑专项档（非通用 fail）—— 同页多档时两档的 trace 必须分开跑。
  const silentEntry = {
    fixture: 'failSilent',
    fail_kind: 'silent',
    evidence: [
      { kind: 'terminatedBy', equals: 'completed' },
      { kind: 'guard.block', rule: 'quality-gate:no-checkpoint_between_steps' },
    ],
  }
  const page = (kinds: string[], tags: Record<string, any>) => ({
    pageId: 'p',
    file: 'p/doc.md',
    tags: Object.keys(tags).map((t) => ({ tag: t, line: 3 })),
    kinds,
  })
  const mapOf = (tags: Record<string, any>) => ({ pages: { p: { runtime: 'hand-written', tags } } } as any)

  it('合规 silent 条目 → 零违规（P0 的正面判据：这些页本来"写不出合规证据"）', () => {
    expect(checkKinds(mapOf({ t: silentEntry }), [page(['silent'], { t: silentEntry })])).toEqual([])
  })

  it('多值页里每档各有一条标签才绿（子集按集合比，不按字符串相等比）', () => {
    const mech = {
      fixture: 'fail',
      fail_kind: 'mechanism',
      // A12：mechanism 还要一条定位证据（本用例只比 checkKinds，不跑 trace）
      evidence: [
        { kind: 'terminatedBy', notEquals: 'completed' },
        { kind: 'guard.block', rule: 'checkpoint-failed' },
      ],
    }
    const tags = { s: silentEntry, m: mech }
    expect(checkKinds(mapOf(tags), [page(['silent', 'mechanism'], tags)])).toEqual([])
  })

  it('对称覆盖（A11/H2）：多值页只写 silent 一条 → 红，mechanism 那档无人演示就是假绿', () => {
    const v = checkKinds(mapOf({ t: silentEntry }), [page(['silent', 'mechanism'], { t: silentEntry })])
    expect(v.map((x) => x.code)).toEqual(['fixture.evidence-kind'])
    expect(v[0].message).toContain('没有任何一条标签归属这一档')
    expect(v[0].message).toContain('mechanism')
  })

  it('silent 条目缺 quality-gate 前缀的 guard.block → 红', () => {
    const bad = { ...silentEntry, evidence: [{ kind: 'terminatedBy', equals: 'completed' }, { kind: 'guard.block', rule: 'checkpoint-failed' }] }
    const v = checkKinds(mapOf({ t: bad }), [page(['silent'], { t: bad })])
    expect(v.map((x) => x.code)).toEqual(['fixture.evidence-kind'])
    expect(v[0].message).toContain('quality-gate:')
  })

  it('多值页里 mechanism 条目仍必须 notEquals: completed（A6 不许把全页条目都改成 completed）', () => {
    const mech = {
      fixture: 'fail',
      fail_kind: 'mechanism',
      // A12：定位证据给上，才只剩「没跑完」这一条违规（否则会多报一条 evidence-weak）
      evidence: [
        { kind: 'terminatedBy', equals: 'completed' },
        { kind: 'guard.block', rule: 'checkpoint-failed' },
      ],
    }
    const v = checkKinds(mapOf({ t: mech }), [page(['silent', 'mechanism'], { t: mech })])
    // 三条：mechanism 条目缺 notEquals + 该页没有 silent 条目 + 该页没有专项档（后两条是页级规则，独立成立）
    expect(v.map((x) => x.code)).toEqual(['fixture.evidence-weak', 'fixture.evidence-kind', 'fixture.tone'])
    expect(v[0].message).toContain('terminatedBy ≠ completed')
  })

  it('doc 含 silent 但表里没有一条 silent 形态条目 → 红（§9.1 的 quality-gate fixture 无落地处）', () => {
    const mech = {
      fixture: 'fail',
      fail_kind: 'mechanism',
      // A12：定位证据给上，违规只剩「该页没有 silent 形态条目」那两条
      evidence: [
        { kind: 'terminatedBy', notEquals: 'completed' },
        { kind: 'guard.block', rule: 'checkpoint-failed' },
      ],
    }
    const v = checkKinds(mapOf({ t: mech }), [page(['silent', 'mechanism'], { t: mech })])
    expect(v.map((x) => x.code)).toEqual(['fixture.evidence-kind', 'fixture.tone'])
    expect(v[0].message).toContain('quality-gate')
  })

  it('条目 fail_kind 不是该页的子集 → 红；一条证据同时 silent + mechanism → 红（互斥）', () => {
    const outside = { ...silentEntry, fail_kind: 'model-flake' }
    const v1 = checkKinds(mapOf({ t: outside }), [page(['silent'], { t: outside })])
    expect(v1[0].code).toBe('fixture.evidence-kind')
    expect(v1[0].message).toContain('不是该页 doc fail_kind')
    const both = { ...silentEntry, fail_kind: ['silent', 'mechanism'] }
    const v2 = checkKinds(mapOf({ t: both }), [page(['silent', 'mechanism'], { t: both })])
    expect(v2.map((x) => x.message).join(' ')).toContain('互斥')
  })

  it('实跑侧：单档 mechanism 页（supervisor）写 silent 形态 → CLI 红（不是该页 doc fail_kind + no-evidence 带 why）', () => {
    // 用 supervisor 而不是 prompt-chaining：后者 doc 现在同时含 silent，
    // 把条目改成 silent 反而落在子集内，「不是该页 doc fail_kind」那条红就不会出现。
    const m: any = JSON.parse(JSON.stringify(REAL_MAP))
    const e = m.pages.supervisor.tags['no_termination_condition']
    e.fail_kind = 'silent'
    e.evidence = [
      { kind: 'terminatedBy', equals: 'completed' },
      { kind: 'guard.block', rule: 'quality-gate:no-termination-condition' },
    ]
    const r = cli('--now', '2026-11-08', '--fail-map', writeTmp('u2-silent.json', JSON.stringify(m)))
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.evidence-kind]')
    expect(r.stdout).toContain('不是该页 doc fail_kind')
    expect(r.stdout).toMatch(/条目 why：/)
  })
})

describe('门 6：A7 计数守恒 + 跳过态可区分', () => {
  const fixturesToken = (out: string) => out.match(/fixtures=(\S+?)，/)?.[1] ?? ''

  it('仓外 doc 声明 2 个标签却没绑页 → 红，fixtures=0/2（QA 那条反例，以前是本句有歧义的绿）', () => {
    const two = writeTmp('u2-two_tags.md', GOOD_FM.replace('[hidden_branch_dependency]', '[hidden_branch_dependency, no_termination_condition]'))
    const r = cli('--file', two, '--now', '2026-11-08')
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.coverage-mismatch]')
    expect(fixturesToken(r.stdout)).toBe('0/2')
  })

  it('同一份 doc 用 --page 绑页后 → 绿，fixtures=1/1；两种状态的 token 逐字节不同', () => {
    const one = writeTmp('u2-one_tag.md', GOOD_FM)
    const r = cli('--file', one, '--page', 'parallelization', '--now', '2026-11-08')
    expect(r.status, r.stdout).toBe(0)
    expect(fixturesToken(r.stdout)).toBe('1/1')
    // 防回归：谁把「跳过/没绑」与「实跑」合并成一句话，这条先红
    const unbound = cli('--file', writeTmp('u2-two_tags2.md', GOOD_FM.replace('[hidden_branch_dependency]', '[hidden_branch_dependency, no_termination_condition]')), '--now', '2026-11-08')
    expect(fixturesToken(r.stdout)).not.toBe(fixturesToken(unbound.stdout))
  })

  it('--page 绑到不存在的页 → 红（不许拿不存在的页冒充证据）', () => {
    const r = cli('--file', writeTmp('u2-badbind.md', GOOD_FM), '--page', 'ghost-page', '--now', '2026-11-08')
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('[fixture.page-missing]')
    expect(r.stdout).toContain('绑定失败')
  })

  it('--page 不跟在 --file 后面 / 重复绑 → 用法错误码 2', () => {
    expect(cli('--page', 'prompt-chaining').status).toBe(2)
    expect(cli('--file', writeTmp('u2-dup.md', GOOD_FM), '--page', 'a', '--page', 'b').status).toBe(2)
  })
})

describe('门 6：A8 入口自检 —— --fail-map 只是测试注入面', () => {
  const pkg = (scripts: Record<string, string>) => ({ scripts })

  it('真 package.json 通过自检（gate:docs 只带 --now-today，verify 串门）', () => {
    expect(checkEntrypoints(JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')))).toEqual([])
  })

  it('gate:docs 带 --fail-map → 红（手写一份好表就能骗绿，必须挡在入口）', () => {
    const v = checkEntrypoints(pkg({ 'gate:docs': 'node scripts/verify-docs.mjs --now-today --fail-map x.json', verify: 'pnpm test && pnpm gate:docs' }))
    expect(v.map((x) => x.code)).toEqual(['fixture.map-override'])
  })

  it('verify 绕过 gate:docs（或不串门）→ 红', () => {
    expect(checkEntrypoints(pkg({ 'gate:docs': 'node scripts/verify-docs.mjs --now-today', verify: 'pnpm test && pnpm build' })).map((x) => x.code)).toEqual(['fixture.map-override'])
    expect(checkEntrypoints(pkg({ 'gate:docs': 'node scripts/verify-docs.mjs --now-today', verify: 'pnpm test && pnpm gate:docs --fail-map y.json' })).length).toBe(1)
  })
})

describe('门 6：A9 变异测试 —— 真表改一字必红，改回必绿', () => {
  const mutations: [string, (m: any) => void][] = [
    ['guard.block 的 rule 改一字', (m) => (m.pages['prompt-chaining'].tags.no_schema_retry.evidence[0].rule += 'x')],
    // 哪一页用 note 定位由真表说了算，不写死页名：写死会在证据形态升级（如 §1.1 把 note 换成
    // guard.block）时静默变成「改了一个不存在的字段」，变异测试照样绿 —— 那是最糟的假绿。
    ['note 的 contains 改一字', (m) => {
      const entry = Object.values<any>(m.pages)
        .flatMap((p: any) => Object.values<any>(p.tags))
        .map((t: any) => t.evidence.find((e: any) => e.kind === 'note'))
        .find(Boolean)
      if (!entry) throw new Error('真表里没有 note 证据可变异：先确认还有页用 note 定位')
      entry.contains += 'x'
    }],
    ['terminatedBy 的 notEquals 换成 equals（mechanism 页不许）', (m) => {
      const ev = m.pages['prompt-chaining'].tags.no_schema_retry.evidence[1]
      delete ev.notEquals
      ev.equals = 'completed'
    }],
  ]

  for (const [name, mutate] of mutations) {
    it(`${name} → 红`, () => {
      const m: any = JSON.parse(JSON.stringify(REAL_MAP))
      mutate(m)
      const r = cli('--now', '2026-11-08', '--fail-map', writeTmp(`u2-mut-${mutations.findIndex((x) => x[0] === name)}.json`, JSON.stringify(m)))
      expect(r.status).toBe(1)
      expect(r.stdout).toMatch(/\[fixture\.(no-evidence|evidence-weak)\]/)
    })
  }

  it('一字不改 → 绿（同一命令、同一时钟，只差那一个字）', () => {
    const r = cli('--now', '2026-11-08', '--fail-map', writeTmp('u2-mut-none.json', JSON.stringify(REAL_MAP)))
    expect(r.status, r.stdout).toBe(0)
  })
})
