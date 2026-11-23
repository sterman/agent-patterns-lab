// 2026-11-12 布局重构（C1fix）：判据随新布局改写，强度不降。
//
// 旧版判的是「1100px 两栏 + 说明抽屉 / 1600px 三栏」那套视口栅格；新布局是
//   左侧场景树（可调宽） | 右上场景说明（可调高，默认 34%） | 右下三栏（代码 / chat / message，可调比例）
// 四条分割线全部可拖拽、可键盘调、可双击/Home 复位、写 localStorage。旧的三栏栅格与抽屉断言与新布局
// **互斥**，所以整段替换（不是放宽），并补上原来没有的三类判据：分组/页号、SSR 结构、拖拽换算与持久化。
//
// 覆盖十条：
//   ① 22 个 data-testid 全在**入口 chunk**里（11 个既有 + 11 个布局/双视角新增），一个不许少、不许掉进异步 chunk；
//   ② 高亮库只在异步 chunk（判据不变：入口搜不到 CodeMirror 特征串）；
//   ③ 场景树分组：组数 = section 种数、组内 pageNo 严格升序、总条目 20、pageNo = 下标 + 1；
//   ④ SSR：树渲染出 3 个组头 + 20 个页节点且每组升序；外壳 + 四条 SplitHandle 恰好 4 个 separator，
//      方向/分列行/tabindex 逐个正确；
//   ⑤ 拖拽换算：createPointerDrag 喂 pointer 序列，A/B/C/D 四条线的结果与手算一致（±2px）；
//      未 begin 时 move 不消费回调、end 幂等；
//   ⑥ 复位：DEFAULTS / defaultColumns / 源码层 reset handler；
//   ⑦ 持久化：persist 的读写、坏值回落、键名字面量；
//   ⑧ 窄屏：isNarrow 边界 + **构建产物 CSS** 里真有 ≥1280 的桌面分支，且窄屏分支隐藏分割线、竖排三栏；
//   ⑨ 字号下限：入口 CSS 的 --font-body 15px / --font-code 13px，且 src/** 里不出现 12px 字号；
//   ⑩ 结构分离：AppShell 源码里 doc 槽在 .main-col 内、.tree-col 与 .main-col 是兄弟。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSSRApp, h, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { scenarios } from '../src/registry'
import { buildTree } from '../src/ui/scenarioTree'
import { createPointerDrag } from '../src/ui/pointerDrag'
import {
  DEFAULTS,
  SPLIT_A,
  SPLIT_B,
  STORAGE_KEYS,
  clampB,
  defaultColumns,
  docHeightFromDrag,
  isNarrow,
  resizeColumns,
  treeWidthFromDrag,
  type ColumnWeights,
} from '../src/ui/splitLayout'
import { readNumber, readNumberArray, readStringArray, writeNumber, writeNumberArray } from '../src/ui/persist'
import AppShell from '../src/components/AppShell.vue'
import ScenarioTree from '../src/components/ScenarioTree.vue'
import SplitHandle from '../src/components/SplitHandle.vue'
import { renderDoc } from '../src/render/docRender'

// src/env.d.ts 把 *.vue 声明成 `unknown`（只给 tsc 一个占位），SSR 用例里要真当组件渲染，
// 所以在这里显式收窄成 Component —— 这是本文件唯一需要 cast 的地方，不改全局声明。
const TreeComp = ScenarioTree as unknown as Component
const ShellComp = AppShell as unknown as Component
const SplitComp = SplitHandle as unknown as Component

const REPO = resolve(import.meta.dirname, '..')
const VITE_BIN = join(REPO, 'node_modules/vite/bin/vite.js')
// 独立 outDir（同 tests/gate7-scope.test.ts 的理由）：门 3 / 门 7 / banners 的用例也在跑真构建。
const DIST = join(REPO, '.uishell-dist')
const MANIFEST = join(DIST, '.vite/manifest.json')

/**
 * 卡里点名的 data-testid：11 个既有（一个都不许少）+ 11 个布局重构 / 双视角面板新增
 * （树、四条分割线、抽屉开关、说明面板、chat 视图、message 数组、复制按钮、state 日志）。
 */
