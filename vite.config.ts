import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { loadEnv } from 'vite'
import type { Connect, Plugin } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 构建配置：只管插件 + 构建产物元数据。测试的 include/exclude、快照策略与 globalSetup 都在
// vitest.config.ts（门 2 要求测试配置单独可审，见 docs/acceptance-gates.md §2）。

// ── /api/* 薄转发（dev / preview 专用）──────────────────────────────────────────
//
// 后端实现在 server/**（Node 原生 http，见 server/README.md）。这里**只做转发**：
// 不再持有任何凭据、不再拼上游地址、不再理解 LLM 的报文形状 —— 那部分整体搬进了
// server/routes/llm.mjs，凭据只在那里读。
//
// 三条不可越界的线（C4 硬约束）：
//   1. 凭据不出现在本文件：这台机器上唯一读密钥的地方是 server/env.mjs。vite.config.ts 只认
//      一个后端地址，转发失败就是 502 backend-down（前端回落 mock）。
//   2. 转发中间件只挂在 dev server 与 preview server 的 middlewares 上；`vite build`
//      根本不执行它，产物里既没有代理实现，也没有上游地址。
//   3. 请求体**逐字节**透传（Buffer，不 JSON.parse）：multipart 上传一旦被解析重编码就废了。
//      日志一行都不打（不打路径、不打 body、不打 header）。
//
// vite 的配置项里没有 `server.middlewares` / `preview.middlewares` 这种键：真正的挂载点是
// 插件钩子 `configureServer(server) → server.middlewares.use(...)` 与
// `configurePreviewServer(server) → server.middlewares.use(...)`。静态断言见
// tests/llm-artifact-safety.test.ts（代理只能出现在这两个钩子里）。
//
// 路由前缀按片段拼（不直接写字面量），与 src/llm/provider.ts 的 ROUTE_PARTS 同一写法。

const API_PARTS = ['api'] as const
const API_PREFIX = '/' + API_PARTS.join('/')
const DEFAULT_BACKEND = 'http://127.0.0.1:8787'
// 上传口允许 3 个 10MB 文件，再留一点 multipart 头部余量。
const MAX_FORWARD_BYTES = 40 * 1024 * 1024
// 入库要跑解析子进程 + 向量化，给足余量；超时按「后端不可达」处理。
const FORWARD_TIMEOUT_MS = 180_000

function isApiPath(path: string): boolean {
  return path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)
}

