// C4 产物安全（fail-closed）+ 后端凭据边界。
//
// 两件事在本文件里分开验：
//   A. **产物**：构建产物里不得有 key、上游地址、代理实现、任何一条 `/api/*` 路由字面量；
//      vite 的 `/api/*` 转发只能挂在 dev/preview 两个钩子上，绝不能被搬进 build / define。
//   B. **运行时**：`server/app.mjs` 的处理器在拿不到依赖 / 参数不合法 / 池子抛错时，
//      响应体只能是 `{error:'<稳定码>'}` —— 里面不许出现凭据哨兵、err.message 或 SQL。
//      这一层用真 http server（临时端口）+ 真 fetch 验，不构造响应对象。
//
// 产物怎么取：本文件**自己构建一份**（`.llm-artifact-dist/`，与 tests/gate3-lite.test.ts 用
// `.gate3-prod-dist/` 同一先例）—— dist/ 在本仓由 `pnpm build` / 门 3 的用例写，测试并行时
// 同目录再构建会互相清目录。另：dist/ 若存在，也一并扫（存在就必须干净，不能「没扫到」就过）。
// 构建不成功 = 失败；搜不到任何产物 = 失败。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join, relative, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO = resolve(import.meta.dirname, '..')
const DIST = join(REPO, 'dist')
const ARTIFACT_DIST = join(REPO, '.llm-artifact-dist')
const VITE_BIN = join(REPO, 'node_modules/vite/bin/vite.js')

// 路由字面量在断言里也**拆开写**：本文件自己就不该成为「产物里搜不到」的例外。
// K6：从 1 条扩成 5 组（后端 9 个端点全部覆盖到前缀层级：llm / db / retrieve / kg / ingest）。
const api = (...parts: string[]) => ['', 'api', ...parts].join('/')
const ROUTE_PREFIXES = [api('llm'), api('db'), api('retrieve'), api('kg'), api('ingest')]

// 子进程环境必须清干净（同 tests/gate3-lite.test.ts）：NODE_ENV=test 会让 vite 走非生产分支，
// 验的就不是生产产物。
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

/** 产物里不许出现的东西；命中就给出「文件 → 原因」。 */
const FORBIDDEN: Array<[string, RegExp]> = [
  ['DASHSCOPE（凭据变量名）', /DASHSCOPE/],
  ['sk- 前缀（key 形态）', /sk-[A-Za-z0-9_-]{8,}/],
  // 每条 /api/* 前缀单独列：命中就指名是哪一组被带进了产物
  ...ROUTE_PREFIXES.map((route): [string, RegExp] => [`路由字面量 ${route}`, new RegExp(route.replace(/[/]/g, '\\/'))]),
  // 后端实现的指纹：上游拼接路径 + 只有后端会写的响应头 + 连接串/角色名。
  // 注意不能用 "Bearer " —— 第三方库（langgraph 的 OpenAI 客户端）自带这个字符串，
  // 那属于既有依赖，与「后端实现有没有被打进产物」无关。
  ['上游拼接路径', /chat\/completions/],
  ['后端专属响应头', /x-llm-attempts/],
  ['连接串', /postgres:\/\//],
  ['数据库角色名', /ap_lab_(ro|rw)/],
]

function scanTree(root: string): { files: string[]; hits: string[] } {
  const files = walkFiles(root)
  const hits: string[] = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const [name, re] of FORBIDDEN) {
      if (re.test(text)) hits.push(`${relative(root, file)} → ${name}`)
    }
  }
  return { files, hits }
}

beforeAll(() => {
  rmSync(ARTIFACT_DIST, { recursive: true, force: true })
  execFileSync(process.execPath, [VITE_BIN, 'build', '--outDir', '.llm-artifact-dist', '--emptyOutDir'], {
    cwd: REPO,
    encoding: 'utf8',
    env: childEnv(),
    timeout: 300_000,
  })
}, 300_000)

afterAll(() => {
  rmSync(ARTIFACT_DIST, { recursive: true, force: true })
})

