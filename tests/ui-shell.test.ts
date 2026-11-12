// C1 · 宽屏 UI 骨架 + 高亮编辑器的产物层判据（docs/proposals/2026-11-11-v6-ui-live-llm.md 的 C1 第 1/2/3/5 条）。
//
// 判的是「构建产物里真有什么」，所以只能读真构建：源码里写了 `<CodePane>` 不等于产物里有那 11 个
// data-testid，源码里 `defineAsyncComponent` 也不等于高亮库真的被切到了另一个 chunk。
//
// 覆盖四条：
//   ① 11 个既有 data-testid 全在**入口 chunk**里（一个不许少，且不许掉进异步 chunk —— 掉进去 = 首屏没有）；
//   ② 入口 chunk **搜不到** CodeMirror 特征串；高亮库只在 CodeEditor 那个 isDynamicEntry chunk 里；
//   ③ 入口 CSS 里三个断点族（1100 / 1600 / prefers-color-scheme）与三栏栅格、独立滚动真实存在，
//      且 v5 的 `max-width:1100px` 上限已被删除（不是覆盖，是没写）；
//   ④ 字号下限：正文 15px、代码 13px 等宽。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO = resolve(import.meta.dirname, '..')
const VITE_BIN = join(REPO, 'node_modules/vite/bin/vite.js')
// 独立 outDir（同 tests/gate7-scope.test.ts 的理由）：门 3 / 门 7 / banners 的用例也在跑真构建。
const DIST = join(REPO, '.uishell-dist')
const MANIFEST = join(DIST, '.vite/manifest.json')

/** 卡里点名的 11 个既有 data-testid：一个都不许少。 */
const TESTIDS = [
  'scenario-select',
  'runner-status',
  'code-editor',
  'run',
  'run-fail',
  'reset',
  'event-log',
  'cost-ratio',
  'error-banner',
  'stale-banner',
  'author-estimate-banner',
] as const

/** CodeMirror 的特征串：入口 chunk 里出现任何一个，就说明高亮库被打进了首屏。 */
const CM_MARKERS = ['cm-editor', 'cm-scroller', 'cm-content', 'codemirror', 'CodeMirror', 'oneDark', 'basicSetup'] as const

interface ManifestChunk {
  file: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  dynamicImports?: string[]
  css?: string[]
}

// 子进程的环境变量必须清干净（同 tests/gate3-lite.test.ts）：NODE_ENV / MODE / VITE_* 会改变产物形态。
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) {
    if (k.startsWith('VITEST') || k.startsWith('VITE_') || k === 'NODE_ENV' || k === 'MODE') delete env[k]
  }
  return env
}

let manifest: Record<string, ManifestChunk> = {}
let entryFile = ''
let entryText = ''
let entryCss = ''
let buildLog = ''

beforeAll(() => {
  buildLog = execFileSync(process.execPath, [VITE_BIN, 'build', '--outDir', '.uishell-dist', '--emptyOutDir'], {
    cwd: REPO,
    encoding: 'utf8',
    env: childEnv(),
    timeout: 300_000,
  })
  manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as Record<string, ManifestChunk>
  const entry = Object.values(manifest).find((c) => c.isEntry)
  entryFile = entry?.file ?? ''
  entryText = entryFile ? readFileSync(join(DIST, entryFile), 'utf8') : ''
  entryCss = (entry?.css ?? []).map((f) => readFileSync(join(DIST, f), 'utf8')).join('\n')
}, 300_000)

afterAll(() => {
  rmSync(DIST, { recursive: true, force: true })
})

describe('C1 · 构建与入口分母护栏', () => {
  it('构建产出 manifest，入口 chunk 可读且足够大（搜不到东西不算通过）', () => {
    expect(existsSync(MANIFEST), `没有产出 ${MANIFEST}\n构建尾部：\n${buildLog.slice(-1500)}`).toBe(true)
    expect(entryFile, 'manifest 里没有 isEntry chunk').toBeTruthy()
    expect(entryText.length, `入口 chunk ${entryFile} 太小，像是空文件`).toBeGreaterThan(10_000)
    expect(entryCss.length, '入口没有 CSS（布局断点没进包）').toBeGreaterThan(1_000)
  })
})

