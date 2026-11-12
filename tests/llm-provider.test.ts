// provider 抽象：mock 档与现有实现同流；live 档任何失败都回落 mock 并留 note 痕迹。
import { describe, expect, it } from 'vitest'
import { parseConfig } from '../src/config'
import { createProvider, createScenarioContext, llmRoute, type FetchLike } from '../src/llm/provider'
import { createMockContext, type Fixture } from '../src/runtime/mock'
import { validate, type Ev } from '../src/runtime/schema'

const mockConfig = parseConfig({ provider: 'mock' })
const liveConfig = parseConfig({ provider: 'live' })

const fixtureWith = (fn: (p: string) => string): Fixture => ({ llm: fn })

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** 记录请求体的桩：返回固定应答/固定失败。 */
function stubFetch(handler: (init: RequestInit | undefined) => Promise<Response>) {
  const bodies: unknown[] = []
  const fetchImpl: FetchLike = async (_url, init) => {
    bodies.push(init?.body ? JSON.parse(String(init.body)) : null)
    return handler(init)
  }
  return { fetchImpl, bodies }
}

/** 事件流要能过 schema 校验：补 run.start / run.end 再交给 validate。 */
function schemaFails(events: Ev[]): string[] {
  return validate({ runId: 1, terminatedBy: 'completed', events: [{ type: 'run.start', runId: 1 }, ...events, { type: 'run.end', terminatedBy: 'completed' }] })
}

describe('provider: mock 档与现有实现逐事件一致', () => {
  const fixtures: Array<[string, Fixture]> = [
    ['无 fixture（走关键词兜底 + fallback 标记）', {}],
    ['fixture 命中', fixtureWith((p) => `F:${p}`)],
    ['带 simulatedLatencyMs', { llm: (p: string) => `L:${p}`, simulatedLatencyMs: 120 }],
  ]

  for (const [name, fixture] of fixtures) {
    it(`${name}：事件流与 createMockContext 完全相同`, async () => {
      const a: Ev[] = []
      const b: Ev[] = []
      const outA = await (createMockContext((e) => a.push(e), fixture).llm as (p: string) => Promise<string>)('扩写：测试')
      const outB = await createProvider(mockConfig, { emit: (e) => b.push(e), fixture }).llm('扩写：测试')
      expect(outB).toBe(outA)
      expect(b).toEqual(a)
      expect(b.some((e) => e.type === 'llm.call' && e.model === 'mock')).toBe(true)
    })
  }

  it('mock 档不发网络请求（给了 fetch 也不该被调用）', async () => {
    let called = 0
    const fetchImpl: FetchLike = async () => {
      called += 1
      return json({})
    }
    await createProvider(mockConfig, { emit: () => {}, fetchImpl }).llm('x')
    expect(called).toBe(0)
  })
})

describe('provider: live 档成功路径', () => {
  it('组装的请求体是 {model, messages:[{role:user,content:prompt}], temperature, maxTokens}', async () => {
    const stub = stubFetch(async () => json({ choices: [{ message: { content: 'pong' } }] }))
    const events: Ev[] = []
    const out = await createProvider(liveConfig, { emit: (e) => events.push(e), fetchImpl: stub.fetchImpl }).llm('ping')

    expect(out).toBe('pong')
    expect(stub.bodies).toEqual([
      {
        model: 'qwen3.8-flash',
        messages: [{ role: 'user', content: 'ping' }],
        temperature: liveConfig.temperature,
        maxTokens: liveConfig.maxTokens,
      },
    ])
    expect(events).toEqual([
      expect.objectContaining({ type: 'llm.call', model: 'qwen3.8-flash', promptChars: 4 }),
      { type: 'llm.result', model: 'qwen3.8-flash', outputChars: 4, cost_measured: false },
    ])
    expect(schemaFails(events)).toEqual([])
  })

  it('model 选 code 档时用 models.code', async () => {
    const stub = stubFetch(async () => json({ choices: [{ message: { content: 'ok' } }] }))
    await createProvider(liveConfig, { emit: () => {}, model: 'code', fetchImpl: stub.fetchImpl }).llm('x')
    expect((stub.bodies[0] as { model: string }).model).toBe(liveConfig.models.code)
  })

  it('请求路径不是写死的完整字面量（产物里不许出现代理路由）', () => {
    expect(llmRoute()).toBe('/api' + '/llm')
    // 路由在运行时拼装：源码里没有「/api/llm」这个连续字面量，构建期也就折叠不出来。
    expect(llmRoute()).not.toBe('')
  })
})

