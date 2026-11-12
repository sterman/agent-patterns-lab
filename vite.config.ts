import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { loadEnv } from 'vite'
import type { Connect, Plugin } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 构建配置：只管插件 + 构建产物元数据。测试的 include/exclude、快照策略与 globalSetup 都在
// vitest.config.ts（门 2 要求测试配置单独可审，见 docs/acceptance-gates.md §2）。

// ── live LLM 代理（dev / preview 专用）──────────────────────────────────────────
//
// 用户拍板：「Vite dev 代理：key 只留在本机 .env，pnpm dev / preview 时可用，构建产物仍是纯静态」。
//
// 三条不可越界的线（C4 硬约束）：
//   1. key 只在 Node 侧（这里）读，绝不写进 `define` / `import.meta.env` —— 一旦写进去，
//      vite 会把它内联进 dist，构建产物就带着密钥了。
//   2. 这个中间件只挂在 dev server 与 preview server 的 middlewares 上；`vite build`
//      根本不会执行它，产物里既没有代理实现，也没有上游地址。
//   3. 不打印请求/响应正文与 header。日志里出现 key 就等于泄露 —— 这里连状态行都不打。
//
// vite 的配置项里没有 `server.middlewares` / `preview.middlewares` 这种键：真正的挂载点是
// 插件钩子 `configureServer(server) → server.middlewares.use(...)` 与
// `configurePreviewServer(server) → server.middlewares.use(...)`。静态断言见
// tests/llm-artifact-safety.test.ts（代理只能出现在这两个钩子里）。

const LLM_ROUTE = '/api/llm'
const UPSTREAM_TIMEOUT_MS = 30_000
const MAX_BODY_BYTES = 1_000_000
const MAX_ATTEMPTS = 2 // 首次 + 最多 1 次重试

interface LlmEnv {
  key?: string
  base?: string
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  attempts?: number,
): void {
  if (res.writableEnded) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  if (attempts !== undefined) res.setHeader('x-llm-attempts', String(attempts))
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body-too-large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

// 入参收敛成上游要的形状：只搬白名单字段（上游的 400 比本地校验更难读，也更贵）。
function upstreamPayload(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>
  if (typeof body.model !== 'string' || body.model.trim() === '') return null
  if (!Array.isArray(body.messages) || body.messages.length === 0) return null
  const messages: Array<{ role: string; content: string }> = []
  for (const item of body.messages) {
    if (typeof item !== 'object' || item === null) return null
    const { role, content } = item as Record<string, unknown>
    if (typeof role !== 'string' || typeof content !== 'string') return null
    messages.push({ role, content })
  }
  const payload: Record<string, unknown> = { model: body.model, messages }
  if (typeof body.temperature === 'number') payload.temperature = body.temperature
  // 本地字段名 maxTokens，上游（OpenAI 兼容）叫 max_tokens：转换放在这一层，前端不感知上游方言。
  if (typeof body.maxTokens === 'number') payload.max_tokens = body.maxTokens
  return payload
}

/** 上游错误只取 error.code：不回显上游正文（可能含请求回述），也不含任何请求头。 */
async function upstreamErrorCode(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  try {
    const parsed = JSON.parse(text) as { error?: { code?: unknown } }
    if (typeof parsed?.error?.code === 'string' && parsed.error.code !== '') return parsed.error.code
  } catch {
    // 非 JSON 错误体：只报状态码。
  }
  return 'upstream-error'
}

function createLlmProxy(getEnv: () => LlmEnv) {
  return async (req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction): Promise<void> => {
    const path = (req.url ?? '').split('?')[0]
    if (path !== LLM_ROUTE) {
      next()
      return
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method-not-allowed' })
      return
    }

    const { key, base } = getEnv()
    if (!key) {
      // 前端据此回落 mock（不报错、不影响页面可用性）。
      sendJson(res, 503, { error: 'no-key' })
      return
    }
    if (!base) {
      sendJson(res, 503, { error: 'no-base-url' })
      return
    }

    let payload: Record<string, unknown> | null
    try {
      payload = upstreamPayload(JSON.parse(await readBody(req)))
    } catch {
      sendJson(res, 400, { error: 'bad-request' })
      return
    }
    if (!payload) {
      sendJson(res, 400, { error: 'bad-request' })
      return
    }

    const target = `${base.replace(/\/+$/, '')}/chat/completions`
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const upstream = await fetch(target, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        })

        // 限流与 5xx 值得再试一次；其余非 2xx（400/401/404…）重试只会更贵。
        const retryable = upstream.status === 429 || upstream.status >= 500
        if (retryable && attempt < MAX_ATTEMPTS) {
          await upstream.body?.cancel()
          continue
        }
        if (!upstream.ok) {
          sendJson(res, upstream.status, { error: await upstreamErrorCode(upstream), attempts: attempt }, attempt)
          return
        }
        const text = await upstream.text()
        res.statusCode = 200
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.setHeader('x-llm-attempts', String(attempt))
        res.end(text)
        return
      } catch (err) {
        const timedOut = (err as { name?: string })?.name === 'TimeoutError'
        if (attempt < MAX_ATTEMPTS) continue
        // 网络/超时：给前端一个明确原因码，前端据此回落 mock。
        sendJson(res, 502, { error: timedOut ? 'timeout' : 'network', attempts: attempt }, attempt)
        return
      }
    }
  }
}

function llmProxyPlugin(getEnv: () => LlmEnv): Plugin {
  const handler = createLlmProxy(getEnv)
  return {
    name: 'llm-dev-proxy',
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
  // loadEnv(..., '') 读全部变量（含非 VITE_ 前缀的）。这些值**只**活在 Node 侧的闭包里：
  // 没有 define、没有 import.meta.env 引用，所以不会进浏览器产物。
  const fileEnv = loadEnv(mode, process.cwd(), '')
  const readLlmEnv = (): LlmEnv => ({
    key: process.env.DASHSCOPE_API_KEY ?? fileEnv.DASHSCOPE_API_KEY,
    base: process.env.DASHSCOPE_BASE_URL ?? fileEnv.DASHSCOPE_BASE_URL,
  })

  return {
    plugins: [vue(), llmProxyPlugin(readLlmEnv), demoConfigPlugin()],
    // 门 3 轻量版（docs/acceptance-gates.md §3）：构建必须产出 dist/.vite/manifest.json，
    // 门才读得到「谁 import 了谁」。manifest 是 vite 自己写的构建元数据，不是依赖。
    // 开在这里而不是靠测试传 CLI flag —— 否则门验的是「测试会加参」，不是「构建真产出」。
    build: { manifest: true },
  }
})