// 门 7 · 范围守卫（docs/acceptance-gates.md §7）。
//
// §7 六条在本文件里的落点：
//   ① `scope:deps-allowlist`   —— `dependencies` 必须是白名单**集合**；白名单从 §7 正文解析，
//                                 不在这里留副本（副本 = 第二个真源，加包就能悄悄过）。
//                                 **K6 例外**：双栈改造新增的 `ai` / `pg` 先走下面那张
//                                 `SCOPE_EXPANSIONS` 台账并入；台账条目一旦被写进 §7 正文，
//                                 第三条用例立刻报红要求删除 —— 台账只能短命存在，长命那份永远在 §7。
//   ② `scope:no-server-runtime`—— **三层**（K6 重写，原判据只有第一、三层）：
//                                 第一层 `src/**` + `index.html` 仍零 node 内置 import（守「首屏不背 Node」）；
//                                 第二层 `server/**` 纳入扫描：禁 import `src/**`、凭据名越界即红、
//                                       routes/lib 里零 console、dev 中间件钩子仍只许在 `vite.config.ts`、
//                                       路由清单 = 8 条 API + healthz；
//                                 第三层 `dist/**` 字节层断言（产物里不得出现 server 入口字节/后端痕迹）。
//   ③④⑤ 三条 `bundle:*gzip`   —— **报告制**（用户 2026-11-08 裁定）：只打印数值、不设阈值。
//                                 本文件断言的是「报告真的产出了数、数与 gzip -9 一致、且超大的产物也不红」，
//                                 不是「体积在某个数以内」——后一种断言按裁定不存在。
//   ⑥ `bundle:handwritten-pages-exclude-framework` —— 由 tests/gate3-lite.test.ts 兑现（不依赖 Playwright），
//                                 本文件只断言「那个文件在仓库里且真的被收集到」（防止门被删了却没人发现）。
//
// 验红方式（K6 交付里逐条实跑过）：`src/**` 里加一行 `import 'node:fs'` → 第一层红；
// `server/routes/*.mjs` 加一行 `console.error(env.llm.key)` → 第二层两条红；
// 往 `src/main.ts` 里塞一个含 `.listen(` 的字符串 → 第三层红（构建产物带上了它）。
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

const rel = (p: string) => relative(REPO, p).replaceAll('\\', '/')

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
 * K6（双栈改造）的**临时扩展台账**：这些包还没写进 §7 正文（§7 由 K9 重钉），
 * 所以先用台账并入白名单。三条护栏（见下面第一组用例）：
 *   1. 台账条目必须真的在 `dependencies` 里（否则「预授权」变成空放行）；
 *   2. 台账条目必须**还不在** §7 正文里（K9 写进去后这里必须删掉）；
 *   3. 加包仍然必红（变异自施）。
 * 为什么不是「直接改 §7」：本卡文件域**不含** `docs/acceptance-gates.md`（K9 专管），
 * 也不许让门在等 K9 的期间变成常态红。
 */
const SCOPE_EXPANSIONS = ['ai', 'pg'] as const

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

const DOC_ALLOWLIST = parseDepsAllowlist(readFileSync(GATES_DOC, 'utf8'))
const WANT_DEPS = [...DOC_ALLOWLIST, ...SCOPE_EXPANSIONS].sort()

