// 视觉修一轮（t_fb989b82）+ 视觉收尾 v2（t_ed11078f）：滚动条看不见 / 分割线太淡 / 六个区域标题不统一 /
// 页面主标题与区域标题同字号 / 分割线只有一级。
//
// 判据分七组，全部只判**事实**（不判「文案好看」），每条都带分母守卫：
//   ① 六区域：六个组件各自 SSR 出恰好一个 data-region 与一个标题（顶栏 page-title，其余 region-title）；
//      跨六个区域合计 page-title 1 个、region-title 5 个；源码层取值集合恰好六个；
//   ② 一处定义：.region-title / .page-title 全仓都只在 App.vue 定义一次，
//      region-title = 15px/700/1.3、page-title = 18px/700/1.3，组件里不再给标题写字号；
//   ③ 滚动条：显式 token + webkit 伪元素，且全仓没有任何「隐藏滚动条」的写法；横向滚动容器仍在；
//   ④ 分割线：5 处走 --split-w/--split-color，线色分两级（--line 内部细线 ≥2:1 / --line-strong 区域边界 ≥3:1），
//      拖拽命中 --split-hit ≥ 8；
//   ⑤ 12px 零命中；
//   ⑥ 六区域分色：浅/暗两套齐备、互不相同、WCAG 对比度 ≥4.5（值写进失败信息）；
//   ⑦ 视觉等高：六个标题行都挂 region-head（且 min-height 一处在 App.vue 给）。
//
// 风格照 tests/ui-shell.test.ts / tests/twin-view.test.ts：读源码 + createSSRApp + renderToString 真渲染，
// 本仓没有 jsdom / @vue/test-utils。
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import AppShell from '../src/components/AppShell.vue'
import ScenarioTree from '../src/components/ScenarioTree.vue'
import DocPanel from '../src/components/DocPanel.vue'
import CodePane from '../src/components/CodePane.vue'
import ChatPane from '../src/components/ChatPane.vue'
import MessagePane from '../src/components/MessagePane.vue'

// src/env.d.ts 把 *.vue 声明成 `unknown`（只给 tsc 一个占位），SSR 用例里要真当组件渲染，
// 所以在这里显式收窄成 Component —— 与 ui-shell / twin-view 同一处理，不改全局声明。
const asComp = (c: unknown) => c as Component
const Shell = asComp(AppShell)
const Tree = asComp(ScenarioTree)
const Doc = asComp(DocPanel)
const Code = asComp(CodePane)
const Chat = asComp(ChatPane)
const Msg = asComp(MessagePane)

const REPO = resolve(import.meta.dirname, '..')
const SRC = join(REPO, 'src')
const APP_VUE = join(SRC, 'App.vue')

/** 子串出现次数（分母护栏全靠它：数不出来就等于没断言）。 */
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

function ssr(comp: Component, props: Record<string, unknown>): Promise<string> {
  return renderToString(createSSRApp({ render: () => h(comp, props) }))
}

/** src/** 下全部 .vue / .ts / .css（判据要扫的是「源码层」，不是某一两个文件）。 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else if (/\.(vue|ts|css)$/.test(entry.name)) out.push(p)
  }
  return out
}

const ALL_SRC = walk(SRC)

/** 选择器块体（`selector { … }` 里的 …，不含嵌套块 —— 本文件的样式块都不嵌套）。 */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function ruleBody(css: string, selector: string): string | null {
  const m = css.match(new RegExp(`${escapeRe(selector)}\\s*\\{([^{}]*)\\}`))
  return m ? m[1] : null
}
function ruleBodies(css: string, selector: string): string[] {
  return [...css.matchAll(new RegExp(`${escapeRe(selector)}\\s*\\{([^{}]*)\\}`, 'g'))].map((m) => m[1])
}