describe('A · 产物安全：构建产物零命中密钥、路由字面量与后端实现', () => {
  it('本次构建真的产出了 js + html（搜不到产物 = 失败，不空转）', () => {
    expect(existsSync(join(ARTIFACT_DIST, '.vite/manifest.json')), '本次构建没产出 manifest').toBe(true)
    const { files } = scanTree(ARTIFACT_DIST)
    expect(files.filter((f) => f.endsWith('.js')).length).toBeGreaterThan(0)
    expect(files.some((f) => f.endsWith('.html'))).toBe(true)
  })

  it('本次构建的全部产物文本里零命中（凭据 / 5 组路由前缀 / 上游路径 / 后端响应头 / 连接串）', () => {
    const { files, hits } = scanTree(ARTIFACT_DIST)
    expect(files.length).toBeGreaterThan(0)
    expect(hits, `产物里命中：\n${hits.join('\n')}`).toEqual([])
  })

  it('dist/ 若存在（pnpm build / 门 3 的产物）同样零命中', () => {
    if (!existsSync(join(DIST, '.vite/manifest.json'))) return // 本文件不依赖它：上面两条已验过同配置的构建
    const { files, hits } = scanTree(DIST)
    expect(files.length).toBeGreaterThan(0)
    expect(hits, `dist 里命中：\n${hits.join('\n')}`).toEqual([])
  })

  it('扫描串是真的 5 组（变异自施：断言这 5 组各自都能在「拼出来的样本」里命中）', () => {
    expect(ROUTE_PREFIXES).toHaveLength(5)
    for (const route of ROUTE_PREFIXES) {
      const sample = `const url = '${route}'`
      const hit = FORBIDDEN.some(([name, re]) => name.startsWith('路由字面量') && re.test(sample))
      expect(hit, `${route} 的扫描串没命中自己的样本 —— 门在空转`).toBe(true)
    }
  })
})

