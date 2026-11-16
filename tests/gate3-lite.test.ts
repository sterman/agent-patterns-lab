// 门 3 轻量版（用户 2026-11-08 裁定：自用项目不做严格 Playwright E2E，见 docs/acceptance-gates.md §3）。
//
// 原 §3 三条断言的去向（交付里要如实写，PM 在 §0.1/§6.0 登记「不适用（自用项目）」）：
//   1. `e2e:run-fail-button`（点 [data-testid=run-fail] → fail 证据 + 回 ok 态）——**放弃**：
//      要有真浏览器点按钮，纯 Node 读产物验不了；其「证据正确」部分已由门 2b（事件类型 + 精确字段）覆盖。
//   2. `e2e:cost-render-matches-events`（逐元素重算 data-ratio）——**放弃**：要读 DOM 并逐元素重算，
//      同样只有真浏览器能做；「事件里的数字对不对」已由门 2b / 门 6 断言，剩下的是渲染层，本版不验。
//   3. `e2e:no-framework-chunk-on-handwritten`（手写页网络日志不得出现 worker-framework）——**保留意图，
//      形态改为静态**：不需要浏览器，读构建产物就能判「手写路径带没带框架 runtime」。本文件即是这一条。
//
// 为什么不能照抄「打开手写页看网络日志」：本仓库**不是一页一个 entry**。
//   · 单 entry SPA（index.html）+ 两个 worker 宿主（runtime/worker.ts / runtime/worker-framework.ts）；
//   · 16 个场景是 registry 里的 `?raw` 数据，不是构建入口，manifest 里没有「页级 entry」。
// 所以「手写页的 entry + 静态 import 闭包」在产物上的对应物是三层，全部纯 Node 可验：
//   ① 分页层（分母来自 registry）：每个手写页的**源码**不得 import 框架 runtime；框架页必须 import。
//      这是页级判据，也是卡里变异实测的红点（往里加一行 import 就红）。
//   ② manifest 层：单 entry；entry 的 imports/dynamicImports **递归**闭包里不得出现 worker-framework chunk；
//      框架 chunk 只能以 new Worker(new URL(...)) 的 assets（URL 引用）挂上来。
//   ③ 字节层：手写执行路径（entry chunk + 手写宿主 chunk）里不得有框架 runtime 的字节；
//      框架宿主 chunk 里必须有（两侧 fail-closed，bundler 换标记后门要红，不许静默变绿）。
//      这一层抓的是 `bd581a7` 那类回归：把 langgraph 内联进所有宿主（47 → 320 KB gz，两个体积门全绿）。
//
// 门 7 §7 的 `bundle:handwritten-pages-exclude-framework` 由本文件的 ①②③ 兑现，不再依赖 E2E。
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { scenarios } from '../src/registry'

const REPO = resolve(import.meta.dirname, '..')
const DIST = join(REPO, 'dist')
const MANIFEST_PATH = join(DIST, '.vite/manifest.json')
const VITE_BIN = join(REPO, 'node_modules/vite/bin/vite.js')

// 框架 runtime 的**字节**标记：langgraph 自己产出的字符串 `expected PregelNode`。
// 选它的理由：① 压缩不会改名或删掉字符串字面量；② 本仓库自己的页面源码/文档里不出现
// （下面有一条断言守这个前提，前提被破坏时门要红，而不是悄悄放过）。
const FRAMEWORK_MARKER = 'PregelNode'

// 产物命名：vite 按源文件名出 chunk，`worker-framework-<hash>.js` 与 `worker-<hash>.js` 不混淆。
const FRAMEWORK_CHUNK = /^assets\/worker-framework-[\w-]+\.js$/
const HAND_CHUNK = /^assets\/worker-[\w-]+\.js$/

interface ManifestChunk {
  file: string
  name?: string
  src?: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  imports?: string[]
  dynamicImports?: string[]
  assets?: string[]
  css?: string[]
}
type Manifest = Record<string, ManifestChunk>

