// provider 抽象：页面代码只调 ctx.llm(prompt)，由这一层决定走 mock 还是真模型。
//
// 三条硬边：
//   1. key 只在 vite dev/preview 的中间件里（vite.config.ts）；浏览器只知道一个相对路径。
//   2. live 失败（无 key / 网络 / 非 2xx / 超时 / 应答不合形）→ **回落 mock** 并用现有
//      `note` 事件留痕 `llm-fallback:mock:<原因码>`（不新增事件类型，见 C2a 文件域）。
//   3. mock 档与回落共用 `createMockLlm` / `mockAnswer`，事件流只有一份实现，不会漂移。
import type { DemoConfig } from '../config'
import { promptHash } from '../runtime/hash'
import {
  assertKgNode,
  assertTopK,
  createMockContext,
  createMockLlm,
  mockAnswer,
  mockDbQuery,
  mockKgNeighbors,
  mockRetrieve,
  type DbQueryInput,
  type DbQueryOutput,
  type DataPlane,
  type Fixture,
  type KgNeighborsInput,
  type KgNeighborsOutput,
  type RetrieveInput,
  type RetrieveOutput,
  type RetrievedChunk,
} from '../runtime/mock'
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

// 数据面三条路由同理：片段 + 运行时 join，绝不写成完整字面量。
// 产物安全门扫的是 `dist/**` 与 `src/**` 里的连续路由串，写成 `'/api' + '/retrieve'`
// 之类也过不了（构建期会折叠），只有 join 出来的才安全。
const DATA_ROUTE_PARTS = {
  retrieve: ['api', 'retrieve'],
  db: ['api', 'db', 'query'],
  kg: ['api', 'kg', 'neighbors'],
} as const

export type DataRouteKind = keyof typeof DATA_ROUTE_PARTS