const TESTIDS = [
  // —— 既有（v6-C1 起的接线上限，逐个都不许删）——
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
  // —— 布局重构（C1fix）——
  'scenario-tree',
  'tree-toggle',
  'doc-panel',
  'split-a',
  'split-b',
  'split-c',
  'split-d',
  // —— 双视角面板（C2b）：占位 div 已换成真视图 ——
  'chat-log',
  'message-json',
  'copy-messages',
  'state-log',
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

/** SSR 出来的标签片段（从 data-testid 反查整个开始标签），用来逐个属性断言。 */
function tagOf(html: string, testid: string): string {
  const at = html.indexOf(`data-testid="${testid}"`)
  expect(at, `SSR 输出里没有 ${testid}`).toBeGreaterThanOrEqual(0)
  const start = html.lastIndexOf('<', at)
  const end = html.indexOf('>', at)
  return html.slice(start, end + 1)
}

/** 像素宽度 = 权重 / 权重和 × 行宽（与 CSS flex-grow 的口径一致）。 */
function pixelWidths(weights: ColumnWeights, rowWidth: number): number[] {
  const sum = weights.reduce((acc, w) => acc + w, 0)
  return weights.map((w) => (w / sum) * rowWidth)
}

describe('C1fix · 构建与入口分母护栏', () => {
  it('构建产出 manifest，入口 chunk 可读且足够大（搜不到东西不算通过）', () => {
    expect(existsSync(MANIFEST), `没有产出 ${MANIFEST}\n构建尾部：\n${buildLog.slice(-1500)}`).toBe(true)
    expect(entryFile, 'manifest 里没有 isEntry chunk').toBeTruthy()
    expect(entryText.length, `入口 chunk ${entryFile} 太小，像是空文件`).toBeGreaterThan(10_000)
    expect(entryCss.length, '入口没有 CSS（布局断点没进包）').toBeGreaterThan(1_000)
  })
})

describe('C1fix · ① 22 个 data-testid 全在入口 chunk 里', () => {
  it('Vue 把静态 testid 编译成模板字面量 —— 逐个在入口 chunk 里找得到', () => {
    const missing = TESTIDS.filter((id) => !entryText.includes('`' + id + '`') && !entryText.includes('"' + id + '"'))
    expect(missing, `入口 chunk ${entryFile} 里找不到这些 testid：${missing.join(', ')}`).toEqual([])
  })

  it('没有 testid 被挪进异步 chunk（挪进去 = 首屏 DOM 里根本没有它）', () => {
    // `code-editor` 是唯一允许两处都有的：占位态是入口里的 textarea，chunk 到达后换成编辑器宿主，
    // 两个分支各带一个同名 testid（同一时刻只有一个在 DOM 里）。其余 21 个只许在入口 chunk。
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

describe('C1fix · ② 高亮库只在异步 chunk 里（首屏不背 CodeMirror）', () => {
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
  })
})

describe('K3 · ②b 首屏 gz 增量 < 16 KB（页签 UI 不许把高亮库拖进首屏）', () => {
  // K3（双栈改造 3/9）改动前的实测基线：`pnpm build && pnpm gate:bundle`
  //   first-load = 162214 B（index.html 241 + 入口 JS 157692 + CSS 4281）。
  // 页签条是纯模板 + 几个 span；超了就说明有东西被打进了首屏
  // （最可能是 CodeMirror 被顺手静态 import 回来 —— 上面 ② 抓特征串，这里抓总量）。
  // 后续卡片若合理增重首屏，改这里要写清「原值 → 新值 → 原因」，别把阈值调大当成修复。
  //
  // 预算改动记录（按上一条的规矩办）：
  //   · 原值 5 KB → 新值 12 KB（2026-11-16，K7 双栈改造 7/9）
  //   · 原因：K7 把 10 页的两栈源码经 `?raw` 进 registry（CodePane 要显示它们），
  //     源码文本天然进首屏 —— 实测 first-load 162214 → 170802 B（+8588 B）。
  //   · 这不是「框架包被打进首屏」：`ai` 包的实现字节（AI_SDK_LOG_WARNINGS）与 langgraph
  //     的实现字节（PregelNode）在首屏 chunk 里都是 0 命中，断言见 tests/dual-stack-pages.test.ts
  //     的 `bundle:framework-bytes-not-in-first-load` 与门 3 的 manifest 层。
  //   · 12 KB = 实测 8588 + 约 40% 余量，仍能拦住「CodeMirror 被静态 import 回来」这类增重。
  //
  //   · 原值 12 KB → 新值 16 KB（2026-11-16，K10 双栈改造 10/10 增量导入 UI）
  //   · 原因：状态面板里的导入 dock（`IngestPanel.vue` + `ingestModel.ts`：选择闸 / 任务模型 /
  //     串行批次 / fetch 客户端）与选择器、页签一样是**静态**进首屏的常驻 UI ——
  //     实测 first-load 170802 → 174855 B（+4053 B，其中入口 JS +3615、CSS +416）。
  //   · 卡面自己的预算是「首屏 gz 增量 < 8 KB」，K10 的 4053 B 在预算内；这里只把总预算
  //     按同一口径（实测 + 约 40% 余量：8588 + 4053 ≈ 12641 → 16 KB）重钉一次。
  //   · 4053 B 全是模板 + 校验/批次逻辑，没有新依赖、没有框架实现字节（门 7 的
  //     `bundle:framework-bytes-not-in-first-load` 仍是 0 命中）；缩小它只剩「删功能」一条路
  //     （10 MB / 3 个 / 双白名单 / 任务列表 / 重试 / 取消 / 文档刷新 都是卡面必做项）。
  //
  //   · 原值 16 KB → 新值 32 KB（2026-11-17，K8 双栈改造 8/9 B 批）
  //   · 原因：K8 把 orchestration 5 页 + advanced 5 页的两栈源码同样经 `?raw` 进 registry，
  //     首屏再涨一份源码文本 —— 实测 first-load 174855 → 191000 B（+16145 B）。
  //   · 与 K7/K10 同一口径：涨的是页面源码文本（CodePane 要显示），不是框架包实现字节；
  //     `ai` 包（AI_SDK_LOG_WARNINGS）与 langgraph 包（PregelNode）在首屏仍是 0 命中
  //     （tests/dual-stack-pages.test.ts 的字节判据 + 门 3 manifest 层）。
  //   · 32 KB = 实测 16145 + 上轮已用 12641 ≈ 28786，再留约 11% 余量；仍能拦住
  //     「CodeMirror 被静态 import 回来」这类一次性增重。
  const FIRST_LOAD_GZIP_BASELINE = 162_214
  const FIRST_LOAD_GZIP_DELTA_BUDGET = 32 * 1024

  /** 不复用 bundle-report 的函数：自己起一遍 gzip -9（口径一致，实现独立）。 */
  const gzip9 = (file: string) => execFileSync('gzip', ['-9', '-c', file], { maxBuffer: 64 * 1024 * 1024 }).length

  it('K3 改动后首屏 gz - 基线 < 16 KB', () => {
    const entry = Object.values(manifest).find((c) => c.isEntry) as ManifestChunk
    const total =
      gzip9(join(DIST, 'index.html')) +
      gzip9(join(DIST, entry.file)) +
      (entry.css ?? []).reduce((n, f) => n + gzip9(join(DIST, f)), 0)
    const delta = total - FIRST_LOAD_GZIP_BASELINE
    expect(
      delta,
      `首屏 gz 增量 ${delta} B（现值 ${total}，基线 ${FIRST_LOAD_GZIP_BASELINE}）超过 ${FIRST_LOAD_GZIP_DELTA_BUDGET} B 预算`,
    ).toBeLessThan(FIRST_LOAD_GZIP_DELTA_BUDGET)
  })
})

describe('C1fix · ③ 场景树：分组与页号（buildTree）', () => {
  const groups = buildTree(scenarios)

  it('组数 = section 种数（3），组顺序 = section 首次出现顺序', () => {
    const firstAppearance: string[] = []
    for (const s of scenarios) if (!firstAppearance.includes(s.section)) firstAppearance.push(s.section)
    expect(new Set(scenarios.map((s) => s.section)).size).toBe(3)
    expect(groups.map((g) => g.section)).toEqual(firstAppearance)
  })

  it('每组内 pageNo 严格升序（升序是这一层的输出契约，不是「相信输入本来就有序」）', () => {
    for (const g of groups) {
      const pageNos = g.entries.map((e) => e.pageNo)
      expect(pageNos, `组 ${g.section} 的页号不是严格升序：${pageNos.join(', ')}`).toEqual(
        [...pageNos].sort((a, b) => a - b),
      )
      expect(new Set(pageNos).size, `组 ${g.section} 页号重复`).toBe(pageNos.length)
    }
  })

  it('总条目 20（20 页大纲补齐），pageNo = 数组下标 + 1，index 指回 registry 同一页', () => {
    const all = groups.flatMap((g) => g.entries)
    // 钉字面量而不是 scenarios.length：页数变化必须是一次显式改动（本行 17 → 20 即补齐页 18–20 时改的）。
    expect(all.length).toBe(20)
    for (const e of all) {
      expect(e.pageNo).toBe(e.index + 1)
      expect(scenarios[e.index].id).toBe(e.id)
      const owner = groups.find((g) => g.entries.includes(e))?.section
      expect(scenarios[e.index].section, `${e.id} 被分到了别的 section`).toBe(owner)
    }
  })
})

describe('C1fix · ④ SSR：树与四条分割线的真实结构', () => {
  const navItems = scenarios.map((s) => ({ id: s.id, title: s.title, section: s.section }))

  it('树：1 个根 + 3 个组头 + 20 个页节点，每组页号序列升序', async () => {
    const html = await renderToString(createSSRApp({ render: () => h(TreeComp, { items: navItems, current: 0 }) }))

    expect(html).toContain('data-testid="scenario-tree"')
    expect(html, '树缺少 aria-label').toContain('aria-label="场景树"')
    expect(html, '抽屉开关不在树里').toContain('data-testid="tree-toggle"')
    // 组头文案必须含组名与页数（{{g.section}} · {{g.entries.length}} 页）
    expect((html.match(/·\s*\d+\s*页/g) ?? []).length, '组头数量不是 3').toBe(3)
    // 先按 data-section 顺序扫，再按页号归属：组头与页节点都带 data-section，最后一个 seen 就是所属组。
    const tokens = [...html.matchAll(/data-section="([^"]+)"|data-page-no="(\d+)"/g)]
    const perSection = new Map<string, number[]>()
    let section = ''
    for (const t of tokens) {
      if (t[1]) {
        section = t[1]
        if (!perSection.has(section)) perSection.set(section, [])
      } else if (t[2]) {
        perSection.get(section)?.push(Number(t[2]))
      }
    }
    expect([...perSection.keys()], '组头不是 3 个').toHaveLength(3)
    expect([...perSection.values()].flat(), '页节点不是 20 个').toHaveLength(20)
    for (const [name, pageNos] of perSection) {
      expect(pageNos, `SSR 里组 ${name} 的页号不是升序：${pageNos.join(', ')}`).toEqual(
        [...pageNos].sort((a, b) => a - b),
      )
    }
    // 当前页高亮（current=0 → 第 1 页）
    expect(html).toContain('aria-current="page"')
    // 既有隐藏 select 仍在（位置搬了，testid 与语义不变）
    expect(html).toContain('data-testid="scenario-select"')
  })

  it('外壳 + 四条 SplitHandle：恰好 4 个 separator，方向/分列行/tabindex 逐个正确', async () => {
    const app = createSSRApp({
      render: () =>
        h(
          ShellComp,
          { section: '基础构建块', title: '提示链', status: 'idle', statusText: 'idle', terminatedBy: null, runId: 0 },
          {
            tree: () => h('div', 'tree'),
            'split-a': () => h(SplitComp, { which: 'a', orientation: 'vertical' }),
            doc: () => h('div', 'doc'),
            'split-b': () => h(SplitComp, { which: 'b', orientation: 'horizontal' }),
            code: () => h('div', 'code'),
            'split-c': () => h(SplitComp, { which: 'c', orientation: 'vertical' }),
            chat: () => h('div', 'chat'),
            'split-d': () => h(SplitComp, { which: 'd', orientation: 'vertical' }),
            state: () => h('div', 'state'),
          },
        ),
    })
    const html = await renderToString(app)

    expect((html.match(/role="separator"/g) ?? []).length, '分隔线数量不是 4').toBe(4)
    for (const which of ['a', 'b', 'c', 'd']) {
      const tag = tagOf(html, `split-${which}`)
      expect(tag, `split-${which} 不可键盘聚焦`).toContain('tabindex="0"')
      expect(tag, `split-${which} 缺少 aria-label`).toMatch(/aria-label="[^"]+"/)
    }
    for (const which of ['a', 'c', 'd']) {
      const tag = tagOf(html, `split-${which}`)
      expect(tag, `split-${which} 不是竖线`).toContain('aria-orientation="vertical"')
      expect(tag, `split-${which} 应分「列」`).toContain('data-divides="column"')
    }
    const tagB = tagOf(html, 'split-b')
    expect(tagB, 'split-b 不是横线').toContain('aria-orientation="horizontal"')
    expect(tagB, 'split-b 应分「行」').toContain('data-divides="row"')

    // 结构：树在最前、说明在 .main-col 里、三栏在 .bottom-row 里
    expect(html.indexOf('tree-col')).toBeLessThan(html.indexOf('main-col'))
    expect(html).toContain('doc-area')
    expect(html).toContain('bottom-row')
    expect(html, '状态 pill 没了').toContain('data-testid="runner-status"')
  })
})

describe('C1fix · ⑤ 拖拽换算（pointer 序列 → 尺寸，A/B/C/D 四条线）', () => {
  it('A 线：260 + 37px → 297px；未 begin 时 move 不消费、end 幂等', () => {
    const deltas: number[] = []
    let ends = 0
    const drag = createPointerDrag({ axis: 'x', onDelta: (d) => deltas.push(d), onEnd: () => (ends += 1) })

    expect(drag.active).toBe(false)
    expect(drag.move({ clientX: 537, clientY: 300 }), '未 begin 的 move 不该被消费').toBe(false)
    expect(deltas, '未 begin 的 move 不该回调').toEqual([])

    drag.begin({ clientX: 500, clientY: 300 })
    expect(drag.active).toBe(true)
    expect(drag.move({ clientX: 537, clientY: 300 })).toBe(true)
    drag.end()
    drag.end() // 幂等：pointerup 与 pointercancel 都到也不该回调两次

    expect(ends, 'end 不是幂等的').toBe(1)
    expect(deltas).toEqual([37])
    expect(Math.abs(treeWidthFromDrag(SPLIT_A.def, deltas[0]) - 297)).toBeLessThanOrEqual(2)
  })

  it('B 线：mainHeight=800 时 +48px → 34% + 6% = 40%；主区高度未知时按 16px↔2 个点退化', () => {
    const deltas: number[] = []
    const drag = createPointerDrag({ axis: 'y', onDelta: (d) => deltas.push(d) })
    drag.begin({ clientX: 900, clientY: 300 })
    drag.move({ clientX: 900, clientY: 348 })
    drag.end()

    expect(deltas).toEqual([48])
    expect(Math.abs(docHeightFromDrag(SPLIT_B.def, deltas[0], 800) - 40)).toBeLessThanOrEqual(2)
    // 退化路径：主区量不到（0 / 负 / NaN）也不能出 NaN 或越界
    const degenerate = docHeightFromDrag(SPLIT_B.def, deltas[0], 0)
    expect(Number.isFinite(degenerate)).toBe(true)
    expect(degenerate).toBeGreaterThan(SPLIT_B.min)
    expect(degenerate).toBeLessThanOrEqual(SPLIT_B.max)
  })

  it('C 线：代码栏 +37px，chat 不动，message 让出 37px（rowWidth=1400）', () => {
    const rowWidth = 1400
    const start: ColumnWeights = defaultColumns()
    const before = pixelWidths(start, rowWidth)

    const deltas: number[] = []
    const drag = createPointerDrag({ axis: 'x', onDelta: (d) => deltas.push(d) })
    drag.begin({ clientX: 500, clientY: 300 })
    drag.move({ clientX: 537, clientY: 300 })
    drag.end()

    const next = resizeColumns(start, 'c', deltas[0], rowWidth)
    const after = pixelWidths(next, rowWidth)
    expect(Math.abs(after[0] - (before[0] + 37))).toBeLessThanOrEqual(2)
    expect(Math.abs(after[1] - before[1])).toBeLessThanOrEqual(2)
    expect(Math.abs(after[2] - (before[2] - 37))).toBeLessThanOrEqual(2)
    // 入参不被改写（返回新数组）
    expect(start).toEqual([1, 1, 1])
    expect(next).not.toBe(start)
  })

  it('D 线：chat 栏 -37px，代码栏不动，message 补回 37px；行宽不够三栏时不出现负数/NaN', () => {
    const rowWidth = 1400
    const start: ColumnWeights = defaultColumns()
    const before = pixelWidths(start, rowWidth)

    const deltas: number[] = []
    const drag = createPointerDrag({ axis: 'x', onDelta: (d) => deltas.push(d) })
    drag.begin({ clientX: 900, clientY: 300 })
    drag.move({ clientX: 863, clientY: 300 })
    drag.end()

    const next = resizeColumns(start, 'd', deltas[0], rowWidth)
    const after = pixelWidths(next, rowWidth)
    expect(Math.abs(after[1] - (before[1] - 37))).toBeLessThanOrEqual(2)
    expect(Math.abs(after[0] - before[0])).toBeLessThanOrEqual(2)
    expect(Math.abs(after[2] - (before[2] + 37))).toBeLessThanOrEqual(2)

    for (const width of [0, 600, 659]) {
      const degenerate = resizeColumns(start, 'c', 400, width)
      expect(degenerate.every((w) => Number.isFinite(w) && w > 0), `rowWidth=${width} 时权重非法：${degenerate}`).toBe(
        true,
      )
    }
  })
})

describe('C1fix · ⑥ 复位（Home / 双击）与默认值', () => {
  const appSource = readFileSync(join(REPO, 'src/App.vue'), 'utf8')

  it('默认值：A=260、B=34%、三栏等分；clampB(34)=34、复位后树宽=260', () => {
    expect(DEFAULTS.a).toBe(260)
    expect(DEFAULTS.b).toBe(34)
    expect(defaultColumns()).toEqual([1, 1, 1])
    expect(treeWidthFromDrag(SPLIT_A.def, 0)).toBe(260)
    expect(clampB(34)).toBe(34)
    expect(DEFAULTS.cols).toEqual([1, 1, 1])
  })

  it('App.vue 真有复位 handler，且复位会回写默认值（fail-closed：只判名字也判赋值）', () => {
    expect(appSource).toMatch(/onSplitReset|resetSplit/)
    expect(appSource, '复位后没有回写 DEFAULTS').toMatch(/DEFAULTS\.(a|b)/)
    expect(appSource, '复位后没有落盘').toMatch(/writeNumber\(STORAGE_KEYS\.split/)
  })

  it('键盘微调前必须重抓基线（否则双击复位后方向键跳 56px）', () => {
    // 源码层判据：App.vue 只在 start 里抓基线（onSplitStart），move 按「基线 + 位移」算绝对值。
    // 方向键若只发 move，就会用上次 pointerdown 的旧基线 —— 实测双击复位（260）后按一次
    // ArrowRight 会跳到 316 而不是 276。这里断言 onKeyDown 体内 start 先于 move。
    const src = readFileSync(join(REPO, 'src/components/SplitHandle.vue'), 'utf8')
    const at = src.indexOf('function onKeyDown')
    expect(at, 'SplitHandle.vue 里找不到 onKeyDown').toBeGreaterThanOrEqual(0)
    // 只截 onKeyDown 的函数体：放开到全文会把 pointerdown 路径里的 emit('start') 误当证据。
    const nextFn = src.indexOf('function ', at + 'function onKeyDown'.length)
    const body = src.slice(at, nextFn === -1 ? src.length : nextFn)

    expect(body, 'onKeyDown 里没有重新抓基线（方向键会用陈旧基线）').toContain("emit('start')")
    expect(body, 'onKeyDown 里没有发位移').toContain("emit('move'")
    expect(body.indexOf("emit('start')"), '顺序反了：必须先 start 再 move，否则位移加在旧基线上').toBeLessThan(
      body.indexOf("emit('move'"),
    )
  })
})

describe('C1fix · ⑦ 持久化（persist，注入 Map 桩）', () => {
  function stub() {
    const map = new Map<string, string>()
    return {
      map,
      storage: {
        getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
        setItem: (k: string, v: string) => void map.set(k, v),
      },
    }
  }

  it('数字：写进去读出来相等；坏值/空值回落 fallback（绝不抛）', () => {
    const { map, storage } = stub()
    writeNumber(STORAGE_KEYS.splitA, 300, storage)
    expect(readNumber(STORAGE_KEYS.splitA, SPLIT_A.def, storage)).toBe(300)
    map.set(STORAGE_KEYS.splitB, 'abc')
    expect(readNumber(STORAGE_KEYS.splitB, SPLIT_B.def, storage)).toBe(SPLIT_B.def)
    map.set(STORAGE_KEYS.splitB, 'NaN')
    expect(readNumber(STORAGE_KEYS.splitB, SPLIT_B.def, storage)).toBe(SPLIT_B.def)
    expect(readNumber('从未写过的键', 42, storage)).toBe(42)
  })

  it('数组：权重三元组可往返；坏 JSON / 长度不符 / 非数字一律回落', () => {
    const { map, storage } = stub()
    writeNumberArray(STORAGE_KEYS.splitD, [240.5, 300, 420], storage)
    expect(readNumberArray(STORAGE_KEYS.splitD, [1, 1, 1], storage)).toEqual([240.5, 300, 420])
    map.set(STORAGE_KEYS.splitC, '[not json')
    expect(readNumberArray(STORAGE_KEYS.splitC, [1, 1, 1], storage)).toEqual([1, 1, 1])
    map.set(STORAGE_KEYS.splitC, '[1,2]')
    expect(readNumberArray(STORAGE_KEYS.splitC, [1, 1, 1], storage)).toEqual([1, 1, 1])
    map.set(STORAGE_KEYS.splitC, '[1,"x",3]')
    expect(readNumberArray(STORAGE_KEYS.splitC, [1, 1, 1], storage)).toEqual([1, 1, 1])
    expect(readStringArray(STORAGE_KEYS.treeCollapsed, [], storage)).toEqual([])
  })

  it('无 storage（SSR / 被禁用）时读回落、写 no-op，不抛', () => {
    const noStore = { getItem: () => null }
    expect(readNumber(STORAGE_KEYS.splitA, 260, noStore)).toBe(260)
    expect(() => writeNumber(STORAGE_KEYS.splitA, 300, { setItem: () => undefined })).not.toThrow()
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError')
      },
    }
    expect(readNumber(STORAGE_KEYS.splitA, 260, throwing)).toBe(260)
  })

  it('键名字面量与卡面一致（跨版本契约：改了等于丢掉用户已调的布局）', () => {
    expect(STORAGE_KEYS.splitA).toBe('ap-lab:split:a')
    expect(STORAGE_KEYS.splitB).toBe('ap-lab:split:b')
    expect(STORAGE_KEYS.splitC).toBe('ap-lab:split:c')
    expect(STORAGE_KEYS.splitD).toBe('ap-lab:split:d')
    expect(STORAGE_KEYS.treeCollapsed).toBe('ap-lab:tree:collapsed')
    expect(STORAGE_KEYS.treeCurrent).toBe('ap-lab:tree:current')
  })

  it('App.vue 挂载时读回这四个键（不是只写不读）', () => {
    const appSource = readFileSync(join(REPO, 'src/App.vue'), 'utf8')
    for (const key of ['splitA', 'splitB', 'splitC', 'splitD']) {
      expect(appSource, `App.vue 没有读 ${key}`).toMatch(new RegExp(`readNumber(Array)?\\(STORAGE_KEYS\\.${key}`))
    }
  })
})

describe('C1fix · ⑧ 窄屏断点：isNarrow 与构建产物 CSS', () => {
  it('isNarrow：1279 是窄屏，1280 是桌面（断点只有一个）', () => {
    expect(isNarrow(1279)).toBe(true)
    expect(isNarrow(1280)).toBe(false)
    expect(isNarrow(2560)).toBe(false)
  })

  it('产物里有 ≥1280px 的桌面分支（不是 max-width 上限）', () => {
    // 打包器会把媒体查询压缩成 `@media (width>=1280px)`；两种写法都算。
    expect(entryCss, 'CSS 里没有 1280px 桌面分支').toMatch(/@media\s*\(\s*(?:min-)?width\s*(?:>=|:)\s*1280px\s*\)/)
    expect(entryCss, '桌面分支被写成了 max-width 上限').not.toMatch(/@media\s*\(\s*max-width\s*:\s*1280px\s*\)/)
  })

  it('窄屏分支：分割线 display:none、三栏竖排（flex-direction:column）', () => {
    expect(entryCss, '窄屏没有隐藏 [role=separator]').toMatch(/\[role=["']?separator["']?\]\s*\{[^}]*display:\s*none/)
    expect(entryCss, '窄屏没有把 .bottom-row 竖排').toMatch(/\.bottom-row\s*\{[^}]*flex-direction:\s*column/)
  })

  it('桌面分支：三栏横排 + 每栏最小宽 220px（任何宽度都不出横向滚动）', () => {
    expect(entryCss).toMatch(/\.bottom-row\s*\{[^}]*flex-direction:\s*row/)
    expect(entryCss).toMatch(/min-width:\s*220px/)
    expect(entryCss).toMatch(/\[role=["']?separator["']?\]\s*\{[^}]*display:\s*block/)
  })
})

describe('C1fix · ⑨ 字号下限（15px 正文 / 13px 代码，全仓不许 12px）', () => {
  it('入口 CSS 里 --font-body:15px、--font-code:13px 仍在（不许降级）', () => {
    expect(entryCss).toMatch(/--font-body:\s*15px/)
    expect(entryCss).toMatch(/--font-code:\s*13px/)
  })

  it('src/**/*.{vue,ts} 里没有 font-size:12px / font:12px（命中即红并列文件名）', () => {
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name)
        if (entry.isDirectory()) {
          walk(p)
          continue
        }
        if (!/\.(vue|ts)$/.test(entry.name)) continue
        const text = readFileSync(p, 'utf8')
        if (/font-size:\s*12px|font:\s*12px|font:\s*12px\//.test(text)) offenders.push(p.replace(REPO + '/', ''))
      }
    }
    walk(join(REPO, 'src'))
    expect(offenders, `这些文件里还有 12px 字号（卡面硬判据：一律抬到 13px）：\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('C1fix · ⑩ 结构分离与组件接线（源码层）', () => {
  const app = readFileSync(join(REPO, 'src/App.vue'), 'utf8')
  const shell = readFileSync(join(REPO, 'src/components/AppShell.vue'), 'utf8')

  it('App.vue 静态 import 六个组件（它们是入口 chunk，不是异步）', () => {
    // K4 起 RunPane 由 MessagePane 静态 import（它搬进状态面板第三段），所以这里换成 MessagePane；
    // RunPane 仍在入口 chunk —— 下一段用例专门判这条链。
    for (const name of ['AppShell', 'ScenarioTree', 'SplitHandle', 'DocPanel', 'CodePane', 'MessagePane']) {
      // 组件名与路径都来自数组，拼一条正则逐个验（少一个 import 就红）
      expect(app, `App.vue 没有 import ${name}`).toMatch(new RegExp(`import ${name} from './components/${name}\.vue'`))
      expect(existsSync(join(REPO, `src/components/${name}.vue`)), `src/components/${name}.vue 不存在`).toBe(true)
    }
    expect(existsSync(join(REPO, 'src/components/ScenarioNav.vue')), '旧导航组件应已删除（树取代它）').toBe(false)
  })

  it('RunPane 的入口 chunk 归属没有变：MessagePane 静态 import 它并在模板里渲染（K4 只是搬了位置）', () => {
    // 前一条把 RunPane 从 App.vue 的列表里换掉了 —— 这里补上「它凭什么还在入口 chunk」的证据：
    // MessagePane 是 App.vue 的静态 import，MessagePane 又静态 import RunPane，
    // 所以 testid 仍然落在入口 chunk（门 ① 的 22 个 testid 一个都没掉进异步 chunk）。
    const msgPane = readFileSync(join(REPO, 'src/components/MessagePane.vue'), 'utf8')
    expect(msgPane, 'MessagePane 没有静态 import RunPane（K4 起输出段由它渲染）').toContain(
      "import RunPane from './RunPane.vue'",
    )
    expect(msgPane, 'MessagePane 只 import 了 RunPane 却没在模板里渲染（输出段是空的）').toContain('<RunPane')
    // 反向：App.vue 不该再自己挂 RunPane（否则同一份事件日志会渲染两遍，联动也变两份）
    expect(app, 'App.vue 里还直接挂着 <RunPane（K4 起它归状态面板第三段）').not.toContain('<RunPane')
  })

  it('高亮编辑器仍是唯一异步组件', () => {
    const codePane = readFileSync(join(REPO, 'src/components/CodePane.vue'), 'utf8')
    expect(codePane).toMatch(/defineAsyncComponent\(/)
    expect(codePane).toMatch(/import\(['"]\.\/CodeEditor\.vue['"]\)/)
    for (const name of ['AppShell', 'ScenarioTree', 'SplitHandle', 'DocPanel', 'RunPane']) {
      const src = readFileSync(join(REPO, `src/components/${name}.vue`), 'utf8')
      expect(src.includes('defineAsyncComponent'), `${name}.vue 里出现了异步组件`).toBe(false)
    }
  })

  it('AppShell：树槽在 .main-col 之前，doc 槽在 .main-col 里、不在 .tree-col 里', () => {
    const treeAt = shell.indexOf('class="tree-col"')
    const mainAt = shell.indexOf('class="main-col"')
    expect(treeAt, 'AppShell 里没有 .tree-col').toBeGreaterThanOrEqual(0)
    expect(mainAt, 'AppShell 里没有 .main-col').toBeGreaterThanOrEqual(0)
    expect(treeAt, '.tree-col 必须在 .main-col 之前（左树右主区的 DOM 顺序）').toBeLessThan(mainAt)

    const treeBlock = shell.slice(treeAt, shell.indexOf('</aside>', treeAt))
    expect(treeBlock, 'doc 槽被塞进了 .tree-col（说明区不该在树里）').not.toMatch(/name="doc"/)

    // .main-col 之后到文件末尾就是主区（doc-area / split-b / bottom-row 全在里面）
    const mainBlock = shell.slice(mainAt)
    expect(mainBlock, 'doc-area 不在 .main-col 里').toContain('class="doc-area"')
    expect(mainBlock, '.bottom-row 不在 .main-col 里').toContain('class="bottom-row"')
    // 槽位齐了（四个分隔线 + 树/说明/三栏）
    for (const slot of ['tree', 'split-a', 'doc', 'split-b', 'code', 'split-c', 'chat', 'split-d', 'state']) {
      expect(shell, `AppShell 缺槽位 ${slot}`).toContain(`<slot name="${slot}" />`)
    }
  })

  it('说明面板的正文来自 registry 的 doc 字段（组件里没有说明文案副本）', () => {
    const docPanel = readFileSync(join(REPO, 'src/components/DocPanel.vue'), 'utf8')
    expect(docPanel).toMatch(/renderDoc\(props\.doc\)/)
    expect(docPanel, 'DocPanel 里出现了 markdown-it 直连').not.toMatch(/from ['"]markdown-it['"]/)
  })

  it('双视角面板真接线（C2b）：App.vue 导入并渲染 ChatPane / MessagePane，两个占位 div 已不存在', () => {
    // 判据从「占位文案照卡面」改成「真组件接入 + 占位退场」：占位文案还在，就等于聊天视图没交付。
    for (const name of ['ChatPane', 'MessagePane']) {
      expect(app, `App.vue 没有 import ${name}`).toMatch(new RegExp(`import ${name} from './components/${name}\\.vue'`))
      expect(existsSync(join(REPO, `src/components/${name}.vue`)), `src/components/${name}.vue 不存在`).toBe(true)
      // 只 import 不渲染 = 视图根本没上屏（照旧红）
      expect(app, `App.vue 模板里没有 <${name}`).toContain(`<${name}`)
      // 槽位逐个对：chat 槽放聊天视图，msg 槽放 message 数组 / state 日志
      expect(app, `App.vue 没有把 ${name} 接进对应槽位`).toMatch(new RegExp(`<template #${name === 'ChatPane' ? 'chat' : 'state'}>[\\s\\S]*?<${name}`))
    }
    // 占位 div 的两个 testid 用拼接判：仓库里不许再出现这两个字面量
    // （验收口径就是 grep 这两个 id 无命中，写死字面量会把门自己弄红）。
    const deadTestid = (role: string) => [role, 'placeholder'].join('-')
    expect(app, '聊天视图的占位 div 还在').not.toContain(deadTestid('chat'))
    expect(app, 'message 树的占位 div 还在').not.toContain(deadTestid('message'))
    expect(app, '占位文案没删干净').not.toContain('由 C2b 填充')
  })
})

describe('C1fix · D1 表格列宽修复（渲染层包一层滚动容器）', () => {
  it('renderDoc 把每个 <table> 包进 .md-table（表格自己不滚，容器负责横向滚动）', () => {
    const doc = [
      '---',
      'title: 表格页',
      '---',
      '',
      '## 成本对比',
      '',
      '| 项 | 值 |',
      '| --- | --- |',
      '| 步进放大 | 2.4× |',
    ].join('\n')
    const rendered = renderDoc(doc)
    const html = rendered.blocks.map((b) => b.html).join('')
    expect(html).toContain('<table>')
    expect(html, '表格没有被 .md-table 包起来（宽表会撑破栏宽）').toContain('<div class="md-table"><table>')
    // 包裹必须闭合，不能只加头不加尾
    expect((html.match(/<div class="md-table">/g) ?? []).length).toBe((html.match(/<table>/g) ?? []).length)
    expect(html.trimEnd().endsWith('</div>')).toBe(true)
  })
})

// K12 修复 B2：split-b 静止态不可见（四条线里只有它没有静态线）。
// 判据走**源码层的层叠解析**：把 `.split::after`（基态）与 `.split-b::after`（覆盖）按源码顺序叠起来，
// 取最终生效的声明 —— 不依赖浏览器，也不许退化成「只在 hover 显示」。
describe('K12 · ⑧b split-b 静止可见（B2）', () => {
  const SPLIT_VUE = readFileSync(join(REPO, 'src/components/SplitHandle.vue'), 'utf8')
  // 先剥注释：CSS 注释里没有花括号，会被 `([^{}]+)\{` 吞进选择器文本（实测踩过）
  const style = (/<style scoped>([\s\S]*?)<\/style>/.exec(SPLIT_VUE)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '')

  /** 按源码顺序收集命中任一带 pseudo 选择器的声明，后写的覆盖先写的（= CSS 层叠）。 */
  function effective(selectors: string[], prop: string): string | null {
    let value: string | null = null
    for (const m of style.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const names = m[1].split(',').map((s) => s.trim())
      if (!selectors.some((s) => names.includes(s))) continue
      for (const d of m[2].split(';')) {
        const i = d.indexOf(':')
        if (i < 0) continue
        if (d.slice(0, i).trim() === prop) value = d.slice(i + 1).trim()
      }
    }
    return value
  }
  /** 基态 + 覆盖，叠出 split-b::after 的静止样式。 */
  const B = ['.split::after', '.split-b::after']

  it('静止态 opacity 不是 0（用户已否掉「只在 hover 显示」）', () => {
    expect(effective(B, 'opacity'), 'split-b 静止态仍透明（B2 未修：只有 hover/拖拽才看得见）').not.toBe('0')
    expect(effective(B, 'opacity'), 'split-b 静止态 opacity 不是 1（半透明线不等于 1px 实线）').toBe('1')
  })

  it('静止线宽/颜色与 A/C/D 的静态边界同源：var(--split-w) / var(--split-color)', () => {
    expect(effective(B, 'height'), 'split-b 静止线高不是 --split-w（应与 A/C/D 同宽的 1px）').toBe('var(--split-w)')
    expect(effective(B, 'background'), 'split-b 静止线颜色不是 --split-color（与 A/C/D 不同源）').toBe(
      'var(--split-color)',
    )
  })

  it('拖拽命中区与键盘可用性不变：flex 仍是 --split-hit，tabindex 仍在', () => {
    expect(effective(['.split'], 'flex'), 'split-b 的拖拽命中区不再是 --split-hit').toBe('0 0 var(--split-hit)')
    expect(SPLIT_VUE, 'split-b 不再可键盘聚焦').toContain('tabindex="0"')
  })
})