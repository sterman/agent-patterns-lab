// U6 / U7 横幅的守卫：`docs/acceptance-gates.md` §6「`stale:` 必须渲染横幅」与
// §6.1 第 7 条「`cost.source: author-estimate` 的页必须显示『作者估计，未经实测』」。
//
// 背景：这两条登记项长期标着「靠门 3」，而门 3 已按用户裁定降级为**静态轻量版**
// （tests/gate3-lite.test.ts 只读 dist/.vite/manifest.json，不跑浏览器），所以渲染层实际无人守。
// 本文件补两层判据：
//   ① 判据层：bannersFor / frontOfDoc 是纯函数，合成 front-matter 对象进、横幅数组出；
//   ② 相接层：App.vue 源码里真有 `data-testid`，**并且**这两条文案真被编译进构建产物
//      （dist 里搜不到 = 只存在于测试里，那是「实现了但没接线」的典型形态）。
//
// 为什么静态断言必须搜「构建产物」而不只是搜 App.vue 源码：
//   源码里出现 `data-testid="stale-banner"` 也可能只是注释/死模板；只有产物里有这段字节，
//   才说明渲染函数真被编进了前端。产物断言同时覆盖「模板整段被删」与「文案被改一个字」。
//
// 为什么产物文案在测试里**写死**、不从 banners.ts 导入：
//   导入常量去搜产物是同义反复 —— 改一个字，常量与产物一起变，断言永远绿。
//   下面两行字面量就是「文案被改」的唯一判据。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AUTHOR_ESTIMATE_BANNER_TEXT, STALE_BANNER_TEXT, bannersFor, frontOfDoc, type PageFront } from '../src/render/banners'
import { scenarios } from '../src/registry'

const REPO = resolve(import.meta.dirname, '..')
const APP_VUE = join(REPO, 'src/App.vue')
const VITE_BIN = join(REPO, 'node_modules/vite/bin/vite.js')
// 独立 outDir（同 tests/gate7-scope.test.ts 的理由）：门 3 的用例也在跑真构建，
// 两个测试文件并行时共写 dist/ 会互相踩。outDir 是路径、不是编译选项，产物内容不变。
const BANNERS_DIST = join(REPO, '.banners-dist')
const MANIFEST = join(BANNERS_DIST, '.vite/manifest.json')

// 文案真源（与 src/render/banners.ts 的常量逐字相等；改一个字这里就红）。
// stale：§6 只写「必须渲染横幅」、没给具体文案，本卡自定，交付里已声明，等 PM 在文档里钉死。
const STALE_WORDING = '本页来源已过期（stale），请以最新源为准'
// author-estimate：§6.1 原文「作者估计，未经实测」，不许改写。
const AUTHOR_ESTIMATE_WORDING = '作者估计，未经实测'

const STALE_TESTID = 'stale-banner'
const AUTHOR_ESTIMATE_TESTID = 'author-estimate-banner'

describe('U6/U7 · 判据层：bannersFor（纯函数，合成 front-matter，不碰页面数据）', () => {
  it('stale: true —— 恰好一条 stale 横幅，文案就是 §6 那一条', () => {
    expect(bannersFor({ stale: true })).toEqual([{ id: 'stale', text: STALE_WORDING }])
  })

  it('stale 为 false / null / undefined —— 一条都不出（不许把「没写」当成「过期」）', () => {
    expect(bannersFor({ stale: false })).toEqual([])
    expect(bannersFor({ stale: null })).toEqual([])
    expect(bannersFor({ stale: undefined })).toEqual([])
    expect(bannersFor({})).toEqual([])
  })

  it('stale 是日期字符串 —— 仍要出横幅（判据与门 6 的 notice 同一条：非 false/null 即应渲染）', () => {
    expect(bannersFor({ stale: '2026-10-01' })).toEqual([{ id: 'stale', text: STALE_WORDING }])
  })

  it('cost.source = author-estimate —— 恰好一条估计横幅，文案是 §6.1 原文', () => {
    expect(bannersFor({ cost: { source: 'author-estimate' } })).toEqual([
      { id: 'author-estimate', text: AUTHOR_ESTIMATE_WORDING },
    ])
  })

  it('其余 cost.source（catalog-v1 / mock-fixtures / URL）—— 不出估计横幅', () => {
    for (const source of ['catalog-v1', 'mock-fixtures', 'https://example.com/pricing']) {
      expect(bannersFor({ cost: { source } }), `source=${source} 不该出估计横幅`).toEqual([])
    }
    expect(bannersFor({ cost: null })).toEqual([])
    expect(bannersFor({ cost: {} })).toEqual([])
  })

  it('两条同时成立 —— 两条都给，stale 在前', () => {
    expect(bannersFor({ stale: true, cost: { source: 'author-estimate' } })).toEqual([
      { id: 'stale', text: STALE_WORDING },
      { id: 'author-estimate', text: AUTHOR_ESTIMATE_WORDING },
    ])
  })

  it('null / undefined 输入 —— 返回空数组而不是抛（渲染层不该因缺数据白屏）', () => {
    expect(bannersFor(null)).toEqual([])
    expect(bannersFor(undefined)).toEqual([])
  })

  it('文案常量与测试里写死的字面量逐字相等（改一个字这里先红）', () => {
    expect(STALE_BANNER_TEXT).toBe(STALE_WORDING)
    expect(AUTHOR_ESTIMATE_BANNER_TEXT).toBe(AUTHOR_ESTIMATE_WORDING)
  })
})