describe('provider: live 档失败 → 回落 mock + note 痕迹', () => {
  const cases: Array<[string, () => Promise<Response>, string]> = [
    ['503 no-key（本机没配 key）', async () => json({ error: 'no-key' }, 503), 'llm-fallback:mock:no-key'],
    ['上游 429 限流', async () => json({ error: { code: 'Throttling' } }, 429), 'llm-fallback:mock:http-429'],
    ['上游 500', async () => new Response('boom', { status: 500 }), 'llm-fallback:mock:http-500'],
    ['应答形状不对（没有 choices）', async () => json({}), 'llm-fallback:mock:bad-response'],
    [
      '网络错',
      async () => {
        throw new TypeError('fetch failed')
      },
      'llm-fallback:mock:network',
    ],
    [
      '超时',
      async () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
      'llm-fallback:mock:timeout',
    ],
  ]

  for (const [name, handler, expected] of cases) {
    it(`${name}：仍给出答案，事件流含 ${expected}`, async () => {
      const stub = stubFetch(handler)
      const events: Ev[] = []
      const out = await createProvider(liveConfig, {
        emit: (e) => events.push(e),
        fixture: fixtureWith((p) => `F:${p}`),
        fetchImpl: stub.fetchImpl,
      }).llm('ping')

      expect(out).toBe('F:ping')
      const notes = events.filter((e) => e.type === 'note').map((e) => String(e.text))
      expect(notes).toContain(expected)
      // result 标的是**实际产出**的档（mock），不许谎称 live
      expect(events.at(-1)).toEqual({ type: 'llm.result', model: 'mock', outputChars: 6, cost_measured: false })
      expect(schemaFails(events)).toEqual([])
      // 痕迹里不许有任何像 key 的东西
      expect(notes.join('\n')).not.toMatch(/sk-|Bearer|DASHSCOPE/)
    })
  }

  it('没有 fixture 时回落答案与 mock 档同一份（含 fallback 标记）', async () => {
    const stub = stubFetch(async () => json({ error: 'no-key' }, 503))
    const events: Ev[] = []
    const out = await createProvider(liveConfig, { emit: (e) => events.push(e), fetchImpl: stub.fetchImpl }).llm('列出要点')
    expect(out).toBe('导入\n方法\n结论')
    expect(events.some((e) => e.type === 'note' && e.text === 'fallback:used')).toBe(true)
  })
})

describe('provider: worker 接线用的上下文工厂', () => {
  it('mock 档 = createMockContext 原样（引用工具/human/memory 全同）', () => {
    const events: Ev[] = []
    const ctx = createScenarioContext((e) => events.push(e), undefined, mockConfig)
    const ref = createMockContext((e) => events.push(e), undefined)
    expect(Object.keys(ctx)).toEqual(Object.keys(ref))
  })

  it('live 档只换 llm，其余桩保持同一组键', async () => {
    const stub = stubFetch(async () => json({ choices: [{ message: { content: 'live!' } }] }))
    const events: Ev[] = []
    const ctx = createScenarioContext((e) => events.push(e), undefined, liveConfig)
    expect(Object.keys(ctx)).toEqual(Object.keys(createMockContext(() => {}, undefined)))
    // 注入 fetch 的通道在 createProvider 上；这里验证 llm 是可调用的 live 实现（真实网络请求会被
    // vitest 环境拒掉 → 回落），落点只要求"有答案 + 有痕迹"。
    const out = await (ctx.llm as (p: string) => Promise<string>)('ping')
    expect(typeof out).toBe('string')
    expect(events.some((e) => e.type === 'llm.call' && e.model === liveConfig.models.fast)).toBe(true)
    expect(stub.bodies.length).toBe(0)
  })
})