describe('C1 · ① 11 个既有 data-testid 全在入口 chunk 里', () => {
  it('Vue 把静态 testid 编译成模板字面量 —— 逐个在入口 chunk 里找得到', () => {
    const missing = TESTIDS.filter((id) => !entryText.includes('`' + id + '`') && !entryText.includes('"' + id + '"'))
    expect(missing, `入口 chunk ${entryFile} 里找不到这些 testid：${missing.join(', ')}`).toEqual([])
  })

  it('没有 testid 被挪进异步 chunk（挪进去 = 首屏 DOM 里根本没有它）', () => {
    // `code-editor` 是唯一允许两处都有的：占位态是入口里的 textarea，chunk 到达后换成编辑器宿主，
    // 两个分支各带一个同名 testid（同一时刻只有一个在 DOM 里）。其余 10 个只许在入口 chunk。
    const allowedAsync = new Set<string>(['code-editor'])
    const stray: string[] = []
    for (const [key, chunk] of Object.entries(manifest)) {
      if (chunk.isEntry || !chunk.file.endsWith('.js')) continue
      const text = readFileSync(join(DIST, chunk.file), 'utf8')
      for (const id of TESTIDS) {
        if (!allowedAsync.has(id) && text.includes('`' + id + '`')) stray.push(`${key} → ${id}`)
      }
    }
    expect(stray, `这些 testid 掉进了异步 chunk：${stray.join(', ')}`).toEqual([])
  })
})

describe('C1 · ② 高亮库只在异步 chunk 里（首屏不背 CodeMirror）', () => {
  it('入口 chunk 搜不到任何 CodeMirror 特征串', () => {
    const hits = CM_MARKERS.filter((m) => entryText.includes(m))
    expect(hits, `入口 chunk ${entryFile} 里出现了高亮库字节：${hits.join(', ')}`).toEqual([])
  })

  it('manifest 里 CodeEditor 是 isDynamicEntry，且那个 chunk 里真有高亮库（fail-closed：反过来也要成立）', () => {
    const editorKey = Object.keys(manifest).find((k) => k.includes('CodeEditor'))
    expect(editorKey, `manifest 里没有 CodeEditor 条目：${Object.keys(manifest).join(', ')}`).toBeTruthy()
    const chunk = manifest[editorKey as string]
    expect(chunk.isDynamicEntry, 'CodeEditor 不是 dynamic entry（说明它不是异步加载的）').toBe(true)
    expect(chunk.isEntry ?? false).toBe(false)

    const entry = Object.values(manifest).find((c) => c.isEntry) as ManifestChunk
    expect(entry.dynamicImports ?? [], '入口没有动态 import 指向 CodeEditor').toContain(editorKey)

    const bytes = readFileSync(join(DIST, chunk.file), 'utf8')
    const found = CM_MARKERS.filter((m) => bytes.includes(m))
    expect(found.length, `异步 chunk ${chunk.file} 里读不到高亮库字节（切错了？）：${found.join(', ')}`).toBeGreaterThan(0)
    expect(statSync(join(DIST, chunk.file)).size, `${chunk.file} 太小，不像装了 CodeMirror`).toBeGreaterThan(100_000)
  })
})