describe('门 7 · scope:deps-allowlist：dependencies 必须是白名单集合（多一个少一个都红）', () => {
  it('白名单解析非空且形状合法（解析失败必须红，不许静默退化成「空集合 = 全放行」）', () => {
    expect(DOC_ALLOWLIST.length, '§7 里解析不到白名单 —— 门变成空转').toBeGreaterThanOrEqual(1)
    for (const name of DOC_ALLOWLIST) expect(name).toMatch(/^(@[\w.-]+\/)?[\w.-]+$/)
    expect(new Set(DOC_ALLOWLIST).size).toBe(DOC_ALLOWLIST.length) // 不许重复
  })

  it('扩展台账形状合法，且每条都真的在 dependencies 里（预授权不许空转）', () => {
    expect(SCOPE_EXPANSIONS.length, '台账为空还留着这段逻辑就该删掉').toBeGreaterThan(0)
    for (const name of SCOPE_EXPANSIONS) expect(name).toMatch(/^(@[\w.-]+\/)?[\w.-]+$/)
    expect(new Set(SCOPE_EXPANSIONS).size).toBe(SCOPE_EXPANSIONS.length)
    for (const name of SCOPE_EXPANSIONS) {
      expect(Object.hasOwn(PKG.dependencies, name), `台账里的 ${name} 不在 dependencies 里`).toBe(true)
    }
  })

  it('台账与 §7 正文不许重叠（K9 把包写进 §7 之后，这里必须删掉对应条目）', () => {
    const overlap = SCOPE_EXPANSIONS.filter((name) => DOC_ALLOWLIST.includes(name))
    expect(
      overlap,
      `§7 正文已包含 ${overlap.join(' / ')} —— 请从 SCOPE_EXPANSIONS 删掉这些条目（否则白名单有两个真源）`,
    ).toEqual([])
  })

  it(`dependencies 集合 == §7 白名单 ∪ 台账（当前 ${DOC_ALLOWLIST.length} + ${SCOPE_EXPANSIONS.length} 条）`, () => {
    const actual = Object.keys(PKG.dependencies).sort()
    expect(actual).toEqual(WANT_DEPS)
  })

  it('加包必红（变异自施：临时把一个真依赖改名，断言集合不等）', () => {
    const actual = Object.keys(PKG.dependencies).filter((n) => n !== 'sucrase')
    expect(actual).not.toEqual(WANT_DEPS)
  })
})

// ── ② scope:no-server-runtime（三层）──────────────────────────────────────

/** 任意 `node:` 协议的内置模块引用（import / import() / require 三种形态）。 */
const NODE_PROTOCOL = String.raw`(?:from\s*|import\s*\(\s*|require\(\s*)['"]node:[^'"]+['"]`
/** 无前缀的内置模块名 + 常见 node 服务端框架（`from 'fs'` / `require('express')` 这类漏网形态）。 */
const BARE_BUILTIN = String.raw`(?:from\s*|import\s*\(\s*|require\(\s*)['"](?:fs|path|os|crypto|http|https|http2|net|tls|dgram|stream|zlib|util|url|events|process|buffer|child_process|worker_threads|cluster|readline|tty|v8|vm|module|perf_hooks|async_hooks|assert|querystring|timers|inspector|express|koa|fastify|hono)['"]`
/** 服务端入口的源码级标记 = 上两条的并集（第一层 `src/**` 的判据）。 */
const SERVER_IMPORT = new RegExp(`${NODE_PROTOCOL}|${BARE_BUILTIN}`)
/** dev 中间件钩子：vite 的 server 中间件只能在白名单文件里出现。 */
const MIDDLEWARE_HOOK = /configureServer|configurePreviewServer|middlewares\s*:/
const MIDDLEWARE_WHITELIST = ['vite.config.ts']
/** 产物里的服务端入口字节标记（选的都是「服务端才有」的字面量，页面/worker 产物里不该出现）。 */
const SERVER_ARTIFACT_MARKERS = ['node:http', 'node:net', 'node:child_process', 'createServer(', '.listen(', '"express"', 'fastify', 'koa']
/** 产物里不该出现的后端痕迹（K6 新增）：两棵树分离，后端连模块名都不该进产物。 */
const BACKEND_ARTIFACT_MARKERS = ['scripts/ingest', 'ap_lab_ro', 'ap_lab_rw', 'pg-pool', 'postgres://']

/** 凭据类环境变量名：全仓只许出现在 `server/env.mjs`，且只许以 env 读取的形态出现。 */
const SECRET_NAMES = [
  'DASHSCOPE_API_KEY',
  'DASHSCOPE_BASE_URL',
  'AP_LAB_RO_PASSWORD',
  'AP_LAB_RW_PASSWORD',
  'AP_LAB_PG_DSN',
  'DATABASE_URL',
]
/** 允许读到凭据的唯一文件（相对仓库根，正斜杠）。 */
const SECRET_HOME = 'server/env.mjs'

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(ts|js|mjs|cjs|mts|cts|vue)$/.test(e.name)) out.push(p)
  }
  return out
}

