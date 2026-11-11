// C1 · 场景说明面板的数据层与渲染层判据（docs/proposals/2026-11-11-v6-ui-live-llm.md 的 C1 第 4 条）。
//
// 这里判三件事，都跟「组件里有没有偷偷手写一份说明」直接相关：
//   ① 切块**无损**：`preamble + blocks[].markdown` 必须逐字拼回 doc.md 的正文 —— 组件的说明文本
//      只要有一句不是从 registry 的 `?raw` 来的，这里就拼不回去。
//   ② front-matter 不进正文：`verified:` / `fails_when:` / `sources:` 是门 6 的机器字段，页面上不该出现。
//   ③ 渲染结果 == 原文：抽 `react` 页把渲染出的纯文本与 doc.md 正文逐字比对（去 markdown 标记后相等）。
import { describe, expect, it } from 'vitest'
import { scenarios } from '../src/registry'
import { slugify, splitDocSections, stripFrontMatter } from '../src/render/docSections'
import { renderDoc } from '../src/render/docRender'

function page(id: string) {
  const found = scenarios.find((s) => s.id === id)
  if (!found) throw new Error(`registry 里没有页 ${id}`)
  return found
}

/** HTML → 纯文本（块级标签折成一个空格、行内标签直接去掉；再解实体、折叠空白）。 */
function htmlText(html: string): string {
  return html
    .replace(/<\/(p|li|h[1-6]|blockquote|pre|tr|div|section)>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** markdown 正文 → 纯文本（去标题行、去行内标记、折叠空白）。与 htmlText 同一把尺子。 */
function markdownText(body: string): string {
  return body
    .split('\n')
    .filter((line) => !line.startsWith('## '))
    .join('\n')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

describe('C1 · front-matter 必须剥掉（不然 YAML 会显示在说明面板里）', () => {
  it('react 页：front 有 title / fails_when，正文一个字都不含这些机器字段', () => {
    const doc = page('react').doc
    const { front, body } = stripFrontMatter(doc)
    expect(front.startsWith('---\n')).toBe(true)
    expect(front).toContain('title: ReAct')
    expect(front).toContain('fails_when:')
    for (const field of ['verified:', 'fails_when:', 'fail_kind:', 'injected_globals:', 'cost:', 'sources:', 'tools:']) {
      expect(body.includes(field), `正文里出现 front-matter 字段 ${field}`).toBe(false)
    }
    expect(body.trimStart().startsWith('## 这个模式解决什么'), `正文开头不是二级标题：${body.slice(0, 40)}`).toBe(true)
  })

  it('分母护栏：16 页每一页都有 front-matter，且都能切出至少 1 块', () => {
    expect(scenarios.length).toBe(16)
    const bad: string[] = []
    for (const s of scenarios) {
      const parts = splitDocSections(s.doc)
      if (parts.front.length === 0) bad.push(`${s.id}：没有 front-matter`)
      if (parts.blocks.length === 0) bad.push(`${s.id}：没有二级标题块`)
      if (parts.blocks.some((b) => b.title.length === 0)) bad.push(`${s.id}：有空标题`)
    }
    expect(bad, `这些页面切不出说明面板：\n${bad.join('\n')}`).toEqual([])
  })
})

describe('C1 · 切块无损：blocks 必须能逐字拼回正文（组件手写副本会在这里现形）', () => {
  it('preamble + 各块 markdown == 正文（16 页全量）', () => {
    const broken: string[] = []
    for (const s of scenarios) {
      const parts = splitDocSections(s.doc)
      const rebuilt = parts.preamble + parts.blocks.map((b) => b.markdown).join('')
      if (rebuilt !== parts.body) {
        broken.push(`${s.id}：重拼 ${rebuilt.length} 字符 ≠ 正文 ${parts.body.length} 字符`)
      }
    }
    expect(broken, `以下页面的分块拼不回原文：\n${broken.join('\n')}`).toEqual([])
  })

  it('块 id 在页内唯一（锚点导航不会指错块）', () => {
    const dupes: string[] = []
    for (const s of scenarios) {
      const ids = splitDocSections(s.doc).blocks.map((b) => b.id)
      if (new Set(ids).size !== ids.length) dupes.push(`${s.id}: ${ids.join(' / ')}`)
    }
    expect(dupes, `这些页面的块锚点重复：\n${dupes.join('\n')}`).toEqual([])
  })

  it('代码围栏里的 `## ` 不算标题（合成用例：现在 16 页没代码块，但不能靠「现在没有」）', () => {
    const doc = ['---', 'title: x', '---', '', '## 真标题', '```', '## 这不是标题', '```', '正文'].join('\n')
    const parts = splitDocSections(doc)
    expect(parts.blocks.map((b) => b.title)).toEqual(['真标题'])
  })
})

describe('C1 · 渲染层：react 页的说明文本与 doc.md 正文一致', () => {
  const doc = page('react').doc

  it('切成 2 块：这个模式解决什么 / 何时失效', () => {
    const parts = splitDocSections(doc)
    expect(parts.blocks.map((b) => b.title)).toEqual(['这个模式解决什么', '何时失效'])
  })

  it('渲染结果去标签后 == 正文去标题/去 markdown 标记（逐字相等，不是「包含关键词」）', () => {
    const rendered = renderDoc(doc)
    const got = htmlText(rendered.blocks.map((b) => b.html).join(''))
    const want = markdownText(rendered.parts.body)
    expect(got).toBe(want)
  })

  it('标题由组件渲染：块 HTML 里没有 h2（避免标题重复两遍）', () => {
    const rendered = renderDoc(doc)
    for (const block of rendered.blocks) expect(block.html.includes('<h2')).toBe(false)
  })

  it('渲染结果里不出现 front-matter 的机器字段名', () => {
    const rendered = renderDoc(doc)
    const text = htmlText(rendered.blocks.map((b) => b.html).join(''))
    for (const field of ['verified', 'fails_when', 'fail_kind', 'injected_globals', 'source: mock-fixtures']) {
      expect(text.includes(field), `说明面板里出现了 ${field}`).toBe(false)
    }
  })

  it('html:false —— doc 里的裸 HTML 被转义（说明面板不做第二套 HTML 渲染器）', () => {
    const doc = ['---', 'title: x', '---', '', '## 块', '<script>alert(1)</script>'].join('\n')
    const rendered = renderDoc(doc)
    expect(rendered.blocks[0].html.includes('<script')).toBe(false)
    expect(rendered.blocks[0].html).toContain('&lt;script&gt;')
  })
})

describe('C1 · 锚点片段（slugify）', () => {
  it('中文保留、空白与标点折成 -，首尾不留 -', () => {
    expect(slugify('这个模式解决什么')).toBe('这个模式解决什么')
    expect(slugify('为什么 `stepRatio` 看不见超支 —— 本页最重要的一行')).toBe('为什么-stepRatio-看不见超支-本页最重要的一行')
    expect(slugify('   ')).toBe('block')
  })
})