describe('U6/U7 · 解析层：frontOfDoc（从 doc.md 原文取 stale / cost.source）', () => {
  it('读得到 stale 与 cost.source', () => {
    const doc = ['---', 'stale: true', 'cost:', '  unit: char-ratio', '  source: author-estimate', '---', '', '正文'].join('\n')
    expect(frontOfDoc(doc)).toEqual({ stale: true, cost: { source: 'author-estimate' } })
  })

  it('`stale: false` 与 `cost.source: mock-fixtures` 都按字面读（不许把 mock 读成估计）', () => {
    const doc = ['---', 'stale: false # 源已复核', 'cost:', '  source: mock-fixtures', '---'].join('\n')
    expect(frontOfDoc(doc)).toEqual({ stale: false, cost: { source: 'mock-fixtures' } })
  })

  it('没有 front-matter 块 —— 返回空对象（不抛）', () => {
    expect(frontOfDoc('# 只有正文\n\nstale: true\n')).toEqual({})
  })

  it('解析结果直接喂给 bannersFor：合成文档 → 两条横幅', () => {
    const doc = ['---', 'stale: 2026-10-01', 'cost:', '  source: author-estimate', '---', ''].join('\n')
    expect(bannersFor(frontOfDoc(doc)).map((b) => b.id)).toEqual(['stale', 'author-estimate'])
  })

  it('分母护栏：现网每页的 cost.source 都读得出来（解析器整体失效时这里红，不靠空的 [] 充绿）', () => {
    expect(scenarios.length).toBe(16)
    const unreadable: string[] = []
    for (const s of scenarios) {
      const front = frontOfDoc(s.doc)
      const source = front.cost?.source
      const ok = typeof source === 'string' && (source === 'catalog-v1' || source === 'mock-fixtures' || source === 'author-estimate' || /^https?:\/\//.test(source))
      if (!ok) unreadable.push(`${s.id}（读到 ${JSON.stringify(source)}）`)
    }
    expect(unreadable, `以下页面的 cost.source 解析不出来：\n${unreadable.join('\n')}`).toEqual([])
  })

  it('事实锚：现网 16 页没有任何一页声明 stale / author-estimate，所以横幅为 0 条', () => {
    // 这不是门，是「不许靠改页面数据让测试绿」的事实锚：本卡的全部用例都用合成 front-matter。
    // 哪天某页真加了声明（横幅应当出现），这条会红 —— 届时按新事实改这条，而不是让它悄悄变绿。
    const withBanners = scenarios.filter((s) => bannersFor(frontOfDoc(s.doc)).length > 0).map((s) => s.id)
    expect(withBanners, `这些页面现在会渲染横幅（声明是新加的？请同步本文件的事实锚）：${withBanners.join(', ')}`).toEqual([])
  })
})

describe('U6/U7 · 相接层（源码）：App.vue 真的用了 bannersFor', () => {
  const source = readFileSync(APP_VUE, 'utf8')

  it('App.vue 引用 bannersFor（从 ./render/banners 导入）', () => {
    expect(source).toMatch(/from\s+['"]\.\/render\/banners['"]/)
    expect(source).toMatch(/\bbannersFor\s*\(/)
  })

  it('模板里两个字面量 data-testid 都在（各自一段，可被单独删掉验红）', () => {
    expect(source).toContain(`data-testid="${STALE_TESTID}"`)
    expect(source).toContain(`data-testid="${AUTHOR_ESTIMATE_TESTID}"`)
  })

  it('文案不在模板里复制一份（单一真源在 banners.ts）', () => {
    expect(source.includes(STALE_WORDING), 'App.vue 里出现了横幅文案的副本，文案真源应只在 banners.ts').toBe(false)
    expect(source.includes(AUTHOR_ESTIMATE_WORDING), 'App.vue 里出现了横幅文案的副本，文案真源应只在 banners.ts').toBe(false)
  })
})

// 子进程的环境变量必须清干净（同 tests/gate3-lite.test.ts）：VITEST* 会让 vite 把自己当成
// worker；NODE_ENV / MODE / VITE_* 会改变产物形态（minify / define），验的就不是生产字节。
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) {
    if (k.startsWith('VITEST') || k.startsWith('VITE_') || k === 'NODE_ENV' || k === 'MODE') delete env[k]
  }
  return env
}

function walkFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else out.push(p)
    }
  }
  walk(root)
  return out.sort()
}