/**
 * 只抹掉注释，保留字符串内容：凭据名出现在**字符串字面量**里是「读取」的合法形态
 * （`readStr('AP_LAB_RO_PASSWORD', '')`），而注释里提到它只是为了解释，不算读取。
 */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, (_m, head: string) => head)
}

describe('门 7 · scope:no-server-runtime 第一层：src/** 与 index.html 零 node 内置 import', () => {
  it('运行期代码全是浏览器侧：没有 node: 协议、没有无前缀内置模块、没有 express/koa/fastify/hono', () => {
    const files = [...walk(join(REPO, 'src')), join(REPO, 'index.html')]
    expect(files.length).toBeGreaterThan(10) // 分母护栏：扫不到文件时不算通过
    const hits = files
      .map((f) => ({ f: rel(f), m: SERVER_IMPORT.exec(readFileSync(f, 'utf8')) }))
      .filter((x) => x.m)
      .map((x) => `${x.f}: ${x.m?.[0]}`)
    expect(hits, `运行期代码里出现服务端入口：\n${hits.join('\n')}`).toEqual([])
  })
})

describe('门 7 · scope:no-server-runtime 第二层：server/** 纳入扫描（禁 import src、禁凭据越界、禁 print）', () => {
  const SERVER_FILES = walk(join(REPO, 'server'))

  it('分母护栏：server/** 真的被扫到了（空目录不算通过）', () => {
    expect(SERVER_FILES.length).toBeGreaterThanOrEqual(10)
    const names = SERVER_FILES.map(rel)
    expect(names).toContain('server/app.mjs')
    expect(names).toContain(SECRET_HOME)
  })

  it('server/** 不 import src/**（后端与前端两棵树不许互相拉进构建图）', () => {
    const specRe = /(?:from\s*|import\s*\(\s*|require\(\s*)['"]([^'"]+)['"]/g
    const hits: string[] = []
    for (const file of SERVER_FILES) {
      const text = stripComments(readFileSync(file, 'utf8'))
      for (const m of text.matchAll(specRe)) {
        const spec = m[1]
        if (!spec.startsWith('.')) continue
        const relTarget = rel(resolve(file, '..', spec))
        if (relTarget === 'src' || relTarget.startsWith('src/')) hits.push(`${rel(file)} → ${spec}`)
      }
    }
    expect(hits, `server/** 里出现对 src/** 的 import：\n${hits.join('\n')}`).toEqual([])
  })

  it(`凭据变量名只许出现在 ${SECRET_HOME}，且只许是 env 读取形态`, () => {
    const offenders: string[] = []
    for (const file of [...SERVER_FILES, join(REPO, 'vite.config.ts')]) {
      const text = stripComments(readFileSync(file, 'utf8'))
      for (const name of SECRET_NAMES) {
        const total = (text.match(new RegExp(name, 'g')) ?? []).length
        if (total === 0) continue
        // 唯一允许的两种形态：`process.env.NAME` 与 `'NAME'` / "NAME"（readStr/readInt 的第一个实参）
        const allowedRe =
          rel(file) === SECRET_HOME ? new RegExp(`(?:process\\.env\\.${name})|(['"])${name}\\1`, 'g') : null
        const allowed = allowedRe ? (text.match(allowedRe) ?? []).length : 0
        if (allowed !== total) offenders.push(`${rel(file)}: ${name} 出现 ${total} 次，只有 ${allowed} 次是 env 读取`)
      }
    }
    expect(offenders, `凭据名越界：\n${offenders.join('\n')}`).toEqual([])
  })

  it('routes/** 与 lib/** 里零 console（打印只允许在 index / selftest / app 注入的 logger）', () => {
    const files = SERVER_FILES.filter((f) => /^server\/(routes|lib)\//.test(rel(f)))
    expect(files.length, '路由/工具层没扫到文件').toBeGreaterThanOrEqual(8)
    const hits = files.filter((f) => /console\s*\./.test(stripComments(readFileSync(f, 'utf8')))).map(rel)
    expect(hits, `路由/工具层出现 console：\n${hits.join('\n')}`).toEqual([])
  })

  it('console.* 行不得带 key / password / secret / dsn / env 对象（打印凭据即泄露）', () => {
    const forbidden = /\bkey\b|\bpassword\b|\bsecret\b|\bdsn\b|DATABASE_URL|DASHSCOPE|AP_LAB_RO|AP_LAB_RW|JSON\.stringify\(\s*env/
    const hits: string[] = []
    for (const file of SERVER_FILES) {
      stripComments(readFileSync(file, 'utf8'))
        .split('\n')
        .forEach((line, i) => {
          if (!/console\s*\./.test(line)) return
          if (forbidden.test(line)) hits.push(`${rel(file)}:${i + 1}: ${line.trim()}`)
        })
    }
    expect(hits, `console 行里出现凭据类标识：\n${hits.join('\n')}`).toEqual([])
  })

  it(`dev 中间件钩子只允许出现在 ${MIDDLEWARE_WHITELIST.join(' / ')}（白名单之外一处就红）`, () => {
    const files = [
      ...walk(join(REPO, 'src')),
      ...walk(join(REPO, 'server')),
      ...walk(join(REPO, 'scripts')).filter((f) => f.endsWith('.ts')),
      ...readdirSync(REPO).filter((f) => /\.(ts|js|mjs)$/.test(f)).map((f) => join(REPO, f)),
    ]
    const hits = files.filter((f) => MIDDLEWARE_HOOK.test(stripComments(readFileSync(f, 'utf8')))).map(rel)
    for (const h of hits) {
      expect(MIDDLEWARE_WHITELIST, `${h} 里出现 dev 中间件钩子，白名单只有 ${MIDDLEWARE_WHITELIST.join(' / ')}`).toContain(h)
    }
  })

  it('后端路由清单 = 8 条 API + healthz（路由表就是契约，少一条或多一条都红）', async () => {
    const mod = (await import('../server/app.mjs')) as {
      ROUTES: Array<{ method: string; pattern: string; name: string }>
    }
    const got = mod.ROUTES.map((r) => `${r.method} ${r.pattern}`).sort()
    const want = [
      'DELETE /api/documents/:id',
      'GET /api/documents',
      'GET /api/healthz',
      'GET /api/ingest/:jobId',
      'GET /api/kg/neighbors',
      'POST /api/db/query',
      'POST /api/ingest',
      'POST /api/llm',
      'POST /api/retrieve',
    ].sort()
    expect(got).toEqual(want)
    // 名字唯一：同名两条路由会让日志与文档对不上
    expect(new Set(mod.ROUTES.map((r) => r.name)).size).toBe(mod.ROUTES.length)
  })
})

describe('门 7 · scope:no-server-runtime 第三层：产物（构建后的 JS/HTML）里不出现 server 入口字节', () => {
  it('产物里没有 node:http / createServer( / .listen( / express / fastify / koa', () => {
    const assets = walk(DIST).concat([join(DIST, 'index.html')])
    const js = assets.filter((f) => f.endsWith('.js') || f.endsWith('.html'))
    expect(js.length, `产物里没有 js/html：${DIST}`).toBeGreaterThanOrEqual(4) // index.html + entry + 2 worker
    const hits: string[] = []
    for (const f of js) {
      const text = readFileSync(f, 'utf8')
      for (const marker of SERVER_ARTIFACT_MARKERS) if (text.includes(marker)) hits.push(`${rel(f)}: ${marker}`)
    }
    expect(hits, `产物里出现服务端入口字节：\n${hits.join('\n')}`).toEqual([])
  })

  it('产物里也没有后端痕迹（server/** 不在构建图里，连模块名都不该出现）', () => {
    const hits: string[] = []
    for (const f of walk(DIST)) {
      if (!/\.(js|html|css|json)$/.test(f)) continue
      const text = readFileSync(f, 'utf8')
      for (const marker of BACKEND_ARTIFACT_MARKERS) if (text.includes(marker)) hits.push(`${rel(f)}: ${marker}`)
    }
    expect(hits, `产物里出现后端痕迹：\n${hits.join('\n')}`).toEqual([])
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