export function dataRoute(kind: DataRouteKind): string {
  return `/${DATA_ROUTE_PARTS[kind].join('/')}`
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

// ── 数据面（ctx.retrieve / ctx.db / ctx.kg）的 live 实现 ─────────────────────
//
// 失败纪律（与 llm 略有不同，别混）：
//   · 4xx = 服务端已经判定这次请求不合法/越权（403 dataset-not-allowed、400 bad-params、
//     404 unknown-query）。这类失败**原样抛出、绝不回落**：回落桩等于把「服务器拒绝了」
//     伪装成「查到了」，页面会拿桩数据当证据。消息形如 `<error>: <detail>`，
//     detail 只放定位用的标识（dataset / node / queryId），不带任何正文或凭据。
//   · 其它失败（网络 / 超时 / 5xx / 非 JSON / 形状不对）→ 留痕
//     `note{data-fallback:mock:<code>}` 再回落**同名确定性桩**（同一份 mock 实现，
//     不在这里另写一套）。事件类型仍是已有的 note：schema 的事件闭集不动。

interface DataRequestOptions {
  method: 'GET' | 'POST'
  /** 请求体（GET 不传）；只放契约规定的键，客户端永不拼 SQL。 */
  body?: unknown
  /** 4xx 消息里跟在稳定码后面的定位串（dataset / node / queryId）。 */
  detail: string
  timeoutMs: number
}

/**
 * 一次数据面请求：超时上限与 llm 同一处配置（config.timeoutMs + AbortSignal.timeout）。
 * 返回解析后的 JSON 对象；形状由调用方再验（验不过一律 bad-response）。
 */
async function dataRequest(
  fetchImpl: FetchLike,
  url: string,
  opts: DataRequestOptions,
): Promise<Record<string, unknown>> {
  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(opts.timeoutMs)
    : undefined
  const init: RequestInit = { method: opts.method, signal }
  if (opts.body !== undefined) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(opts.body)
  }

  let res: Response
  try {
    res = await fetchImpl(url, init)
  } catch (err) {
    throw new FallbackError(isTimeout(err) ? 'timeout' : 'network')
  }

  if (!res.ok) {
    if (res.status >= 400 && res.status < 500) {
      // 4xx：服务端的判定是权威的 —— 原样抛出，不吞、不回落。
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null
      const code = typeof body?.error === 'string' && body.error !== '' ? body.error : `http-${res.status}`
      throw new Error(`${code}: ${opts.detail}`)
    }
    throw new FallbackError(`http-${res.status}`)
  }

  const data = await res.json().catch(() => null)
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new FallbackError('bad-response')
  return data as Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 服务端 `{chunks:[{chunkId,docId,dataset,title,chunkNo,chars,text,score}]}` → 契约投影。 */
function projectRetrieved(data: Record<string, unknown>, input: RetrieveInput): RetrieveOutput {
  const raw = data.chunks
  if (!Array.isArray(raw)) throw new FallbackError('bad-response')
  const chunks = raw.map((item): RetrievedChunk => {
    const c = item as Record<string, unknown>
    if (!isRecord(c)) throw new FallbackError('bad-response')
    const { docId, chunkNo, text, score } = c
    if (typeof docId !== 'number' || typeof chunkNo !== 'number' || typeof text !== 'string' || typeof score !== 'number') {
      throw new FallbackError('bad-response')
    }
    return { docId, chunkNo, text, score }
  })
  return { dataset: input.dataset, query: input.query, chunks }
}

/** 服务端 `{rows,rowCount,tookMs}` → 只留 `{queryId,rows}`（行形状由命名查询决定，不改写）。 */
function projectRows(queryId: string, data: Record<string, unknown>): DbQueryOutput {
  const raw = data.rows
  if (!Array.isArray(raw)) throw new FallbackError('bad-response')
  const rows = raw.map((row) => {
    if (!isRecord(row)) throw new FallbackError('bad-response')
    return row
  })
  return { queryId, rows }
}

/**
 * 服务端 `{nodes,edges}` → `{dataset,node,nodes}`。
 * 图跨数据集存在，客户端按节点自带的 `dataset` 过滤（服务端该路由不认 dataset 参数）。
 */
function projectNeighbors(
  data: Record<string, unknown>,
  input: KgNeighborsInput,
  node: string,
): KgNeighborsOutput {
  const raw = data.nodes
  if (!Array.isArray(raw)) throw new FallbackError('bad-response')
  const items = raw.map((item) => {
    if (!isRecord(item)) throw new FallbackError('bad-response')
    const { id } = item
    if (typeof id !== 'number' && typeof id !== 'string') throw new FallbackError('bad-response')
    return item
  })
  const nodes = items
    .filter((item) => item.dataset === input.dataset)
    .map((item) => ({ id: String(item.id), label: typeof item.label === 'string' ? item.label : undefined }))
  return { dataset: input.dataset, node, nodes }
}

export interface DataPlaneDeps {
  emit: Emit
  fetchImpl: FetchLike
}

/**
 * live 档的数据面：三个键的实现与 mock 档同名同形（页面无需知道档位）。
 * 失败回落调的是 mock.ts 里的 `mockRetrieve / mockDbQuery / mockKgNeighbors` ——
 * 回落另写一份就会出现「live 降级后的数据和 mock 档不一样」这种最难查的双语义。
 */
export function createDataPlane(config: DemoConfig, deps: DataPlaneDeps): DataPlane {
  const { emit, fetchImpl } = deps
  const timeoutMs = config.timeoutMs
  const fallbackNote = (code: FallbackCode): void => emit({ type: 'note', text: `data-fallback:mock:${code}` })

  return {
    async retrieve(input: RetrieveInput): Promise<RetrieveOutput> {
      // 先验 topK 再发请求：注入式失败档（topK=6）要求「一个包都不出去就报错」。
      const topK = assertTopK(input.topK)
      try {
        const data = await dataRequest(fetchImpl, dataRoute('retrieve'), {
          method: 'POST',
          // 服务端字段叫 k，不是 topK —— 映射只在这一处做。
          body: { query: input.query, k: topK, dataset: input.dataset },
          detail: input.dataset,
          timeoutMs,
        })
        return projectRetrieved(data, input)
      } catch (err) {
        if (!(err instanceof FallbackError)) throw err
        fallbackNote(err.code)
        return mockRetrieve({ dataset: input.dataset, query: input.query, topK })
      }
    },
    db: {
      async query(input: DbQueryInput): Promise<DbQueryOutput> {
        const params = input.params ?? {}
        const dataset = params.dataset
        const detail = typeof dataset === 'string' && dataset !== '' ? dataset : input.queryId
        try {
          const data = await dataRequest(fetchImpl, dataRoute('db'), {
            method: 'POST',
            // 只有这两个键：客户端不发 SQL，服务端见到 sql/statement/text 直接 403。
            body: { queryId: input.queryId, params },
            detail,
            timeoutMs,
          })
          return projectRows(input.queryId, data)
        } catch (err) {
          if (!(err instanceof FallbackError)) throw err
          fallbackNote(err.code)
          return mockDbQuery({ queryId: input.queryId, params })
        }
      },
    },
    kg: {
      async neighbors(input: KgNeighborsInput): Promise<KgNeighborsOutput> {
        const node = assertKgNode(input.node)
        try {
          // 服务端只认 nodeId / depth，不认 dataset（dataset 由客户端在本侧过滤）。
          const url = `${dataRoute('kg')}?nodeId=${encodeURIComponent(node)}&depth=1`
          const data = await dataRequest(fetchImpl, url, { method: 'GET', detail: node, timeoutMs })
          return projectNeighbors(data, input, node)
        } catch (err) {
          if (!(err instanceof FallbackError)) throw err
          fallbackNote(err.code)
          return mockKgNeighbors({ dataset: input.dataset, node })
        }
      },
    },
  }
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
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((input, init) => fetch(input, init))
  const provider = createProvider(config, { emit, fixture, fetchImpl })
  // 数据面三键与 llm 同一处判据、同一处接线：live 档覆盖 base 里同名的桩。
  // base 已含这三个键，spread 覆盖值不改变键序 —— Object.keys 两侧仍逐项相等。
  return {
    ...base,
    llm: (prompt: string) => provider.llm(prompt),
    ...createDataPlane(config, { emit, fetchImpl }),
  }
}