describe('B · vite 的 /api/* 转发只挂在 dev/preview', () => {
  it('解析出的 vite 配置：无 define、build 只有 manifest、没有 server/preview 配置键', async () => {
    const mod = await import('../vite.config')
    const make = mod.default as unknown as (env: { mode: string; command: string }) => Record<string, unknown>
    const config = make({ mode: 'development', command: 'serve' })

    expect(config.define, 'define 会把变量内联进产物 —— 后端地址/凭据绝不能走这条路').toBeUndefined()
    expect(Object.keys(config.build as Record<string, unknown>)).toEqual(['manifest'])
    // vite 的配置项里没有 middlewares 这种键：转发只能靠插件的 configureServer/configurePreviewServer。
    expect(config.server).toBeUndefined()
    expect(config.preview).toBeUndefined()
    expect(JSON.stringify(Object.keys(config))).not.toMatch(/DASHSCOPE/)
  })

  it('转发插件的挂载点恰好是 configureServer + configurePreviewServer，且没有构建期钩子', async () => {
    const mod = await import('../vite.config')
    const make = mod.default as unknown as (env: { mode: string; command: string }) => Record<string, unknown>
    const config = make({ mode: 'development', command: 'serve' })
    const plugins = config.plugins as Array<Record<string, unknown>>
    const proxy = plugins.find((p) => p.name === 'api-dev-proxy')
    expect(proxy, '找不到 api-dev-proxy 插件').toBeTruthy()

    expect(typeof proxy?.configureServer).toBe('function')
    expect(typeof proxy?.configurePreviewServer).toBe('function')
    // 构建期钩子一个都不许有：有它们转发就可能把实现或地址带进产物
    for (const hook of [
      'configureBuild',
      'buildStart',
      'transform',
      'transformIndexHtml',
      'load',
      'generateBundle',
      'renderChunk',
      'config',
      'configResolved',
    ]) {
      expect(proxy?.[hook], `转发插件不该有 ${hook} 钩子`).toBeUndefined()
    }
  })

  it('demo.config.json 的服务插件同样没有构建期钩子，且配置文件本身不在产物里', async () => {
    const mod = await import('../vite.config')
    const make = mod.default as unknown as (env: { mode: string; command: string }) => Record<string, unknown>
    const config = make({ mode: 'development', command: 'serve' })
    const plugins = config.plugins as Array<Record<string, unknown>>
    const demo = plugins.find((p) => p.name === 'demo-config-json')
    expect(demo, '找不到 demo-config-json 插件').toBeTruthy()
    expect(typeof demo?.configureServer).toBe('function')
    expect(typeof demo?.configurePreviewServer).toBe('function')
    for (const hook of ['buildStart', 'transform', 'transformIndexHtml', 'load', 'generateBundle', 'renderChunk']) {
      expect(demo?.[hook], `配置文件服务插件不该有 ${hook} 钩子`).toBeUndefined()
    }
    // 配置是运行时文件，不进 dist（纯静态产物只带代码与静态资源）
    const { files } = scanTree(ARTIFACT_DIST)
    expect(files.filter((f) => f.endsWith('demo.config.json'))).toEqual([])
  })

  it('源码层面：vite.config.ts 不碰凭据、不含完整路由字面量；客户端 src/** 也不碰凭据与路由字面量', () => {
    const configSource = readFileSync(join(REPO, 'vite.config.ts'), 'utf8')
    expect(/^\s*define\s*:/m.test(configSource), 'vite.config.ts 里出现了 define 配置键').toBe(false)
    // K6 起凭据只归 server/env.mjs —— 转发层连变量名都不该出现
    expect(configSource.match(/DASHSCOPE/g) ?? [], 'vite.config.ts 里出现了凭据变量名（应只在 server/env.mjs）').toEqual([])
    // 转发层只认后端地址（AP_LAB_SERVER_URL），且只能是 env 读取形态
    for (const name of new Set(configSource.match(/AP_LAB_[A-Z_]+/g) ?? [])) {
      const reads = configSource.match(new RegExp(`(process\\.env|fileEnv)\\.${name}`, 'g')) ?? []
      const total = configSource.match(new RegExp(name, 'g')) ?? []
      expect(reads.length, `${name} 出现了 ${total.length} 次，只有 ${reads.length} 次是 env 读取`).toBe(total.length)
    }

    // 客户端源码里不该有任何凭据变量名，也不该有后端路由的完整字面量（路由运行时拼装）
    const srcFiles = walkFiles(join(REPO, 'src')).filter((f) => /\.(ts|vue|json)$/.test(f))
    expect(srcFiles.length).toBeGreaterThan(0)
    const offenders = srcFiles.filter((f) => {
      const text = readFileSync(f, 'utf8')
      return /DASHSCOPE/.test(text) || ROUTE_PREFIXES.some((route) => text.includes(route))
    })
    expect(offenders.map((f) => relative(REPO, f)), '客户端源码里出现了凭据变量或后端路由字面量').toEqual([])
  })

  it('.env.example 只写变量名与占位符，不写真实值', () => {
    const text = readFileSync(join(REPO, '.env.example'), 'utf8')
    const keyLine = text.split('\n').find((l) => l.startsWith('DASHSCOPE_API_KEY='))
    expect(keyLine, '.env.example 缺 DASHSCOPE_API_KEY 行').toBeTruthy()
    expect((keyLine as string).slice('DASHSCOPE_API_KEY='.length).trim(), '.env.example 里写了值').toBe('')
    expect(text).not.toMatch(/sk-[A-Za-z0-9]/)
  })
})

// ── C · 后端凭据边界（真 http server + 真 fetch）──────────────────────────

/** 哨兵：任何响应体里出现它，就说明凭据/err.message 漏到了客户端。 */
const SENTINEL = 'SENTINEL-SECRET-9f3a-K6'

type AppLike = {
  handle: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>
  routes: Array<{ method: string; pattern: string; name: string }>
  close: () => Promise<void>
}