/** 取 `@media (…) { … }` 的内文（成对括号匹配，嵌套块也切得准）。 */
function mediaInner(css: string, query: string): string[] {
  const out: string[] = []
  let from = 0
  for (;;) {
    const at = css.indexOf(query, from)
    if (at < 0) return out
    const open = css.indexOf('{', at)
    let depth = 0
    let end = -1
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1
      else if (css[i] === '}') {
        depth -= 1
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    if (end < 0) return out
    out.push(css.slice(open + 1, end))
    from = end + 1
  }
}

const REGIONS = ['header', 'tree', 'doc', 'code', 'chat', 'state'] as const
type Region = (typeof REGIONS)[number]

const APP_SOURCE = readFileSync(APP_VUE, 'utf8')
const appCss = APP_SOURCE.slice(APP_SOURCE.indexOf('<style>') + '<style>'.length)
const DARK_QUERY = '@media (prefers-color-scheme: dark)'
const DARK_BLOCKS = mediaInner(appCss, DARK_QUERY)
// 浅色块 = 去掉所有暗色媒体查询后的样式；暗色块 = 那几段内文的拼接。
const LIGHT_CSS = DARK_BLOCKS.reduce((css, inner) => {
  const start = css.indexOf(inner)
  return start < 0 ? css : `${css.slice(0, start)}${css.slice(start + inner.length)}`
}, appCss)
const DARK_CSS = DARK_BLOCKS.join('\n')

const TINT_RE = /\[data-region='([a-z]+)'\]\s*\{\s*--region-tint:\s*(#[0-9a-fA-F]{6})\s*;?\s*\}/g
const tintsIn = (css: string) => new Map([...css.matchAll(TINT_RE)].map((m) => [m[1] as Region, m[2] as string]))

/** WCAG 2.x 相对亮度与对比度（值直接进断言失败信息，红了不用再手算）。 */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

interface RegionCase {
  region: Region
  file: string
  comp: Component
  props: Record<string, unknown>
  tag: 'h1' | 'h2'
  heading: string
  /** 标题类：顶栏是页面主标题（page-title），其余五个区域是区域标题（region-title）。 */
  cls: 'page-title' | 'region-title'
}

const TREE_ITEMS = [
  { id: 'a', title: '甲', section: '基础' },
  { id: 'b', title: '乙', section: '基础' },
]

const CASES: RegionCase[] = [
  {
    region: 'header',
    file: 'AppShell.vue',
    comp: Shell,
    props: { section: '基础构建块', title: '提示链', status: 'idle', statusText: 'idle', terminatedBy: null, runId: 0 },
    tag: 'h1',
    heading: '提示链',
    cls: 'page-title',
  },
  {
    region: 'tree',
    file: 'ScenarioTree.vue',
    comp: Tree,
    props: { items: TREE_ITEMS, current: 0 },
    tag: 'h2',
    heading: '场景',
    cls: 'region-title',
  },
  {
    region: 'doc',
    file: 'DocPanel.vue',
    comp: Doc,
    props: { doc: '---\ntitle: 说明页\n---\n\n## 分段\n\n正文一段。\n', pageTitle: '说明页' },
    tag: 'h2',
    heading: '场景说明',
    cls: 'region-title',
  },
  {
    region: 'code',
    file: 'CodePane.vue',
    comp: Code,
    props: { files: { 'scenario.ts': 'export default async function run() {}\n' }, entry: 'scenario.ts', running: false, runtime: 'hand-written' },
    tag: 'h2',
    heading: '代码',
    cls: 'region-title',
  },
  { region: 'chat', file: 'ChatPane.vue', comp: Chat, props: { messages: [], hasRun: false, linkedSeq: null }, tag: 'h2', heading: '对话', cls: 'region-title' },
  {
    region: 'state',
    file: 'MessagePane.vue',
    comp: Msg,
    props: { messages: [], events: [], hasRun: false, linkedSeq: null },
    tag: 'h2',
    heading: '状态面板',
    cls: 'region-title',
  },
]

describe('t_fb989b82 · ① 六个区域都在 DOM 里、各有一个标题', () => {
  it('分母：六个区域用例齐全、扫到的源码文件足够多', () => {
    expect(CASES.map((c) => c.region).sort(), 'CASES 没覆盖六个区域').toEqual([...REGIONS].sort())
    expect(ALL_SRC.length, 'src/** 下扫到的文件太少，后面的源码判据会空转').toBeGreaterThan(20)
  })

  for (const c of CASES) {
    it(`${c.region}：SSR 里 data-region="${c.region}" 与 ${c.cls} 各恰好 1 个，标题是「${c.heading}」`, async () => {
      const html = await ssr(c.comp, c.props)

      expect(count(html, `data-region="${c.region}"`), `${c.region} 的 data-region 不是恰好 1 个`).toBe(1)
      expect(count(html, c.cls), `${c.region} 的 ${c.cls} 不是恰好 1 个`).toBe(1)

      const title = html.match(new RegExp(`<${c.tag}[^>]*class="[^"]*${c.cls}[^"]*"[^>]*>([^<]*)</${c.tag}>`))
      expect(title, `${c.region} 里没有 <${c.tag} class="… ${c.cls} …">`).toBeTruthy()
      expect(title?.[1].trim(), `${c.region} 的标题文案不对`).toBe(c.heading)
    })
  }

  it('跨六个区域合计：page-title 恰好 1 个（只有顶栏）、region-title 恰好 5 个', async () => {
    let page = 0
    let region = 0
    for (const c of CASES) {
      const html = await ssr(c.comp, c.props)
      page += count(html, 'page-title')
      region += count(html, 'region-title')
    }
    expect(page, `六个区域 SSR 合计 page-title = ${page}，应恰好 1（页面主标题只有顶栏那一个）`).toBe(1)
    expect(region, `六个区域 SSR 合计 region-title = ${region}，应恰好 5（其余五个区域各一个）`).toBe(5)
  })

  it('源码层：六个 .vue 模板里 data-region 恰好 6 处，取值集合恰好六区域', () => {
    const found: string[] = []
    for (const file of ALL_SRC.filter((p) => p.endsWith('.vue'))) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/data-region="([^"]+)"/g)) found.push(m[1])
    }
    expect(found.length, `data-region 出现 ${found.length} 次，应恰好 6 次（多一处 = 多了第七个区域）`).toBe(6)
    expect([...new Set(found)].sort(), 'data-region 的取值不是六个区域').toEqual([...REGIONS].sort())
  })
})

