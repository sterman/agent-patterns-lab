// 门 6 · doc.md 正文相对链接（静态检查）：页 12 ↔ 页 5 双向 404 的机制性防线。
//
// 这条卡要治的病：两条互链各少一级 `../`，双向 404，连续三张卡（写 / QA / 文档）都没发现 ——
// 页面、标签、fixtures 都有人管，唯独正文里的 `](...)` 从来没人解析。
// 本文件的判据：能解析（绿）· 解析不到（红，且指到行与真实 resolve 结果）·
// 分母取 registry（扫描器少扫一页必红）· 0 条链接时显式说出来（不许无声绿）。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkDocLinks, extractDocLinks, main, readRegistryPageIds } from '../scripts/verify-docs.mjs'

const REPO = resolve(import.meta.dirname, '..')
const NOW = '2026-11-08'
const PAGE_12 = 'src/scenarios/advanced/reflection/doc.md'
const PAGE_5 = 'src/scenarios/base/evaluator-optimizer/doc.md'

const tmpDirs: string[] = []
const tmpDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate6-links-'))
  tmpDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

interface Recorder {
  log: (m: string) => void
  error: (m: string) => void
  out: string
  err: string
}
const recorder = (): Recorder => {
  const r = { out: '', err: '', log: (m: string) => void (r.out += `${m}\n`), error: (m: string) => void (r.err += `${m}\n`) }
  return r as Recorder
}

const docOf = (rel: string) => ({ abs: join(REPO, rel), file: rel, text: readFileSync(join(REPO, rel), 'utf8') })

describe('门 6 · 相对链接抽取：只留「相对路径」这一种', () => {
  it('http(s) / mailto / 页内锚点 / 协议相对 / 纯查询 都不计，front-matter 整段不算正文', () => {
    const text = [
      '---',
      'title: x',
      'sources:',
      '  - url: https://example.com/a](b)',
      '---',
      '',
      '[a](x.md) [b](https://e.com) [c](#sec) [d](mailto:a@b.c) [e](//cdn/x) [f](x.md#frag) [g](?q=1)',
    ].join('\n')
    const links = extractDocLinks(text)
    expect(links.map((l) => l.pathPart)).toEqual(['x.md', 'x.md'])
    // 行号是**正文**里的真实行（第 7 行），锚点/查询被剥掉但行号不变
    expect(links.map((l) => l.line)).toEqual([7, 7])
    expect(links[1].target).toBe('x.md#frag')
  })
})

describe('门 6 · 两条真实互链（页 12 ↔ 页 5）必须能 resolve', () => {
  it('按各自 doc.md 所在目录 resolve 到盘上真实文件', () => {
    const docs = [docOf(PAGE_12), docOf(PAGE_5)]
    const r = checkDocLinks({ docs, registryIds: ['reflection', 'evaluator-optimizer'], fullScan: true })
    expect(r.violations, JSON.stringify(r.violations)).toEqual([])
    expect(r.total).toBe(2)
    expect(r.broken).toBe(0)
    expect(r.coverage).toBe('docs=2/2')
  })

  it('少一级 ../ 必红：报出 file:line 与「按本文件目录算出来」的路径', () => {
    const dir = tmpDir()
    // 与页 12↔页 5 的原始缺陷同形：少一级 ../ → advanced/base/... 这个目录根本不存在
    mkdirSync(join(dir, 'scenarios/advanced/reflection'), { recursive: true })
    const text = '---\ntitle: t\n---\n\n| [页 5](../base/evaluator-optimizer/doc.md) |\n'
    writeFileSync(join(dir, 'scenarios/advanced/reflection/doc.md'), text)
    const r = checkDocLinks({
      docs: [{ abs: join(dir, 'scenarios/advanced/reflection/doc.md'), file: 'adv/reflection/doc.md', text }],
      fullScan: false,
    })
    expect(r.total).toBe(1)
    expect(r.broken).toBe(1)
    expect(r.violations[0].code).toBe('link.unresolved')
    expect(r.violations[0].line).toBe(5)
    // 报错里带 must-have 的两件：原链接 + resolve 后的真实路径（能照着改）
    expect(r.violations[0].message).toContain('../base/evaluator-optimizer/doc.md')
    expect(r.violations[0].message).toContain('→')
    expect(r.violations[0].message).toContain('scenarios/advanced/base/evaluator-optimizer/doc.md')
  })
})

