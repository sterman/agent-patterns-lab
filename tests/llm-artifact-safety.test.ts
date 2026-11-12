// C4 产物安全（fail-closed）：构建产物里不得有 key、上游地址、代理实现或代理路由字面量；
// vite 的代理只能挂在 dev/preview 两个钩子上，绝不能被搬进 build / define。
//
// 产物怎么取：本文件**自己构建一份**（`.llm-artifact-dist/`，与 tests/gate3-lite.test.ts 用
// `.gate3-prod-dist/` 同一先例）—— dist/ 在本仓由 `pnpm build` / 门 3 的用例写，测试并行时
// 同目录再构建会互相清目录。另：dist/ 若存在，也一并扫（存在就必须干净，不能「没扫到」就过）。
// 构建不成功 = 失败；搜不到任何产物 = 失败。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO = resolve(import.meta.dirname, '..')
const DIST = join(REPO, 'dist')
const ARTIFACT_DIST = join(REPO, '.llm-artifact-dist')
const VITE_BIN = join(REPO, 'node_modules/vite/bin/vite.js')
// 路由字面量在断言里也拆开写：本文件自己就不该成为「产物里搜不到」的例外。
const ROUTE = '/api' + '/llm'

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
  ['代理路由字面量', new RegExp(ROUTE.replace(/[/]/g, '\\/'))],
  // 代理实现的指纹：上游拼接路径 + 只有代理会写的响应头/原因码。
  // 注意不能用 "Bearer " —— 第三方库（langgraph 的 OpenAI 客户端）自带这个字符串，
  // 那属于既有依赖，与「代理实现有没有被打进产物」无关。
  ['上游拼接路径', /chat\/completions/],
  // 只属于代理的响应头（客户端不认识它；客户端侧的 'no-base-url' 之类原因码是合法出现，别混进来）
  ['代理专属响应头', /x-llm-attempts/],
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

describe('C4 产物安全 · 构建产物零命中密钥与代理', () => {
  it('本次构建真的产出了 js + html（搜不到产物 = 失败，不空转）', () => {
    expect(existsSync(join(ARTIFACT_DIST, '.vite/manifest.json')), '本次构建没产出 manifest').toBe(true)
    const { files } = scanTree(ARTIFACT_DIST)
    expect(files.filter((f) => f.endsWith('.js')).length).toBeGreaterThan(0)
    expect(files.some((f) => f.endsWith('.html'))).toBe(true)
  })

  it('本卡构建的全部产物文本里零命中 DASHSCOPE / sk- / 代理路由 / 代理实现', () => {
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
})

describe('C4 产物安全 · vite 代理只挂在 dev/preview', () => {
  it('解析出的 vite 配置：无 define、build 只有 manifest、没有 server/preview 配置键', async () => {
    const mod = await import('../vite.config')
    const make = mod.default as unknown as (env: { mode: string; command: string }) => Record<string, unknown>
    const config = make({ mode: 'development', command: 'serve' })

    expect(config.define, 'define 会把变量内联进产物 —— 代理/凭据绝不能走这条路').toBeUndefined()
    expect(Object.keys(config.build as Record<string, unknown>)).toEqual(['manifest'])
    // vite 的配置项里没有 middlewares 这种键：代理只能靠插件的 configureServer/configurePreviewServer。
    expect(config.server).toBeUndefined()
    expect(config.preview).toBeUndefined()
    // 解析后的配置里不得出现凭据变量名（它只活在 Node 侧闭包里）
    expect(JSON.stringify(Object.keys(config))).not.toMatch(/DASHSCOPE/)
  })

  it('代理插件的挂载点恰好是 configureServer + configurePreviewServer，且没有构建期钩子', async () => {
    const mod = await import('../vite.config')
    const make = mod.default as unknown as (env: { mode: string; command: string }) => Record<string, unknown>
    const config = make({ mode: 'development', command: 'serve' })
    const plugins = config.plugins as Array<Record<string, unknown>>
    const proxy = plugins.find((p) => p.name === 'llm-dev-proxy')
    expect(proxy, '找不到 llm-dev-proxy 插件').toBeTruthy()

    expect(typeof proxy?.configureServer).toBe('function')
    expect(typeof proxy?.configurePreviewServer).toBe('function')
    // 构建期钩子一个都不许有：有它们代理就可能把实现或地址带进产物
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
      expect(proxy?.[hook], `代理插件不该有 ${hook} 钩子`).toBeUndefined()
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

  it('源码层面：凭据只以 env 读取的形式出现、没有 define；客户端 src/** 完全不碰凭据与路由字面量', () => {
    const configSource = readFileSync(join(REPO, 'vite.config.ts'), 'utf8')
    expect(/^\s*define\s*:/m.test(configSource), 'vite.config.ts 里出现了 define 配置键').toBe(false)

    const envRefs = configSource.match(/DASHSCOPE_[A-Z_]+/g) ?? []
    expect(envRefs.length).toBeGreaterThan(0)
    // 每一处 DASHSCOPE_* 都必须是 process.env.X 或 fileEnv.X 的读取，不能是赋值/字面量
    for (const name of new Set(envRefs)) {
      const reads = configSource.match(new RegExp(`(process\\.env|fileEnv)\\.${name}`, 'g')) ?? []
      const total = configSource.match(new RegExp(name, 'g')) ?? []
      expect(reads.length, `${name} 出现了 ${total.length} 次，只有 ${reads.length} 次是 env 读取`).toBe(total.length)
    }

    // 客户端源码里不该有任何凭据变量名，也不该有代理路由的完整字面量（路由运行时拼装）
    const srcFiles = walkFiles(join(REPO, 'src')).filter((f) => /\.(ts|vue|json)$/.test(f))
    expect(srcFiles.length).toBeGreaterThan(0)
    const offenders = srcFiles.filter((f) => {
      const text = readFileSync(f, 'utf8')
      return /DASHSCOPE/.test(text) || text.includes(ROUTE)
    })
    expect(offenders.map((f) => relative(REPO, f)), '客户端源码里出现了凭据变量或代理路由字面量').toEqual([])
  })

  it('.env.example 只写变量名与占位符，不写真实值', () => {
    const text = readFileSync(join(REPO, '.env.example'), 'utf8')
    const keyLine = text.split('\n').find((l) => l.startsWith('DASHSCOPE_API_KEY='))
    expect(keyLine, '.env.example 缺 DASHSCOPE_API_KEY 行').toBeTruthy()
    expect((keyLine as string).slice('DASHSCOPE_API_KEY='.length).trim(), '.env.example 里写了值').toBe('')
    expect(text).not.toMatch(/sk-[A-Za-z0-9]/)
  })
})