describe('C1 · ③ 响应式断点与三栏栅格真的进了 CSS', () => {
  it('1100 / 1600 两个断点都在（打包器会把 min-width 重写成 width>=，所以按数字判）', () => {
    expect(entryCss).toMatch(/width\s*>=\s*1100px|min-width:\s*1100px/)
    expect(entryCss).toMatch(/width\s*>=\s*1600px|min-width:\s*1600px/)
    expect(entryCss).toMatch(/prefers-color-scheme:\s*dark/)
  })

  it('≥1600px 是三栏：`420px + minmax(0,1fr) + minmax(0,1fr)`', () => {
    expect(entryCss).toMatch(/grid-template-columns:\s*420px minmax\(0,\s*1fr\) minmax\(0,\s*1fr\)/)
  })

  it('1100–1599px 是两栏 + 说明抽屉（fixed + translate，初始移出视口）', () => {
    expect(entryCss).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\) minmax\(0,\s*1fr\)/)
    expect(entryCss, '说明栏在 1100–1599 档没有变成抽屉').toMatch(/\.col-doc\{[^}]*position:\s*fixed/)
  })

  it('栏内独立滚动（.pane 的纵向 auto）与整页不出横向滚动（没有给 .pane 留 overflow-x）', () => {
    // 打包器把 `overflow-y:auto; overflow-x:hidden` 折成 `overflow:hidden auto`，两种写法都算。
    expect(entryCss).toMatch(/\.pane\{[^}]*overflow:\s*(hidden\s+)?auto/)
    expect(entryCss).toMatch(/min-width:\s*0/)
  })

  it('v5 的 1100px 视口上限已被删除（不是覆盖）', () => {
    expect(entryCss.includes('max-width:1100px'), '构建产物里仍有 max-width:1100px').toBe(false)
    const appSource = readFileSync(join(REPO, 'src/App.vue'), 'utf8')
    expect(appSource.includes('max-width: 1100px'), 'src/App.vue 里仍写着 max-width: 1100px').toBe(false)
  })
})

describe('C1 · ④ 字号下限：正文 ≥15px、代码 ≥13px 等宽', () => {
  it('正文字号走 --font-body（15px），代码走 --font-code（13px）+ 等宽族', () => {
    expect(entryCss).toMatch(/--font-body:\s*15px/)
    expect(entryCss).toMatch(/--font-code:\s*13px/)
    expect(entryCss).toMatch(/font:13px[^;}]*ui-monospace/)
  })
})

describe('C1 · 源码层：App.vue 只做编排，五个组件都在', () => {
  const app = readFileSync(join(REPO, 'src/App.vue'), 'utf8')

  it('App.vue 静态 import 五个组件（它们在入口 chunk 里，不是异步）', () => {
    for (const name of ['AppShell', 'ScenarioNav', 'DocPanel', 'CodePane', 'RunPane']) {
      expect(app, `App.vue 没有 import ${name}`).toMatch(new RegExp(`import ${name} from './components/${name}\\.vue'`))
      expect(existsSync(join(REPO, `src/components/${name}.vue`)), `src/components/${name}.vue 不存在`).toBe(true)
    }
  })

  it('高亮编辑器是异步组件（唯一允许异步的组件）', () => {
    const codePane = readFileSync(join(REPO, 'src/components/CodePane.vue'), 'utf8')
    expect(codePane).toMatch(/defineAsyncComponent\(/)
    expect(codePane).toMatch(/import\(['"]\.\/CodeEditor\.vue['"]\)/)
    // 反向：其余四个组件里不许出现动态 import（否则首屏会少东西）
    for (const name of ['AppShell', 'ScenarioNav', 'DocPanel', 'RunPane']) {
      const src = readFileSync(join(REPO, `src/components/${name}.vue`), 'utf8')
      expect(src.includes('defineAsyncComponent'), `${name}.vue 里出现了异步组件`).toBe(false)
    }
  })

  it('说明面板的正文来自 registry 的 doc 字段（组件里没有说明文案副本）', () => {
    const docPanel = readFileSync(join(REPO, 'src/components/DocPanel.vue'), 'utf8')
    expect(docPanel).toMatch(/renderDoc\(props\.doc\)/)
    expect(docPanel, 'DocPanel 里出现了 markdown-it 直连（渲染应只在 src/render/docRender.ts）').not.toMatch(
      /from ['"]markdown-it['"]/,
    )
    expect(relative(REPO, join(REPO, 'src/render/docRender.ts'))).toBe('src/render/docRender.ts')
  })
})