describe('门 6 · 分母护栏取 registry，不取扫描器', () => {
  it('registry 有页但没扫到 → 红（少扫一页 = 假绿）', () => {
    const dir = tmpDir()
    const docs = [{ abs: join(dir, 'a/doc.md'), file: 'a/doc.md', text: 'no links here\n' }]
    const r = checkDocLinks({ docs, registryIds: ['a', 'b'], fullScan: true })
    expect(r.coverage).toBe('docs=1/2')
    const missing = r.violations.filter((v) => v.code === 'links.page-missing')
    expect(missing).toHaveLength(1)
    expect(missing[0].message).toContain('b')
  })

  it('扫描结果里多出来的页只打 notice，不进 registry 分母（副本/未接线页不许造成假红）', () => {
    const dir = tmpDir()
    const docs = [
      { abs: join(dir, 'a/doc.md'), file: 'a/doc.md', text: 'x\n' },
      { abs: join(dir, 'copy-demo/doc.md'), file: 'copy-demo/doc.md', text: 'x\n' },
    ]
    const r = checkDocLinks({ docs, registryIds: ['a'], fullScan: true })
    expect(r.violations).toEqual([])
    expect(r.coverage).toBe('docs=1/1')
    expect(r.notices.some((n) => n.message.includes('copy-demo'))).toBe(true)
  })

  it('解析不出分母（registry 页集合为空）→ 红，不许判绿', () => {
    const dir = tmpDir()
    const r = checkDocLinks({ docs: [{ abs: join(dir, 'a/doc.md'), file: 'a/doc.md', text: 'x\n' }], registryIds: [], fullScan: true })
    expect(r.violations.some((v) => v.code === 'links.registry')).toBe(true)
  })

  it('相对链接 0 条时显式说出来（不是无声绿）', () => {
    const dir = tmpDir()
    const r = checkDocLinks({ docs: [{ abs: join(dir, 'a/doc.md'), file: 'a/doc.md', text: 'x\n' }], fullScan: false })
    expect(r.total).toBe(0)
    expect(r.notices.some((n) => n.message.includes('相对链接 0 条'))).toBe(true)
  })
})

describe('门 6 · 真仓库集成：汇总行带相对链接计数', () => {
  it('全量离线 → EXIT=0，相对链接 2 条 / 违规 0 条，docs=16/16', async () => {
    const rec = recorder()
    const code = await main(['--now', NOW], rec)
    expect(code, rec.out + rec.err).toBe(0)
    expect(rec.out).toContain('相对链接 2 条 / 违规 0 条')
    expect(rec.out).toContain('docs=16/16')
    expect(rec.out).toContain('门 6：16 页')
  })

  it('--file 里带一条解析不到的相对链接 → EXIT=1，违规行指到该行并给 resolve 结果', async () => {
    const dir = tmpDir()
    const bad = join(dir, 'bad-link.md')
    writeFileSync(bad, '---\ntitle: t\n---\n\n见 [缺页](gone/doc.md)\n')
    const rec = recorder()
    const code = await main(['--file', bad, '--now', NOW], rec)
    expect(code).toBe(1)
    const line = rec.out.split('\n').find((l) => l.includes('✗') && l.includes('link.unresolved'))
    expect(line, rec.out).toBeTruthy()
    expect(line).toContain(':5:link ✗ ')
    expect(line).toContain('→')
    expect(line).toContain('gone/doc.md')
  })
})