// 子进程的环境变量必须清干净，否则「测试内构建」验的不是生产产物：
//   · VITEST* —— 否则它把自己当成某个 worker 而不是独立 CLI（同 tests/test-baseline.test.ts）
//   · NODE_ENV / MODE —— vite 按它们切产物形态（development vs production 的分支、minify、
//     define 注入）。实测 `NODE_ENV=test vite build` 与生产构建的 index chunk 文件名/hash 不同
//     （index-CE4pWd_z.js vs index-DDos5mNi.js），字节也不同 —— 留着它，门验的就是另一份产物。
//   · VITE_* —— 会被 vite 注入 import.meta.env，直接改变产物字节。
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) {
    if (k.startsWith('VITEST') || k.startsWith('VITE_') || k === 'NODE_ENV' || k === 'MODE') delete env[k]
  }
  return env
}

// manifest 的 imports/dynamicImports 递归闭包。**只走一层不算数**（合成 manifest 用例守这条）。
function closure(m: Manifest, entryKey: string): { keys: string[]; files: string[] } {
  const keys: string[] = []
  const seen = new Set<string>()
  const stack = [entryKey]
  while (stack.length > 0) {
    const key = stack.pop() as string
    if (seen.has(key)) continue
    seen.add(key)
    keys.push(key)
    const chunk = m[key]
    if (!chunk) continue
    for (const next of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])]) stack.push(next)
  }
  return { keys, files: keys.map((k) => m[k]?.file).filter((f): f is string => Boolean(f)) }
}

// 磁盘上的场景目录（每个目录自带 scenario.ts）。只用来和 registry 交叉核对，**不当分母**。
// 双栈（K7）后 `stacks/<stack>/scenario.ts` 也是「目录里有个 scenario.ts」，但**栈不是页**。
// 判据改成「有 doc.md 的目录才是页」：doc.md 是页级资产（两栈共用一份），栈目录没有它。
function pageDirs(): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (entry.name === 'doc.md') out.push(dir)
    }
  }
  walk(join(REPO, 'src/scenarios'))
  return out.sort()
}

let manifest: Manifest
let buildLog = ''

beforeAll(() => {
  // 用**不带任何 CLI flag** 的真构建：manifest 必须来自 vite.config.ts 的 build.manifest。
  buildLog = execFileSync(process.execPath, [VITE_BIN, 'build'], {
    cwd: REPO,
    encoding: 'utf8',
    env: childEnv(),
    timeout: 300_000,
  })
  manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Manifest
}, 300_000)