interface ManifestChunk {
  file: string
  isEntry?: boolean
}

let entryFile = ''
let entryText = ''
let bundleText = ''
let buildLog = ''

beforeAll(() => {
  buildLog = execFileSync(process.execPath, [VITE_BIN, 'build', '--outDir', '.banners-dist', '--emptyOutDir'], {
    cwd: REPO,
    encoding: 'utf8',
    env: childEnv(),
    timeout: 300_000,
  })
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as Record<string, ManifestChunk>
  const entry = Object.values(manifest).find((c) => c.isEntry)
  entryFile = entry?.file ?? ''
  const files = walkFiles(BANNERS_DIST)
  entryText = entryFile ? readFileSync(join(BANNERS_DIST, entryFile), 'utf8') : ''
  bundleText = files
    .filter((f) => /\.(js|mjs|css|html)$/.test(f))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')
}, 300_000)

afterAll(() => {
  rmSync(BANNERS_DIST, { recursive: true, force: true })
})

describe('U6/U7 · 相接层（构建产物）：两条文案真被编进前端', () => {
  it('构建成功且入口 chunk 可读（分母护栏：搜不到东西不算通过）', () => {
    expect(existsSync(MANIFEST), `构建没有产出 ${MANIFEST}\n构建输出尾部：\n${buildLog.slice(-1500)}`).toBe(true)
    expect(entryFile, 'manifest 里没有 isEntry chunk').toBeTruthy()
    expect(entryText.length, `入口 chunk ${entryFile} 太小，像是空文件`).toBeGreaterThan(10_000)
  })

  it('入口 chunk 里能搜到两条横幅文案（不是只存在于测试里）', () => {
    const missing = [STALE_WORDING, AUTHOR_ESTIMATE_WORDING].filter((t) => !bundleText.includes(t))
    expect(missing, `构建产物里搜不到这些文案：${missing.join(' / ')}`).toEqual([])
    // 入口 chunk 是 App.vue 被编译进去的地方：横幅文案若只在别的 chunk 里，说明渲染不在首屏
    expect(entryText.includes(STALE_WORDING), `入口 chunk ${entryFile} 里没有 stale 文案`).toBe(true)
    expect(
      entryText.includes(AUTHOR_ESTIMATE_WORDING),
      `入口 chunk ${entryFile} 里没有 author-estimate 文案`,
    ).toBe(true)
  })

  it('入口 chunk 里能搜到两个 data-testid（模板真被编译，不是函数写好了没接线）', () => {
    expect(entryText.includes(STALE_TESTID), `入口 chunk 里没有 ${STALE_TESTID}：模板那一段被删了或没渲染`).toBe(true)
    expect(
      entryText.includes(AUTHOR_ESTIMATE_TESTID),
      `入口 chunk 里没有 ${AUTHOR_ESTIMATE_TESTID}：模板那一段被删了或没渲染`,
    ).toBe(true)
  })
})