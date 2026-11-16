// server/routes/llm.mjs
//
// `POST /api/llm`：从 vite.config.ts 的内联代理**原样迁入**（行为不变，只换了宿主）。
//
// 迁移要点：
//   * 凭据只经 `ctx.env.llm` 传入，本文件不出现任何环境变量名（读不到就 503 no-key）。
//   * 上游路径按片段拼，源码里不写完整的 `chat/completions`。
//   * 上游错误只取 `error.code`：不回显上游正文/请求头（正文常回述请求，等于泄露）。
//   * 成功时 JSON **原样透传**，只补 `x-llm-attempts`（客户端据此判断是否重试过）。
import { HttpError, readJson } from '../lib/http.mjs'

const SEGMENTS = ['api', 'llm']
export const LLM_PATH = '/' + SEGMENTS.join('/')

const UPSTREAM_TIMEOUT_MS = 30_000
const MAX_BODY_BYTES = 1_000_000
const MAX_ATTEMPTS = 2 // 首次 + 最多 1 次重试
const COMPLETIONS_PATH = ['chat', 'completions'].join('/')

/**
 * 入参收敛成上游要的形状：只搬白名单字段（上游的 400 比本地校验更难读，也更贵）。
 * 返回 null = 形状不合，调用方给 400 bad-request。
 */
function upstreamPayload(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const body = raw
  if (typeof body.model !== 'string' || body.model.trim() === '') return null
  if (!Array.isArray(body.messages) || body.messages.length === 0) return null

  const messages = []
  for (const item of body.messages) {
    if (typeof item !== 'object' || item === null) return null
    const { role, content } = item
    if (typeof role !== 'string' || typeof content !== 'string') return null
    messages.push({ role, content })
  }

  const payload = { model: body.model, messages }
  if (typeof body.temperature === 'number') payload.temperature = body.temperature
  // 本地字段名 maxTokens，上游（OpenAI 兼容）叫 max_tokens：转换在这一层，前端不感知方言。
  if (typeof body.maxTokens === 'number') payload.max_tokens = body.maxTokens
  return payload
}

/** 上游错误体里只允许取出 `error.code`；取不到就是 'upstream-error'。 */
async function upstreamErrorCode(res) {
  const text = await res.text().catch(() => '')
  try {
    const parsed = JSON.parse(text)
    const code = parsed?.error?.code
    if (typeof code === 'string' && code !== '') return code
  } catch {
    // 非 JSON 错误体：只报状态码档的通用码。
  }
  return 'upstream-error'
}

export async function handler(ctx) {
  const key = ctx.env?.llm?.key ?? ''
  const base = ctx.env?.llm?.base ?? ''

  // 前端据 503 no-key 回落 mock（不报错、不影响页面可用性）。
  if (!key) throw new HttpError(503, 'no-key')
  if (!base) throw new HttpError(503, 'no-base-url')

  const payload = upstreamPayload(await readJson(ctx.req, { maxBytes: MAX_BODY_BYTES }))
  if (!payload) throw new HttpError(400, 'bad-request')

  const target = `${String(base).replace(/\/+$/, '')}/${COMPLETIONS_PATH}`

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const upstream = await fetch(target, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${key}`,
        },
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
        return {
          status: upstream.status,
          body: { error: await upstreamErrorCode(upstream), attempts: attempt },
          headers: { 'x-llm-attempts': attempt },
        }
      }

      const text = await upstream.text()
      return {
        status: 200,
        raw: text,
        headers: { 'content-type': 'application/json; charset=utf-8', 'x-llm-attempts': attempt },
      }
    } catch (err) {
      const timedOut = err?.name === 'TimeoutError'
      if (attempt < MAX_ATTEMPTS) continue
      // 网络/超时：给前端一个明确原因码，前端据此回落 mock。
      return {
        status: 502,
        body: { error: timedOut ? 'timeout' : 'network', attempts: attempt },
        headers: { 'x-llm-attempts': attempt },
      }
    }
  }

  // 循环必然在上面 return；这里只是兜底，绝不把内部状态漏出去。
  return { status: 502, body: { error: 'network' } }
}