describe('门 3 轻量版 · ① 分页层：分母来自 registry，不来自扫描器', () => {
  it('page-count —— 20 页 = 17 手写 + 3 框架，id 唯一，每页磁盘上有 scenario.ts/doc.md/fixtures.ts', () => {
    expect(scenarios.length).toBe(20)
    expect(new Set(scenarios.map((s) => s.id)).size).toBe(scenarios.length)
    expect(scenarios.filter((s) => s.runtime === 'hand-written').length).toBe(17)
    expect(scenarios.filter((s) => s.runtime === 'framework').length).toBe(3)

    const dirs = pageDirs()
    for (const s of scenarios) {
      const dir = dirs.find((d) => d.endsWith(`/${s.id}`))
      expect(dir, `registry 页 ${s.id} 在 src/scenarios 下找不到目录`).toBeTruthy()
      for (const f of ['scenario.ts', 'doc.md', 'fixtures.ts']) {
        expect(existsSync(join(dir as string, f)), `${s.id} 缺 ${f}`).toBe(true)
      }
    }
    // 扫描只做交叉核对：磁盘上的场景目录数必须等于 registry 页数（多一个 = 有页没进 registry）
    expect(dirs.length, `磁盘上有 ${dirs.length} 个场景目录：\n${dirs.join('\n')}`).toBe(scenarios.length)
  })

  it('handwritten:no-framework-import —— 手写页**默认栈**的每个文件都不得 import 框架 runtime', () => {
    const handWritten = scenarios.filter((s) => s.runtime === 'hand-written')
    expect(handWritten.length).toBe(17) // 分母来自 registry
    const FORBIDDEN = /@langchain\/langgraph|runtime\/framework|worker-framework/
    for (const s of handWritten) {
      // 双栈后逐**文件**扫，不看投影出来的单份 `s.code`：栈多文件时只扫入口会漏掉依赖文件。
      for (const [rel, text] of Object.entries(s.stacks[s.defaultStack].files)) {
        const hit = text.match(FORBIDDEN)
        expect(hit?.[0], `手写页 ${s.id} 的默认栈文件 ${rel} import 了框架 runtime（命中 «${hit?.[0]}»）`).toBeUndefined()
      }
    }
  })

  // 双栈（K7）后的新不变量：迁移过的栈（入口在 `stacks/` 下）里，**只有 langgraph 栈**能引 langgraph；
  // ai-sdk 栈引了框架 = 假双栈（两条路径其实是同一份实现）。
  it('stack:framework-owner —— 迁移过的栈里只有 langgraph 栈可以 import @langchain/langgraph', () => {
    const migrated = scenarios.filter((s) => s.stacks[s.defaultStack].entry.startsWith('stacks/'))
    expect(migrated.length, '迁移过的页一页都没有：这条门的分母为 0，等于什么都没守').toBeGreaterThan(0)
    for (const s of migrated) {
      for (const [stackId, stack] of Object.entries(s.stacks)) {
        const importsLg = Object.values(stack.files).some((t) => /@langchain\/langgraph/.test(t))
        expect(importsLg, `${s.id}/${stackId}: 栈 ${stackId} ${importsLg ? '引了' : '没引'} langgraph`).toBe(stackId === 'langgraph')
      }
    }
  })

  it('framework:must-import —— 每个框架页的框架栏都必须 import @langchain/langgraph（否则是假框架页）', () => {
    const frameworkPages = scenarios.filter((s) => s.runtime === 'framework')
    expect(frameworkPages.length).toBe(3) // 分母来自 registry
    for (const s of frameworkPages) {
      // K8 起框架页也拆了双栈：图在 `stacks/langgraph/scenario.ts`，页根是**零框架依赖**的共享业务核心
      // （它要能被 runPageFixture 单文件跑，也要被 ai-sdk 栈复用）。所以判据按栈取：
      //   · 迁移过的页（入口在 stacks/ 下）→ 查 langgraph 栈的入口源码；
      //   · 未迁移的过渡态 → 查投影出来的单份源码（老判据）。
      // 「运行时真的用上了 langgraph」另由 `stack:framework-owner`（只允许 langgraph 栈 import）兜住。
      const migrated = s.stacks[s.defaultStack].entry.startsWith('stacks/')
      const src = migrated ? s.stacks.langgraph.files[s.stacks.langgraph.entry] : s.code
      expect(src, `框架页 ${s.id} 的框架栏没 import @langchain/langgraph`).toMatch(/@langchain\/langgraph/)
    }
  })

  it('marker-premise —— 页面源码（含每个栈的每个文件）/文档里不出现框架字节标记（否则 ③ 字节层会假红）', () => {
    for (const s of scenarios) {
      for (const [stackId, stack] of Object.entries(s.stacks)) {
        for (const [rel, text] of Object.entries(stack.files)) {
          expect(text.includes(FRAMEWORK_MARKER), `${s.id}/${stackId} 的 ${rel} 文本含 ${FRAMEWORK_MARKER}`).toBe(false)
        }
      }
      expect(s.doc.includes(FRAMEWORK_MARKER), `${s.id} 的 doc.md 文本含 ${FRAMEWORK_MARKER}`).toBe(false)
    }
  })
})

describe('门 3 轻量版 · ② manifest 层：构建产物里的 import 图', () => {
  it('build:manifest —— 无 CLI flag 的构建默认产出 dist/.vite/manifest.json（配置真生效）', () => {
    expect(
      existsSync(MANIFEST_PATH),
      `构建没有产出 ${MANIFEST_PATH}\n构建输出尾部：\n${buildLog.slice(-1500)}`,
    ).toBe(true)
    expect(existsSync(join(DIST, '.vite/manifest.json'))).toBe(true)
  })

  it('single-entry —— 只有一个 isEntry（index.html），与「单 entry SPA + 两个 worker 宿主」架构一致', () => {
    const entries = Object.entries(manifest).filter(([, c]) => c.isEntry)
    expect(entries.map(([k]) => k)).toEqual(['index.html'])
  })

  it('entry-closure:no-framework —— entry 的 imports/dynamicImports 递归闭包里没有 worker-framework chunk', () => {
    const { keys, files } = closure(manifest, 'index.html')
    const hit = [...keys, ...files].filter((x) => /worker-framework/.test(x))
    expect(hit, `entry 的静态 import 闭包 [${keys.join(' → ')}] 里出现了框架 chunk：${hit.join(', ')}`).toEqual([])
  })

  it('framework-chunk:url-only —— 框架 chunk 只以 assets（new Worker(new URL)）挂载，不进静态 import 图', () => {
    const entry = manifest['index.html'] as ManifestChunk
    const assets = entry.assets ?? []
    const frameworkChunks = assets.filter((f) => FRAMEWORK_CHUNK.test(f))
    const handChunks = assets.filter((f) => HAND_CHUNK.test(f) && !FRAMEWORK_CHUNK.test(f))

    // 两个宿主 chunk 各恰好一个：手写宿主 + 框架宿主
    expect(frameworkChunks.length, `assets 里的框架 chunk：${frameworkChunks.join(', ') || '（无）'}`).toBe(1)
    expect(handChunks.length, `assets 里的手写宿主 chunk：${handChunks.join(', ') || '（无）'}`).toBe(1)

    for (const f of [...frameworkChunks, ...handChunks]) {
      expect(existsSync(join(DIST, f)), `manifest 声明了 ${f}，磁盘上没有`).toBe(true)
    }
    // 框架 chunk 不得出现在任何静态 import / dynamicImport 边上
    const edges = [...(entry.imports ?? []), ...(entry.dynamicImports ?? [])]
    expect(edges.filter((e) => /worker-framework/.test(e))).toEqual([])
  })
})

