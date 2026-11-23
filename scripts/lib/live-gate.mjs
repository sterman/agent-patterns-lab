// 真模型 live 档的**唯一**通道库（用户 2026-11-23 裁定 A：只有 `pnpm test:live` 用它，不做全量档）。
//
// 这个模块存在的理由只有三条，缺一条它就退化成装饰：
//   1. **真调**：站点的模型通道是相对路由 `/api/llm`（浏览器里由 vite 中间件 / `server/` 服务）。
//      Node 侧没有那个中间件 —— 这里把同一条路由映射到上游 OpenAI 兼容端点，
//      key 只从本机 `.env` 读（`DASHSCOPE_API_KEY`），**永不打印、永不进构建产物**。
//   2. **可数**：调用数 / token / 耗时在**进程内**计数，进程结束即失效。
//      `GATE_MODEL_CALLS_LOG` 只追加一行次数，不记 prompt、不记回复 —— 它不是 tape。
//   3. **可拒**：`GATE_MODE !== 'live'` 时**任何**真实模型调用在发请求之前就抛错。
//      `pnpm verify:fast` 的零外呼因此不是「我们没看到调用」，而是「调用被硬闸门禁止」。
//
// **明确不做**（裁定 A，YAGNI）：全量真模型档（20 页矩阵 / 5–40 分钟）、限流、
// 进程内缓存（同 prompt 复用）、花费估算、条数带宽与结构不变量判据（那是门 2/门 2b 的事，
// live 档只证明「通道通」，见 docs/acceptance-gates.md §5.2）。
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 真实模型调用的硬闸门错误：fast 档跑到这条就说明有人在门禁里偷偷打了模型。 */
export const LIVE_GUARD_MESSAGE =
  'live-gate: 真实模型调用只允许在 GATE_MODE=live 下发生（pnpm verify:fast 的口径是零模型调用）'

/**
 * 读本机 `.env`（仓库根）。只返回值对象，**任何日志都不许回显值**。
 * 缺文件不是错误：CI / 部署侧用真环境变量。
 */
export function loadEnvFile(root) {
  const file = join(root, '.env')
  const out = {}
  if (!existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/)
    if (!m) continue
    out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return out
}

/**
 * 上游端点：`<base>/chat/completions`。
 *
 * 取址顺序（本机真源是 `.env` 的 `DASHSCOPE_BASE_URL`，与 `server/env.mjs` 同一处口径）：
 *   `GATE_LLM_BASE` → `DASHSCOPE_BASE_URL` → `https://<DASHSCOPE_API_HOST>/compatible-mode/v1`。
 * 注意 `.env` 里没有 `DASHSCOPE_API_HOST`，所以只按 host 拼会拿不到地址；
 * 而 `DASHSCOPE_BASE_URL` 在浏览器链路里是**原生**端点（`/api/v1`），实测 `/api/v1/chat/completions` 是 404，
 * 故本机 `.env` 显式写的是 `<host>/compatible-mode/v1`。
 */
function resolveUpstream(env) {
  const host = env.DASHSCOPE_API_HOST || ''
  const base = (
    env.GATE_LLM_BASE ||
    env.DASHSCOPE_BASE_URL ||
    (host ? `https://${host}/compatible-mode/v1` : '')
  ).replace(/\/$/, '')
  const key = env.GATE_LLM_KEY || env.DASHSCOPE_API_KEY || ''
  return { base, key, ready: Boolean(base && key) }
}

/** 进程内计数（唯一真源；任何地方要报数都从这里读）。 */
const freshStats = () => ({ calls: 0, promptTokens: 0, completionTokens: 0, failures: 0, elapsedMs: 0, byModel: {} })

let stats = freshStats()

export function resetGateStats() {
  stats = freshStats()
}

export function gateStats() {
  return JSON.parse(JSON.stringify(stats))
}

/** 一行可粘贴的统计（验收口径：调用数 / token / 耗时 / 首败；不含任何凭据）。 */
export function formatGateStats() {
  const s = gateStats()
  const models = Object.entries(s.byModel)
    .map(([m, n]) => `${m}×${n}`)
    .join(' ')
  const parts = [
    `calls=${s.calls}`,
    `promptTokens=${s.promptTokens}`,
    `completionTokens=${s.completionTokens}`,
    `failures=${s.failures}`,
    `elapsedMs=${s.elapsedMs}`,
    models ? `models=${models}` : null,
  ]
  return `live: ${parts.filter(Boolean).join(' ')}`
}