/** 起一个只挂 app.handle 的真 http server（临时端口）。 */
async function serve(app: AppLike): Promise<{ base: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** 假依赖：凭据全是哨兵，池子一查就抛（且抛出的 message 里带哨兵，验「不把 message 回显出去」）。 */
function fakeDeps(overrides: Record<string, unknown> = {}) {
  const boom = () => Promise.reject(new Error(`pool-failed ${SENTINEL}`))
  return {
    env: {
      version: 'test',
      llm: { key: SENTINEL, base: 'http://127.0.0.1:1/v1' },
      embed: { url: 'http://127.0.0.1:1/v1/embeddings' },
      ro: { password: SENTINEL },
      rw: { password: SENTINEL },
      deletableDatasets: [],
      maxUploadFiles: 3,
      maxUploadBytes: 10 * 1024 * 1024,
    },
    pools: { ro: { query: boom }, rw: { query: boom } },
    embed: { query: async () => [0] },
    health: { pg: async () => 'ok', embed: async () => 'down' },
    datasets: { get: async () => new Set(['samples']), clear: () => {} },
    ingest: { run: async () => ({ status: 'failed', error: 'stub' }) },
    now: () => new Date('2026-11-16T00:00:00Z'),
    log: () => {},
    ...overrides,
  }
}

describe('C · 后端凭据边界：响应体只有稳定错误码，绝不回显凭据或 err.message', () => {
  it('/api/healthz：字段闭集 = ok/pg/embed/llm/version，TEI 挂掉时 embed=down 且仍 200', async () => {
    const { createApp } = (await import('../server/app.mjs')) as { createApp: (deps?: unknown) => AppLike }
    const app = createApp(fakeDeps())
    const { base, close } = await serve(app)
    try {
      const res = await fetch(`${base}${api('healthz')}`)
      const raw = await res.text()
      expect(res.status).toBe(200)
      expect(raw).not.toContain(SENTINEL)
      const body = JSON.parse(raw) as Record<string, unknown>
      expect(Object.keys(body).sort()).toEqual(['embed', 'llm', 'ok', 'pg', 'version'])
      expect(body).toMatchObject({ ok: true, pg: 'ok', embed: 'down', llm: 'configured', version: 'test' })
    } finally {
      await close()
      await app.close()
    }
  })

  it('/api/db/query 带 sql 键 → 403 sql-not-accepted，响应体只有 error', async () => {
    const { createApp } = (await import('../server/app.mjs')) as { createApp: (deps?: unknown) => AppLike }
    const app = createApp(fakeDeps())
    const { base, close } = await serve(app)
    try {
      const res = await fetch(`${base}${api('db', 'query')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ queryId: 'dataset-stats', sql: 'select 1' }),
      })
      const raw = await res.text()
      expect(res.status).toBe(403)
      expect(raw).not.toContain(SENTINEL)
      expect(JSON.parse(raw)).toEqual({ error: 'sql-not-accepted' })
    } finally {
      await close()
      await app.close()
    }
  })

  it('池子抛错（message 里带哨兵）→ 500 internal，只回稳定码', async () => {
    const { createApp } = (await import('../server/app.mjs')) as { createApp: (deps?: unknown) => AppLike }
    const app = createApp(fakeDeps())
    const { base, close } = await serve(app)
    try {
      const res = await fetch(`${base}${api('db', 'query')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ queryId: 'dataset-stats' }),
      })
      const raw = await res.text()
      expect(res.status).toBe(500)
      expect(raw, '池子错误详情漏进了响应体').not.toContain(SENTINEL)
      expect(raw).not.toContain('pool-failed')
      expect(JSON.parse(raw)).toEqual({ error: 'internal' })
    } finally {
      await close()
      await app.close()
    }
  })

  it('/api/llm：有 key 但请求体不合形 → 400 bad-request（不发上游、不回声）', async () => {
    const { createApp } = (await import('../server/app.mjs')) as { createApp: (deps?: unknown) => AppLike }
    const app = createApp(fakeDeps())
    const { base, close } = await serve(app)
    try {
      const res = await fetch(`${base}${api('llm')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: '', messages: [] }),
      })
      const raw = await res.text()
      expect(res.status).toBe(400)
      expect(raw).not.toContain(SENTINEL)
      expect(JSON.parse(raw)).toEqual({ error: 'bad-request' })
    } finally {
      await close()
      await app.close()
    }
  })

  it('未知路径 → 404 not-found；方法不符 → 405 method-not-allowed（都不带内部信息）', async () => {
    const { createApp } = (await import('../server/app.mjs')) as { createApp: (deps?: unknown) => AppLike }
    const app = createApp(fakeDeps())
    const { base, close } = await serve(app)
    try {
      const missing = await fetch(`${base}${api('nope')}`)
      expect(missing.status).toBe(404)
      expect(await missing.json()).toEqual({ error: 'not-found' })

      const wrongMethod = await fetch(`${base}${api('healthz')}`, { method: 'DELETE' })
      expect(wrongMethod.status).toBe(405)
      const wrongBody = await wrongMethod.json()
      expect(wrongBody).toEqual({ error: 'method-not-allowed' })
      expect(JSON.stringify(wrongBody)).not.toContain(SENTINEL)
    } finally {
      await close()
      await app.close()
    }
  })
})