describe('门 3 轻量版 · ③ 字节层：手写执行路径不含框架 runtime（两侧 fail-closed）', () => {
  it('handwritten-path:no-framework-bytes —— entry chunk 与手写宿主都不含框架 runtime，框架宿主必须含', () => {
    const entry = manifest['index.html'] as ManifestChunk
    const assets = entry.assets ?? []
    const frameworkChunk = assets.find((f) => FRAMEWORK_CHUNK.test(f))
    const handChunk = assets.find((f) => HAND_CHUNK.test(f) && !FRAMEWORK_CHUNK.test(f))
    expect(frameworkChunk, 'assets 里没有框架宿主 chunk').toBeTruthy()
    expect(handChunk, 'assets 里没有手写宿主 chunk').toBeTruthy()

    const read = (f: string) => readFileSync(join(DIST, f), 'utf8')
    const frameworkBytes = read(frameworkChunk as string)
    const handBytes = read(handChunk as string)
    const entryBytes = read(entry.file)

    // 正面：框架宿主里必须真有框架 runtime —— 标记失效时这一条先红，门不会静默变绿
    expect(
      frameworkBytes.includes(FRAMEWORK_MARKER),
      `框架宿主 ${frameworkChunk} 里读不到 ${FRAMEWORK_MARKER}，字节标记需要更新`,
    ).toBe(true)

    // 反面：手写宿主（sandbox）与 entry chunk 都不得含框架 runtime
    expect(
      handBytes.includes(FRAMEWORK_MARKER),
      `手写宿主 ${handChunk} 里出现框架 runtime 字节（${FRAMEWORK_MARKER}）—— langgraph 被内联进手写宿主了`,
    ).toBe(false)
    expect(
      entryBytes.includes(FRAMEWORK_MARKER),
      `entry chunk ${entry.file} 里出现框架 runtime 字节（${FRAMEWORK_MARKER}）`,
    ).toBe(false)
  })

  it('closure-walk:recursive —— 合成 manifest 里第 3 层的 worker-framework 必须被找到（只一层不算数）', () => {
    const fake: Manifest = {
      'index.html': { file: 'assets/index.js', isEntry: true, imports: ['_shared'], assets: [] },
      _shared: { file: 'assets/shared.js', imports: ['_deep'] },
      _deep: { file: 'assets/deep.js', dynamicImports: ['worker-framework.ts'] },
      'worker-framework.ts': { file: 'assets/worker-framework-abc123.js' },
    }
    // 只走一层（entry.imports 的直接 import）看不到它 —— 这正是「只一层不算数」的实证
    const oneLevel = (fake['index.html'].imports ?? []).flatMap((k) => fake[k]?.imports ?? [])
    expect(oneLevel).not.toContain('worker-framework.ts')

    const { files } = closure(fake, 'index.html')
    expect(files).toContain('assets/worker-framework-abc123.js')
  })
})

