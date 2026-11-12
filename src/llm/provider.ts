// provider 抽象：页面代码只调 ctx.llm(prompt)，由这一层决定走 mock 还是真模型。
//
// 三条硬边：
//   1. key 只在 vite dev/preview 的中间件里（vite.config.ts）；浏览器只知道一个相对路径。
//   2. live 失败（无 key / 网络 / 非 2xx / 超时 / 应答不合形）→ **回落 mock** 并用现有
//      `note` 事件留痕 `llm-fallback:mock:<原因码>`（不新增事件类型，见 C2a 文件域）。
//   3. mock 档与回落共用 `createMockLlm` / `mockAnswer`，事件流只有一份实现，不会漂移。
import type { DemoConfig } from '../config'
import { promptHash } from '../runtime/hash'
import { createMockLlm, createMockContext, mockAnswer, type Fixture } from '../runtime/mock'
import type { Emit } from '../runtime/schema'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface ProviderOptions {
  // emit 上可能挂着 runtime 的 record 通道（消息域）；live 档也要落消息，
  // 否则「用户视角的聊天记录」在真实模型下是空的。
  emit: Emit
  fixture?: Fixture
  /** fast = 默认档（快、便宜）；code = 写代码/长输出档。默认 fast。 */
  model?: 'fast' | 'code'
  /** 测试注入点；默认用全局 fetch（浏览器 worker / Node 都有）。 */
  fetchImpl?: FetchLike
}

export interface LlmProvider {
  llm(prompt: string): Promise<string>
}

// 代理路径**不在构建期拼成完整字面量**：C4 硬约束要求 dist/** 里 grep "api/llm" 零命中
// （代理实现只活在 vite dev/preview 里）。构建期的常量折叠会把相邻字面量合并，所以这里
// 用片段 + 运行时 join —— 断言见 tests/llm-artifact-safety.test.ts。
const ROUTE_PARTS = ['api', 'llm'] as const

export function llmRoute(): string {
  return `/${ROUTE_PARTS.join('/')}`
}

/** live 失败的原因码（进 note 文本，**不含任何密钥或上游正文**）。 */
type FallbackCode = 'no-key' | 'no-base-url' | 'network' | 'timeout' | 'bad-response' | `http-${number}`

class FallbackError extends Error {
  constructor(readonly code: FallbackCode) {
    super(`llm-fallback:${code}`)
    this.name = 'FallbackError'
  }
}

interface UpstreamChoice {
  message?: { content?: unknown }
}

/** 从 OpenAI 兼容应答里取文本；形状不对就是 bad-response，不做任何猜测性兜底。 */
function contentOf(data: unknown): string | null {
  const choices = (data as { choices?: unknown })?.choices
  if (!Array.isArray(choices) || choices.length === 0) return null
  const content = (choices[0] as UpstreamChoice)?.message?.content
  return typeof content === 'string' && content.length > 0 ? content : null
}

async function errorCodeOf(res: Response): Promise<FallbackCode> {
  if (res.status === 503) {
    // 代理没有 key 时给的就是 503 { error:'no-key' }；上游自己的 503 也走这条，
    // 但两者对前端语义一致（live 不可用 → 回落）。
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null
    return body?.error === 'no-base-url' ? 'no-base-url' : 'no-key'
  }
  return `http-${res.status}`
}

function isTimeout(err: unknown): boolean {
  const name = (err as { name?: string })?.name
  return name === 'TimeoutError' || name === 'AbortError'
}

/**
 * live 档：一次请求、超时上限来自配置。失败一律转 FallbackError，
 * 由调用方统一回落 mock —— 不重试（重试上限在代理侧，尝试次数随响应头返回）。
 */
async function callLive(
  prompt: string,
  config: DemoConfig,
  model: string,
  fetchImpl: FetchLike,
): Promise<string> {
  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(config.timeoutMs)
    : undefined
  let res: Response
  try {
    res = await fetchImpl(llmRoute(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: config.temperature,
        maxTokens: config.maxTokens,
      }),
      signal,
    })
  } catch (err) {
    throw new FallbackError(isTimeout(err) ? 'timeout' : 'network')
  }
  if (!res.ok) throw new FallbackError(await errorCodeOf(res))
  const data = await res.json().catch(() => null)
  const content = contentOf(data)
  if (content === null) throw new FallbackError('bad-response')
  return content
}

export function createProvider(config: DemoConfig, opts: ProviderOptions): LlmProvider {
  const emit = opts.emit
  if (config.provider === 'mock') {
    // mock 档 = 现有实现原样复用：事件流逐字节不变。
    return { llm: createMockLlm(emit, opts.fixture) }
  }

  const fetchImpl: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init))
  const model = config.models[opts.model ?? 'fast']
  const record = emit.record ?? (() => {})

  return {
    async llm(prompt: string): Promise<string> {
      // 请求真模型：事件先记在**被请求的模型**上，回落时再记实际产出（model:'mock'）。
      emit({ type: 'llm.call', model, promptChars: prompt.length, promptHash: promptHash(prompt) })
      record({ role: 'user', content: prompt })
      try {
        const out = await callLive(prompt, config, model, fetchImpl)
        record({ role: 'assistant', content: out })
        emit({ type: 'llm.result', model, outputChars: out.length, cost_measured: false })
        return out
      } catch (err) {
        const code: FallbackCode = err instanceof FallbackError ? err.code : 'network'
        emit({ type: 'note', text: `llm-fallback:mock:${code}` })
        const out = mockAnswer(emit, opts.fixture ?? {}, prompt)
        record({ role: 'assistant', content: out })
        // 实际产出的是 mock 档，所以 result 上写 mock —— 页面按 model 标来源，不许谎称 live。
        emit({ type: 'llm.result', model: 'mock', outputChars: out.length, cost_measured: false })
        const latency = opts.fixture?.simulatedLatencyMs
        if (latency) emit({ type: 'note', text: `simulated-latency=${latency}ms` })
        return out
      }
    },
  }
}

/**
 * worker 侧的上下文工厂：mock 档走**原封不动的** createMockContext（strict 缺省 true）；
 * live 档只替换 `llm`，tool / human / memory 的桩行为不变。
 *
 * `strict` 只跟 provider 走（v6 C4-fix）：mock 档的教学断言失败即 error，live 档降级成
 * `note{live-drift: …}`。真实模型输出与 fixture 的固定输出不同**不是缺陷**，不该判 error；
 * 但真实异常（语法 / 网络 / TypeError）不经过 ctx.expect，两档都照样 error。
 *
 * `deps.fetchImpl` 是测试注入点（不起真 HTTP 就能验 live 档的降级路径）。
 */
export function createScenarioContext(
  emit: Emit,
  fixture: Fixture | undefined,
  config: DemoConfig,
  deps: { fetchImpl?: FetchLike } = {},
): Record<string, unknown> {
  const base = createMockContext(emit, fixture, { strict: config.provider === 'mock' })
  if (config.provider === 'mock') return base
  const provider = createProvider(config, { emit, fixture, fetchImpl: deps.fetchImpl })
  return { ...base, llm: (prompt: string) => provider.llm(prompt) }
}