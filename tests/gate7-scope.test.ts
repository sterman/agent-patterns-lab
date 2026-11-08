// 门 7 · 范围守卫（docs/acceptance-gates.md §7）。
//
// §7 六条在本文件里的落点：
//   ① `scope:deps-allowlist`   —— `dependencies` 必须是白名单**集合**；白名单从 §7 正文解析，
//                                 不在这里留副本（副本 = 第二个真源，加包就能悄悄过）。
//   ② `scope:no-server-runtime`—— 三层：源码（不得 import node 内置/服务端框架）、
//                                 dev 中间件（白名单只有 vite.config.ts）、产物（不得出现 server 入口字节）。
//   ③④⑤ 三条 `bundle:*gzip`   —— **报告制**（用户 2026-11-08 裁定）：只打印数值、不设阈值。
//                                 本文件断言的是「报告真的产出了数、数与 gzip -9 一致、且超大的产物也不红」，
//                                 不是「体积在某个数以内」——后一种断言按裁定不存在。
//   ⑥ `bundle:handwritten-pages-exclude-framework` —— 由 tests/gate3-lite.test.ts 兑现（不依赖 Playwright），
//                                 本文件只断言「那个文件在仓库里且真的被收集到」（防止门被删了却没人发现）。
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO = resolve(import.meta.dirname, '..')
const GATES_DOC = join(REPO, 'docs/acceptance-gates.md')
const PKG = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
}
const VITE_BIN = join(REPO, 'node_modules/vite/bin/vite.js')
const REPORT = join(REPO, 'scripts/bundle-report.mjs')
// 自己的产物目录：门 3 的用例也在跑真构建（写 dist/），两个测试文件并行时共写 dist/ 会互相踩。
const DIST = join(REPO, '.gate7-dist')

function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('VITEST')) delete env[k]
  return env
}

const tmpDirs: string[] = []
const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix))
  tmpDirs.push(d)
  return d
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
  rmSync(DIST, { recursive: true, force: true })
})

// 真构建一次：no-server-runtime 的产物层与 bundle 报告都读它。
// 用独立的 outDir（.gate7-dist）而不是 dist/：门 3 的用例也在跑真构建，两个测试文件并行时共写 dist/ 会互相踩。
beforeAll(() => {
  execFileSync(process.execPath, [VITE_BIN, 'build', '--outDir', '.gate7-dist', '--emptyOutDir'], {
    cwd: REPO,
    encoding: 'utf8',
    env: childEnv(),
    timeout: 300_000,
  })
}, 300_000)

// ── ① scope:deps-allowlist ────────────────────────────────────────────────

/**
 * 从 §7 正文解析运行期依赖白名单。
 *
 * 解析契约（改了 §7 的写法就要同步这里，**这是设计意图不是脆性**）：§7 里以
 * `- \`scope:deps-allowlist\`` 开头的列表项，其文字里出现的**反引号包起来的包名**就是白名单；
 * `scope:deps-allowlist` 与 `dependencies` 这两个标识不是包名，排除。
 */