/** 单调毫秒数。**不能用 `Date.now()`**：live 档的调用发生在 `execute()` 里，而 runtime 在整段执行期把
 * `globalThis.Date` 换成注入物（`src/runtime/core.ts` 的遮蔽窗口，`Date.now()` 恒返回注入的 now）——
 * 用 Date 计时会恒得 0（本轮实测踩到过：`calls=1` 但 `elapsedMs=0`）。`process.hrtime` 不在遮蔽清单里。 */
const monotonicMs = () => Number(process.hrtime.bigint()) / 1e6

/**
 * live 版 fetch：把页面侧的模型路由映射到真上游。
 *
 * @param {{
 *   env?: Record<string,string|undefined>,
 *   fetchImpl?: (url: string, init?: any) => Promise<Response>,
 *   dataBase?: string,
 *   logFile?: string | null,
 * }} [opts]
 * @returns {(url: string, init?: any) => Promise<Response>}
 */
export function createLiveFetch(opts = {}) {
  const env = opts.env ?? process.env
  const fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init))
  const dataBase = (opts.dataBase ?? env.GATE_DATA_BASE ?? '').replace(/\/$/, '')
  const logFile = opts.logFile ?? env.GATE_MODEL_CALLS_LOG ?? null

  return async function liveFetch(url, init = {}) {
    // ── 闸门：非 live 档一次都不许打模型（在发请求**之前**判定）──
    if (env.GATE_MODE !== 'live') throw new Error(LIVE_GUARD_MESSAGE)

    const raw = String(url)

    // ── 数据面（ctx.retrieve / ctx.db / ctx.kg）：给了 dataBase 就真打，没给就明确抛 ──
    // 抛 TypeError 是刻意的：provider 的 dataRequest 只把 fetch 抛出的错误收敛成
    // FallbackError('network') 并留 note{data-fallback:mock:...}，页面照常收尾。
    // live 档的数据面**不在本门断言范围内**；门只断言模型侧通道通不通。
    if (!raw.startsWith('/api/llm')) {
      if (!dataBase) throw new TypeError(`live-gate: 数据面在 live 档未启用（GATE_DATA_BASE 未设）：${raw}`)
      return fetchImpl(`${dataBase}${raw}`, init)
    }

    // ── 模型面 ──
    const body = JSON.parse(String(init.body ?? '{}'))
    const model = String(body.model ?? '')
    const upstream = resolveUpstream(env)
    if (!upstream.ready) {
      // 没 key 不等于「模型没失败」：不许静默回落到 mock 让门变绿。
      throw new Error('live-gate: 拿不到上游端点或 key（DASHSCOPE_BASE_URL + DASHSCOPE_API_KEY / GATE_LLM_*）')
    }

    const started = monotonicMs()
    let res
    try {
      res = await fetchImpl(`${upstream.base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${upstream.key}` },
        body: JSON.stringify({
          model,
          messages: Array.isArray(body.messages) ? body.messages : [],
          temperature: body.temperature,
          max_tokens: body.maxTokens ?? body.max_tokens,
        }),
        signal: AbortSignal.timeout(Number(env.GATE_TIMEOUT_MS ?? 60_000)),
      })
    } catch (err) {
      stats.failures += 1
      stats.elapsedMs += Math.round(monotonicMs() - started)
      throw err
    }

    const text = await res.text()
    stats.elapsedMs += Math.round(monotonicMs() - started)
    stats.calls += 1
    stats.byModel[model] = (stats.byModel[model] ?? 0) + 1
    if (!res.ok) stats.failures += 1

    // token 数：上游 usage 原样累加；形状不认识就记 0（不猜）。
    try {
      const usage = JSON.parse(text)?.usage ?? {}
      stats.promptTokens += Number(usage.prompt_tokens ?? 0)
      stats.completionTokens += Number(usage.completion_tokens ?? 0)
    } catch {
      /* 非 JSON 应答由 provider 判 bad-response；这里只负责计数 */
    }

    // 记账：**只记次数**（一行一次调用），不记 prompt、不记回复、不记 key。
    if (logFile) {
      try {
        appendFileSync(logFile, 'call\n')
      } catch {
        /* 记账失败不影响门禁 */
      }
    }

    return new Response(text, { status: res.status, headers: { 'content-type': 'application/json' } })
  }
}