// ── ④ 构建环境（G2：门验的必须是生产产物）─────────────────────────────────────────
// 病：childEnv() 只删 VITEST*，vitest 跑测试时 NODE_ENV=test 会被子进程继承，
// `vite build` 据此走非生产分支 —— 门里那套「手写路径不带框架 runtime」的断言，验的是一份
// 生产环境根本不会产出的产物。本档把「测试内构建」与「显式生产构建」逐字节对齐。
//
// 主构建（beforeAll 那条）**仍然不带任何 CLI flag** —— 这是门的设计：manifest 必须来自
// vite.config.ts，而不是「测试会加参」。下面的对比构建允许带 --outDir/--emptyOutDir，
// 只为隔离出一个可清理的目录；flag 改变不了产物内容（outDir 是路径，不是编译选项）。
const PROD_DIST = join(REPO, '.gate3-prod-dist')

/** 一棵产物树里的全部文件（相对路径，已排序；含 dist/.vite/manifest.json）。 */
function walkRel(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else out.push(relative(root, p).split('\\').join('/'))
    }
  }
  walk(root)
  return out.sort()
}

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

describe('门 3 轻量版 · ④ 构建环境：测试内构建 == 显式生产构建', () => {
  it('childEnv() 去掉了 NODE_ENV / MODE 与全部 VITEST* / VITE_*（留着就验的不是生产产物）', () => {
    const env = childEnv()
    expect(env.NODE_ENV, `childEnv() 还带着 NODE_ENV=${String(env.NODE_ENV)}，vite 会按它切非生产分支`).toBeUndefined()
    expect(env.MODE, `childEnv() 还带着 MODE=${String(env.MODE)}`).toBeUndefined()
    const vitestKeys = Object.keys(env).filter((k) => k.startsWith('VITEST'))
    expect(vitestKeys, `childEnv() 里残留 VITEST*：${vitestKeys.join(', ')}`).toEqual([])
    const viteKeys = Object.keys(env).filter((k) => k.startsWith('VITE_'))
    expect(viteKeys, `childEnv() 里残留 VITE_*：${viteKeys.join(', ')}`).toEqual([])
  })

  it('显式生产构建（NODE_ENV=production）的产物与测试内构建逐字节相同，且对比目录用完即清', () => {
    let prodFiles: string[] = []
    try {
      execFileSync(process.execPath, [VITE_BIN, 'build', '--outDir', '.gate3-prod-dist', '--emptyOutDir'], {
        cwd: REPO,
        encoding: 'utf8',
        env: { ...childEnv(), NODE_ENV: 'production' },
        timeout: 300_000,
      })
      prodFiles = walkRel(PROD_DIST)
      // ⑤ 扫不到东西不算通过：两棵树都空时下面的相等断言是空转。
      expect(prodFiles.length, `生产构建没有产出任何文件（${PROD_DIST}）`).toBeGreaterThan(0)

      const distFiles = walkRel(DIST)
      const distSet = new Set(distFiles)
      const prodSet = new Set(prodFiles)
      const onlyInDist = distFiles.filter((f) => !prodSet.has(f))
      const onlyInProd = prodFiles.filter((f) => !distSet.has(f))
      // 文件相对路径集合相等（失败时把差异文件逐个列出来，不是一句 not.toBe）
      expect(
        { onlyInDist, onlyInProd },
        `两棵产物树的文件集不同：\n  只在 dist/：${onlyInDist.join(', ') || '（无）'}\n  只在 .gate3-prod-dist/：${onlyInProd.join(', ') || '（无）'}`,
      ).toEqual({ onlyInDist: [], onlyInProd: [] })

      // 每个文件 sha256 相等 = 测试内构建真的产出了生产字节（chunk hash 也在这里被钉住）
      const changed = distFiles
        .map((f) => ({ f, a: sha256(join(DIST, f)), b: sha256(join(PROD_DIST, f)) }))
        .filter(({ a, b }) => a !== b)
        .map(({ f, a, b }) => `${f}（dist=${a.slice(0, 12)} prod=${b.slice(0, 12)}）`)
      expect(changed, `以下文件字节不同，测试内构建不是生产产物：\n${changed.join('\n')}`).toEqual([])
    } finally {
      rmSync(PROD_DIST, { recursive: true, force: true })
    }
    // 对比完即清理：残留目录会让下一次比较悄悄带上上一次的文件。
    expect(existsSync(PROD_DIST), `${PROD_DIST} 没被清掉`).toBe(false)
  }, 300_000)
})