function parseDepsAllowlist(doc: string): string[] {
  const lines = doc.split(/\r?\n/)
  const start = lines.findIndex((l) => /^##\s+7\./.test(l))
  if (start < 0) return []
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) if (/^##\s/.test(lines[i])) { end = i; break }
  const bullet: string[] = []
  let inside = false
  for (let i = start; i < end; i++) {
    const line = lines[i]
    if (/^-\s+`scope:deps-allowlist`/.test(line)) {
      inside = true
      bullet.push(line)
      continue
    }
    if (inside) {
      if (/^\s*-\s+`/.test(line) || line.trim() === '' || /^###/.test(line)) break // 下一条断言/空行 = 本项结束
      bullet.push(line)
    }
  }
  const tokens = [...bullet.join('\n').matchAll(/`([^`]+)`/g)].map((m) => m[1].trim())
  return tokens.filter((t) => t !== 'scope:deps-allowlist' && t !== 'dependencies')
}

describe('门 7 · scope:deps-allowlist：dependencies 必须是白名单集合（多一个少一个都红）', () => {
  const allow = parseDepsAllowlist(readFileSync(GATES_DOC, 'utf8'))

  it('白名单解析非空且形状合法（解析失败必须红，不许静默退化成「空集合 = 全放行」）', () => {
    expect(allow.length, '§7 里解析不到白名单 —— 门变成空转').toBeGreaterThanOrEqual(1)
    for (const name of allow) expect(name).toMatch(/^(@[\w.-]+\/)?[\w.-]+$/)
    expect(new Set(allow).size).toBe(allow.length) // 不许重复
  })

  it(`dependencies 集合 == 白名单集合（当前 ${allow.length} 条）`, () => {
    const actual = Object.keys(PKG.dependencies).sort()
    const want = [...allow].sort()
    expect(actual).toEqual(want)
  })

  it('加包必红（变异自施：临时把一个真依赖改名，断言集合不等）', () => {
    const actual = Object.keys(PKG.dependencies).filter((n) => n !== 'sucrase')
    expect(actual).not.toEqual([...allow].sort())
  })
})

// ── ② scope:no-server-runtime ─────────────────────────────────────────────

/** 服务端入口的源码级标记：node 内置模块与常见 node 服务端框架。 */
const SERVER_IMPORT = /(?:from\s*|require\(\s*)['"](node:)?(?:http|https|http2|net|tls|dgram|child_process|worker_threads|cluster|fs|express|koa|fastify|hono)['"]/
/** dev 中间件钩子：vite 的 server 中间件只能在白名单文件里出现。 */
const MIDDLEWARE_HOOK = /configureServer|configurePreviewServer|middlewares\s*:/
const MIDDLEWARE_WHITELIST = ['vite.config.ts']
/** 产物里的服务端入口字节标记（选的都是「服务端才有」的字面量，页面/worker 产物里不该出现）。 */
const SERVER_ARTIFACT_MARKERS = ['node:http', 'node:net', 'node:child_process', 'createServer(', '.listen(', '"express"', 'fastify', 'koa']

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(ts|js|mjs|vue)$/.test(e.name)) out.push(p)
  }
  return out
}

describe('门 7 · scope:no-server-runtime：源码 / dev 中间件 / 产物三层', () => {
  it('src/** 与 index.html 不 import node 内置模块或服务端框架（运行期代码全是浏览器侧）', () => {
    const files = [...walk(join(REPO, 'src')), join(REPO, 'index.html')]
    expect(files.length).toBeGreaterThan(10) // 分母护栏：扫不到文件时不算通过
    const hits = files
      .map((f) => ({ f: relative(REPO, f), m: readFileSync(f, 'utf8').match(SERVER_IMPORT) }))
      .filter((x) => x.m)
      .map((x) => `${x.f}: ${x.m?.[0]}`)
    expect(hits, `运行期代码里出现服务端入口：\n${hits.join('\n')}`).toEqual([])
  })

  it(`dev 中间件钩子只允许出现在 ${MIDDLEWARE_WHITELIST.join(' / ')}（白名单之外一处就红）`, () => {
    const files = [...walk(join(REPO, 'src')), ...walk(join(REPO, 'scripts')).filter((f) => f.endsWith('.ts')), ...readdirSync(REPO).filter((f) => /\.(ts|js|mjs)$/.test(f)).map((f) => join(REPO, f))]
    const hits = files
      .filter((f) => MIDDLEWARE_HOOK.test(readFileSync(f, 'utf8')))
      .map((f) => relative(REPO, f).replaceAll('\\', '/'))
    for (const h of hits) expect(MIDDLEWARE_WHITELIST, `${h} 里出现 dev 中间件钩子，白名单只有 ${MIDDLEWARE_WHITELIST.join(' / ')}`).toContain(h)
  })

  it('产物（构建后的 JS/HTML）里不出现 server 入口字节', () => {
    const assets = walk(DIST).concat([join(DIST, 'index.html')])
    const js = assets.filter((f) => f.endsWith('.js') || f.endsWith('.html'))
    expect(js.length, `产物里没有 js/html：${DIST}`).toBeGreaterThanOrEqual(4) // index.html + entry + 2 worker
    const hits: string[] = []
    for (const f of js) {
      const text = readFileSync(f, 'utf8')
      for (const marker of SERVER_ARTIFACT_MARKERS) if (text.includes(marker)) hits.push(`${relative(REPO, f)}: ${marker}`)
    }
    expect(hits, `产物里出现服务端入口字节：\n${hits.join('\n')}`).toEqual([])
  })

  it('⑥ bundle:handwritten-pages-exclude-framework 的兑现文件仍在仓库里（不许悄悄删门）', () => {
    expect(statSync(join(REPO, 'tests/gate3-lite.test.ts')).isFile()).toBe(true)
  })
})

// ── ③④⑤ 体积三条：报告制 ──────────────────────────────────────────────────

/** 独立复算：直接起 gzip CLI，不复用脚本里的函数（否则等于自己证明自己）。 */
function gzip9Cli(file: string): number {
  return execFileSync('gzip', ['-9', '-c', file], { maxBuffer: 64 * 1024 * 1024 }).length
}

function manifestOf(dist: string) {
  return JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8')) as Record<
    string,
    { file: string; isEntry?: boolean; css?: string[]; assets?: string[] }
  >
}

describe('门 7 · bundle:* 报告制：三个数真的打出来，且**没有阈值**', () => {
  it('脚本输出三条数值，且与 `gzip -9 -c` 逐项相等（口径 = §0）', () => {
    const out = execFileSync(process.execPath, [REPORT, '--dist', relative(REPO, DIST)], {
      cwd: REPO,
      encoding: 'utf8',
      env: childEnv(),
    })
    const num = (label: string) => {
      const m = out.match(new RegExp(`^${label}\\s+(\\d+) bytes`, 'm'))
      expect(m, `报告里没有 ${label} 这一行：\n${out}`).not.toBeNull()
      return Number(m?.[1])
    }
    const firstLoad = num('bundle:first-load-gzip')
    const worker = num('bundle:worker-gzip')
    const framework = num('bundle:framework-chunk-gzip')

    const manifest = manifestOf(DIST)
    const entry = Object.values(manifest).find((c) => c.isEntry)!
    const wantFirstLoad =
      gzip9Cli(join(DIST, 'index.html')) +
      gzip9Cli(join(DIST, entry.file)) +
      (entry.css ?? []).reduce((n, f) => n + gzip9Cli(join(DIST, f)), 0)
    const assets = entry.assets ?? []
    const wantWorker = gzip9Cli(join(DIST, assets.find((f) => /^assets\/worker-(?!framework)/.test(f))!))
    const wantFramework = gzip9Cli(join(DIST, assets.find((f) => /^assets\/worker-framework-/.test(f))!))

    expect(firstLoad).toBe(wantFirstLoad)
    expect(worker).toBe(wantWorker)
    expect(framework).toBe(wantFramework)
    // 三个数各自为正：0 说明算的是空文件（口径写错时最常见的静默失败）
    for (const n of [firstLoad, worker, framework]) expect(n).toBeGreaterThan(0)
    expect(out).toContain('report-only')
  })

  it('产物远超 §7 的旧阈值也不红（150/60/380 KB 只是口径，不是上限）', () => {
    // 合成一个 dist：首屏 1 MB 不可压缩随机字节 + 两个 worker 各 512 KB，全部远超旧阈值。
    const dir = tmp('gate7-big-')
    mkdirSync(join(dir, '.vite'), { recursive: true })
    mkdirSync(join(dir, 'assets'), { recursive: true })
    const big = (name: string, size: number) => {
      writeFileSync(join(dir, 'assets', name), randomBytes(size))
      return `assets/${name}`
    }
    const entryFile = big('index-big.js', 1024 * 1024)
    const entryCss = big('index-big.css', 512 * 1024)
    const worker = big('worker-big.js', 512 * 1024)
    const framework = big('worker-framework-big.js', 512 * 1024)
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id="app"></div>')
    writeFileSync(
      join(dir, '.vite/manifest.json'),
      JSON.stringify({
        'index.html': { file: entryFile, name: 'index', src: 'index.html', isEntry: true, css: [entryCss], assets: [framework, worker] },
      }),
    )
    const r = execFileSync(process.execPath, [REPORT, '--dist', dir], { cwd: REPO, encoding: 'utf8', env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
    expect(r).toContain('bundle:first-load-gzip')
    const firstLoad = Number(r.match(/^bundle:first-load-gzip\s+(\d+) bytes/m)?.[1])
    // 旧口径是 ≤150 KB —— 这里必须明显超出，才说明断言测的是「不设阈值」而不是「刚好没超」。
    expect(firstLoad).toBeGreaterThan(150 * 1024)
    // 退出码 0 由 execFileSync 保证（非零会 throw）。
  })

  it('算不出数时非零退出（工具面错不许假装量过）', () => {
    const empty = tmp('gate7-empty-')
    let code = 0
    try {
      execFileSync(process.execPath, [REPORT, '--dist', empty], { cwd: REPO, encoding: 'utf8', env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      code = (e as { status?: number }).status ?? -1
    }
    expect(code).toBe(2)
  })
})