/** 读完请求体（Buffer，**不解码**）。超限直接销毁连接：转发层不做业务校验。 */
function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_FORWARD_BYTES) {
        reject(new Error('body-too-large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  if (res.writableEnded) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function createApiProxy(getBackend: () => string) {
  return async (req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction): Promise<void> => {
    const path = (req.url ?? '').split('?')[0]
    if (!isApiPath(path)) {
      next()
      return
    }

    const method = (req.method ?? 'GET').toUpperCase()
    try {
      const headers: Record<string, string> = {}
      const contentType = req.headers['content-type']
      if (typeof contentType === 'string') headers['content-type'] = contentType
      const accept = req.headers['accept']
      if (typeof accept === 'string') headers['accept'] = accept

      // GET / HEAD 不带体；其余一律原样搬运（multipart 的 boundary 在 content-type 里，必须保留）。
      // Buffer 在 TS 里不算合法 BodyInit（Buffer<ArrayBufferLike>），换成同字节的 Uint8Array 传。
      const buffer = method === 'GET' || method === 'HEAD' ? undefined : await readRequestBody(req)
      const body = buffer === undefined ? undefined : new Uint8Array(buffer)

      const upstream = await fetch(`${getBackend()}${req.url ?? path}`, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      })

      // 状态码与响应体逐字节回传；只额外透传客户端需要的少数头。
      const payload = Buffer.from(await upstream.arrayBuffer())
      res.statusCode = upstream.status
      const upstreamType = upstream.headers.get('content-type')
      if (upstreamType) res.setHeader('content-type', upstreamType)
      const attempts = upstream.headers.get('x-llm-attempts')
      if (attempts) res.setHeader('x-llm-attempts', attempts)
      const cacheControl = upstream.headers.get('cache-control')
      res.setHeader('cache-control', cacheControl ?? 'no-store')
      res.end(payload)
    } catch {
      // 后端没起来 / 超时：给前端一个稳定原因码，前端回落 mock，页面不崩。
      sendJson(res, 502, { error: 'backend-down' })
    }
  }
}

function apiProxyPlugin(getBackend: () => string): Plugin {
  const handler = createApiProxy(getBackend)
  return {
    name: 'api-dev-proxy',
    // dev：只挂在 server.middlewares 上
    configureServer(server) {
      server.middlewares.use(handler)
    },
    // preview：同一份 handler，只挂在 preview server 的 middlewares 上
    configurePreviewServer(server) {
      server.middlewares.use(handler)
    },
  }
}

// demo.config.json 的 dev/preview 服务。
//
// 为什么需要它：`dist/` 是纯静态产物，**不含**这个配置文件；而 `vite preview` 的 SPA 回落会把
// /demo.config.json 顶成 index.html（实测 200 text/html）—— 没有这条中间件，preview 模式永远
// 只能跑 mock，配置形同虚设。这里在 Node 侧直接读项目根的文件返回，dist 仍然干净。
function demoConfigPlugin(): Plugin {
  let root = process.cwd()
  const serve = (req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction): void => {
    if ((req.url ?? '').split('?')[0] !== '/demo.config.json') {
      next()
      return
    }
    let text: string
    try {
      text = readFileSync(join(root, 'demo.config.json'), 'utf8')
    } catch {
      res.statusCode = 404
      res.setHeader('content-type', 'text/plain; charset=utf-8')
      res.end('demo.config.json not found')
      return
    }
    res.statusCode = 200
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(text)
  }
  return {
    name: 'demo-config-json',
    configResolved(config) {
      root = config.root
    },
    configureServer(server) {
      server.middlewares.use(serve)
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve)
    },
  }
}

export default defineConfig(({ mode }) => {
  // loadEnv(..., '') 读全部变量（含非 VITE_ 前缀的）。这里**只取后端地址**：
  // 没有 define、没有 import.meta.env 引用，所以什么都不会进浏览器产物。
  const fileEnv = loadEnv(mode, process.cwd(), '')
  const readBackend = (): string => {
    const fromProcess = process.env.AP_LAB_SERVER_URL
    if (typeof fromProcess === 'string' && fromProcess.trim() !== '') return fromProcess.trim()
    const fromFile = fileEnv.AP_LAB_SERVER_URL
    if (typeof fromFile === 'string' && fromFile.trim() !== '') return fromFile.trim()
    return DEFAULT_BACKEND
  }

  return {
    plugins: [vue(), apiProxyPlugin(readBackend), demoConfigPlugin()],
    // 门 3 轻量版（docs/acceptance-gates.md §3）：构建必须产出 dist/.vite/manifest.json，
    // 门才读得到「谁 import 了谁」。manifest 是 vite 自己写的构建元数据，不是依赖。
    // 开在这里而不是靠测试传 CLI flag —— 否则门验的是「测试会加参」，不是「构建真产出」。
    build: { manifest: true },
    // worker 包用 **ES 模块 + 代码分割**（`t_2087eb61`）。两条实测事实推着这一行：
    //   1. `worker.format` 默认 `iife`（本仓产物实测以 `(function(){…})();` 收尾、无 `export`），
    //      IIFE 里放不下 chunk，于是手写宿主 `src/runtime/worker.ts` 那句按需 `await import('ai')`
    //      被**内联**回同一个 chunk —— 实测 worker gzip 55,543 → 224,999 B，「懒加载」名存实亡；
    //   2. 手写宿主本来就是 `{type:'module'}` ES worker（`src/runtime/runner.ts:87-88`），
    //      ES 输出才是与它一致的那一档。
    // 两条一起给（`format: 'es'` + `codeSplitting: true`）：`ai` 落独立懒 chunk，手写宿主本体不变。
    worker: {
      format: 'es',
      rolldownOptions: {
        output: { codeSplitting: true },
      },
    },
  }
})