describe('t_fb989b82 · ② .region-title 定义只有一处、规格统一', () => {
  it('src/** 里 /\.region-title\s*\{/ 命中恰好 1 次，且那一处就是 src/App.vue', () => {
    const hits: string[] = []
    for (const file of ALL_SRC) {
      const text = readFileSync(file, 'utf8')
      if (/\.region-title\s*\{/.test(text)) hits.push(file.slice(REPO.length + 1))
    }
    expect(hits, `标题规格被定义了 ${hits.length} 处（组件里复制一份就会出现两套字号）`).toEqual(['src/App.vue'])
  })

  it('App.vue 的 .region-title 块是 15px / 700 / 行高 1.3，字号来自 :root 的 --font-title', () => {
    const block = ruleBody(appCss, '.region-title')
    expect(block, 'App.vue 里没有 .region-title 规则').toBeTruthy()
    for (const decl of ['font-size: var(--font-title)', 'font-weight: 700', 'line-height: 1.3', 'margin: 0']) {
      expect(block, `.region-title 缺 ${decl}`).toContain(decl)
    }
    const root = ruleBody(appCss, ':root')
    expect(root, 'App.vue 里没有 :root 块').toBeTruthy()
    expect(root, ':root 没有 --font-title: 15px').toContain('--font-title: 15px')
  })

  it('.page-title 也只定义一次（App.vue），块体 18px/700/1.3，:root 有 --font-page-title: 18px', () => {
    const hits: string[] = []
    for (const file of ALL_SRC) {
      const text = readFileSync(file, 'utf8')
      if (/\.page-title\s*\{/.test(text)) hits.push(file.slice(REPO.length + 1))
    }
    expect(hits, `.page-title 被定义了 ${hits.length} 处（组件里复制一份就会多一套字号）`).toEqual(['src/App.vue'])

    const block = ruleBody(appCss, '.page-title') ?? ''
    expect(block, 'App.vue 里没有 .page-title 规则').toBeTruthy()
    for (const decl of ['font-size: var(--font-page-title)', 'font-weight: 700', 'line-height: 1.3', 'margin: 0']) {
      expect(block, `.page-title 缺 ${decl}`).toContain(decl)
    }
    // 页面主标题只靠字号区分：不许挂色条 / ::before / 第二套字号
    expect(block, '.page-title 里出现了 ::before（页面主标题不该带区域色条）').not.toContain('::before')
    expect(count(block, 'font-size'), '.page-title 里的 font-size 不止一处').toBe(1)

    const root = ruleBody(appCss, ':root') ?? ''
    expect(root, ':root 没有 --font-page-title: 18px').toContain('--font-page-title: 18px')
    expect(root, ':root 的 --font-title 不是 15px（区域标题被连带改了）').toContain('--font-title: 15px')
  })

  it('AppShell 的 <h1> 挂 page-title 且不挂 region-title（两套标题规则不许打架）', () => {
    const shell = readFileSync(join(SRC, 'components/AppShell.vue'), 'utf8')
    const h1 = shell.match(/<h1\b[^>]*>/)
    expect(h1, 'AppShell.vue 里没有 <h1>').toBeTruthy()
    expect(h1?.[0], 'AppShell 的 h1 没挂 page-title').toContain('page-title')
    expect(h1?.[0], 'AppShell 的 h1 还挂着 region-title（会同时命中两套字号）').not.toContain('region-title')
  })

  it('三个组件里原有的标题类不再自带字号（.doc-title / .state-heading / .tree-heading）', () => {
    const titles: [string, string][] = [
      ['DocPanel.vue', '.doc-title'],
      ['MessagePane.vue', '.state-heading'],
      ['ScenarioTree.vue', '.tree-heading'],
    ]
    for (const [file, selector] of titles) {
      const text = readFileSync(join(SRC, 'components', file), 'utf8')
      const bodies = ruleBodies(text, selector)
      for (const body of bodies) {
        expect(body, `${file} 的 ${selector} 又自己写了 font-size（会与 --font-title 打两套）`).not.toMatch(
          /font-size\s*:/,
        )
      }
    }
  })
})

describe('t_fb989b82 · ③ 滚动条规则存在且未被隐藏', () => {
  it('App.vue 有 scrollbar-width/scrollbar-color 与三条 webkit 伪元素', () => {
    for (const needle of [
      'scrollbar-width: thin',
      'scrollbar-color: var(--scroll-thumb) var(--scroll-track)',
      '::-webkit-scrollbar',
      '::-webkit-scrollbar-thumb',
      '::-webkit-scrollbar-track',
    ]) {
      expect(APP_SOURCE, `App.vue 缺 ${needle}`).toContain(needle)
    }
  })

  it('滚动条 token 浅/暗两套都有值（--scroll-size 10px、thumb 两档）', () => {
    const light = ruleBody(appCss, ':root')
    expect(light, '浅色 :root 缺 --scroll-size: 10px').toContain('--scroll-size: 10px')
    expect(light, '浅色 :root 缺 --scroll-thumb').toMatch(/--scroll-thumb:\s*#b9b9c6/)
    expect(light, '浅色 :root 缺 --scroll-track').toMatch(/--scroll-track:\s*transparent/)

    const dark = mediaInner(appCss, DARK_QUERY).find((inner) => inner.includes('--scroll-thumb'))
    expect(dark, '暗色块里没有滚动手柄色（暗色下会拿浅色 thumb 配深底）').toBeTruthy()
    expect(dark, '暗色块缺 --scroll-thumb: #4a4f5e').toMatch(/--scroll-thumb:\s*#4a4f5e/)
    expect(dark, '暗色块缺 --scroll-track').toMatch(/--scroll-track:\s*transparent/)
  })

  it('反查：src/** 里没有任何「隐藏滚动条」的写法', () => {
    const hidden = /scrollbar-width:\s*none|::-webkit-scrollbar\s*\{\s*display:\s*none|::-webkit-scrollbar\s*\{\s*width:\s*0/
    const offenders = ALL_SRC.filter((file) => hidden.test(readFileSync(file, 'utf8'))).map((f) => f.slice(REPO.length + 1))
    expect(offenders, `这些文件把滚动条藏了：\n${offenders.join('\n')}`).toEqual([])
  })

  it('横向可滚容器仍在（表格 / 代码块 / 展开的 JSON）', () => {
    const docPanel = readFileSync(join(SRC, 'components/DocPanel.vue'), 'utf8')
    const msgPane = readFileSync(join(SRC, 'components/MessagePane.vue'), 'utf8')

    const tableWrap = ruleBody(docPanel, '.doc-md :deep(.md-table)')
    expect(tableWrap, 'DocPanel 里没有 .doc-md :deep(.md-table) 规则').toBeTruthy()
    expect(tableWrap, '宽表没有横向滚动容器').toContain('overflow-x: auto')

    const pre = ruleBody(docPanel, '.doc-md :deep(pre)')
    expect(pre, 'DocPanel 里没有 .doc-md :deep(pre) 规则').toBeTruthy()
    expect(pre, '代码块没有横向滚动').toContain('overflow-x: auto')

    const json = ruleBody(msgPane, '.row-json')
    expect(json, 'MessagePane 里没有 .row-json 规则').toBeTruthy()
    expect(json, '展开的 JSON 不能滚').toContain('overflow: auto')
  })
})

describe('t_fb989b82 · ④ 分割线走 token', () => {
  it('App.vue 的 <style> 里 var(--split-w) solid var(--split-color) 恰好 5 次', () => {
    expect(count(appCss, 'var(--split-w) solid var(--split-color)'), '分割线 token 的处数不是 5').toBe(5)
  })

  it('五个分割线块里都不再有 1px solid var(--line)', () => {
    const dividers = ['.doc-area', '.cell', '.tree-col', '.cell-chat', '.cell-state']
    let seen = 0
    for (const selector of dividers) {
      const bodies = ruleBodies(appCss, selector)
      expect(bodies.length, `App.vue 里找不到 ${selector} 规则块`).toBeGreaterThan(0)
      for (const body of bodies) {
        if (body.includes('var(--split-w) solid var(--split-color)')) seen += 1
        expect(body, `${selector} 里还有 1px solid var(--line)（分割线没走 token）`).not.toContain(
          '1px solid var(--line)',
        )
      }
    }
    expect(seen, '五个分割线块里没数到 token（上面的空断言会空转）').toBe(5)
  })

  it(':root 有 --split-w / --split-color / --split-hit，且命中宽 ≥ 8px、SplitHandle 用它而不是写死 7px', () => {
    const root = ruleBody(appCss, ':root') ?? ''
    expect(root, ':root 缺 --split-w: 1px').toContain('--split-w: 1px')
    expect(root, ':root 缺 --split-color: var(--line-strong)').toContain('--split-color: var(--line-strong)')
    const hit = root.match(/--split-hit:\s*(\d+)px/)
    expect(hit, ':root 缺 --split-hit 的 px 值').toBeTruthy()
    expect(Number(hit?.[1]), `--split-hit = ${hit?.[1]}px，拖拽命中宽度必须 ≥8px`).toBeGreaterThanOrEqual(8)

    const split = readFileSync(join(SRC, 'components/SplitHandle.vue'), 'utf8')
    expect(split, 'SplitHandle 没用 var(--split-hit)').toContain('flex: 0 0 var(--split-hit)')
    expect(split, 'SplitHandle 还写死 7px').not.toContain('flex: 0 0 7px')
  })

  it('两级线色：浅色 --line #b0b0c0 / --line-strong #8f8fa3，暗色 --line #4a5163 / --line-strong #5f6880；旧值一个都不许出现', () => {
    const light = ruleBody(appCss, ':root') ?? ''
    const darkRoot = mediaInner(appCss, DARK_QUERY)
      .map((inner) => ruleBody(inner, ':root') ?? '')
      .join('\n')

    expect(light, '浅色 --line 不是 #b0b0c0（内部细线）').toMatch(/--line:\s*#b0b0c0/)
    expect(light, '浅色缺 --line-strong: #8f8fa3（区域边界）').toMatch(/--line-strong:\s*#8f8fa3/)
    expect(darkRoot, '暗色 --line 不是 #4a5163（内部细线）').toMatch(/--line:\s*#4a5163/)
    expect(darkRoot, '暗色缺 --line-strong: #5f6880（区域边界）').toMatch(/--line-strong:\s*#5f6880/)

    // 上一轮与更早的线色全部作废：留一个就等于「两级线」里混进了旧档。
    for (const old of ['#e3e3e8', '#2a2d36', '#c9c9d6', '#3d424f']) {
      expect(APP_SOURCE, `App.vue 里还留着旧的线色 ${old}`).not.toContain(old)
    }
  })

  it('WCAG：区域边界 ≥3:1、内部细线 ≥2:1（四个 hex 都从 App.vue 的 :root / 暗色块读出来再算）', () => {
    const TOL = 0.05
    const light = ruleBody(appCss, ':root') ?? ''
    const darkRoot = mediaInner(appCss, DARK_QUERY)
      .map((inner) => ruleBody(inner, ':root') ?? '')
      .join('\n')

    // 从 token 定义里抓 hex：断言的对象是「文件里到底写了什么」，不是测试自己抄的常量。
    const grab = (css: string, token: '--line' | '--line-strong'): string => {
      const m = css.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`))
      expect(m, `App.vue 里没读到 ${token} 的 hex 值（正则没命中，后面的对比度会空转）`).toBeTruthy()
      return m?.[1] as string
    }
    const L_LINE = grab(light, '--line')
    const L_STRONG = grab(light, '--line-strong')
    const D_LINE = grab(darkRoot, '--line')
    const D_STRONG = grab(darkRoot, '--line-strong')

    const cases: [string, string, string, number][] = [
      ['浅色 --line-strong', L_STRONG, '#ffffff', 3.0],
      ['暗色 --line-strong', D_STRONG, '#16181d', 3.0],
      ['浅色 --line', L_LINE, '#ffffff', 2.0],
      ['暗色 --line', D_LINE, '#16181d', 2.0],
    ]
    for (const [label, hex, base, min] of cases) {
      const c = contrast(hex, base)
      expect(
        c,
        `${label} ${hex} 对 ${base} 对比度 ${c.toFixed(2)} < ${(min - TOL).toFixed(2)}（要求 ≥${min}，容差 ${TOL}）`,
      ).toBeGreaterThanOrEqual(min - TOL)
    }
  })
})

describe('t_fb989b82 · ⑤ 12px 字号零命中', () => {
  it('src/**/*.{vue,ts,css} 里没有 font-size:12px / font:12px', () => {
    const re = /font-size:\s*12px|font:\s*12px|font:\s*12px\//
    const offenders = ALL_SRC.filter((file) => re.test(readFileSync(file, 'utf8'))).map((f) => f.slice(REPO.length + 1))
    expect(offenders, `这些文件里还有 12px 字号（正文下限 15px / 代码 13px）：\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('t_fb989b82 · ⑥ 区域分色（浅/暗两套 + 对比度 ≥4.5）', () => {
  const light = tintsIn(LIGHT_CSS)
  const dark = tintsIn(DARK_CSS)

  it('浅色与暗色都齐六个区域（少一条 = 那个区域没有专属色）', () => {
    expect([...light.keys()].sort(), '浅色区域色不是六条').toEqual([...REGIONS].sort())
    expect([...dark.keys()].sort(), '暗色区域色不是六条').toEqual([...REGIONS].sort())
  })

  it('暗色是提亮档，不是把浅色值复制一遍', () => {
    for (const region of REGIONS) {
      expect(dark.get(region), `${region} 的暗色值等于浅色值（暗底上会看不清）`).not.toBe(light.get(region))
    }
  })

  it('WCAG：浅色对 #ffffff、暗色对 #16181d，六个都 ≥ 4.5', () => {
    for (const region of REGIONS) {
      const l = light.get(region) as string
      const d = dark.get(region) as string
      const cl = contrast(l, '#ffffff')
      const cd = contrast(d, '#16181d')
      expect(cl, `${region} 浅色 ${l} 对 #ffffff 对比度 ${cl.toFixed(2)} < 4.5`).toBeGreaterThanOrEqual(4.5)
      expect(cd, `${region} 暗色 ${d} 对 #16181d 对比度 ${cd.toFixed(2)} < 4.5`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('t_fb989b82 · ⑦ 视觉等高：六个标题行都挂 region-head', () => {
  it('每个组件源码里 region-head 恰好 1 次（AppShell 是 shell-head region-head）', () => {
    for (const c of CASES) {
      const text = readFileSync(join(SRC, 'components', c.file), 'utf8')
      expect(count(text, 'region-head'), `${c.file} 里 region-head 不是恰好 1 次`).toBe(1)
    }
    const shell = readFileSync(join(SRC, 'components/AppShell.vue'), 'utf8')
    expect(shell, 'AppShell 的顶栏不是 shell-head region-head').toContain('shell-head region-head')
  })

  it('等高只在一处给：App.vue 的 .region-head 有 min-height: 26px', () => {
    const head = ruleBody(appCss, '.region-head')
    expect(head, 'App.vue 里没有 .region-head 规则').toBeTruthy()
    expect(head, '.region-head 没给 min-height（六行会各高各的）').toContain('min-height: 26px')
    const meta = ruleBody(appCss, '.region-meta')
    expect(meta, 'App.vue 里没有 .region-meta 规则').toBeTruthy()
    expect(meta, '.region-meta 没有 margin-left: auto（右侧附属信息不会贴右）').toContain('margin-left: auto')
  })
})