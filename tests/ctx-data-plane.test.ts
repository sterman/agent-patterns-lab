// ctx 数据面三键（retrieve / db / kg）：mock 桩与 live 实现必须**同形同码**。
//
// 这个文件钉四件事：
//   A. mock 档是确定性的纯函数，且**一个网络包都不发**（给了 fetch 也不许调）。
//   B. live 档打到片段拼装后的路由，请求体键集与契约逐键相等（多一个键就是越权面）。
//   C. 失败纪律：4xx 原样抛（不回落、不留 note），其它失败留 `data-fallback:mock:<code>`
//      再回落同名桩。
//   D. 校验先于请求：topK / node 不合规时 fetch 0 次。
// 另加一条静态判据：src/** 里不许出现连续的后端路由字面量（产物安全门的源码侧防线）。
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseConfig } from '../src/config'
import { createDataPlane, createScenarioContext, dataRoute, type FetchLike } from '../src/llm/provider'
import {
  assertKgNode,
  assertTopK,
  STUB_DATASETS,
  type DbQueryInput,
  type DbQueryOutput,
  type KgNeighborsInput,
  type KgNeighborsOutput,
  type RetrieveInput,
  type RetrieveOutput,
} from '../src/runtime/mock'
import { validate, type Ev } from '../src/runtime/schema'

const mockConfig = parseConfig({ provider: 'mock' })
const liveConfig = parseConfig({ provider: 'live' })

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** 记录「url + 方法 + 请求体」的桩：路由与请求体都断言到字节级，不只看结果。 */
interface Call {
  url: string
  method: string | undefined
  body: unknown
}

function stubFetch(handler: (url: string, init: RequestInit | undefined) => Promise<Response>) {
  const calls: Call[] = []
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url,
      method: init?.method,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    })
    return handler(url, init)
  }
  return { fetchImpl, calls }
}

/** 只数调用次数的桩（mock 档「零网络」用）。 */
function countingFetch() {
  const calls: string[] = []
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url)
    return json({})
  }
  return { fetchImpl, calls }
}

/** 事件的 schema 校验：补 run.start / run.end 再交给 validate。 */
function schemaFails(events: Ev[]): string[] {
  return validate({
    runId: 1,
    terminatedBy: 'completed',
    events: [{ type: 'run.start', runId: 1 }, ...events, { type: 'run.end', terminatedBy: 'completed' }],
  })
}

/** ctx 上的数据面三键（createScenarioContext 返回 Record，测试里按契约取形）。 */
interface DataPlaneCtx {
  retrieve(input: RetrieveInput): Promise<RetrieveOutput>
  db: { query(input: DbQueryInput): Promise<DbQueryOutput> }
  kg: { neighbors(input: KgNeighborsInput): Promise<KgNeighborsOutput> }
}

const planeOf = (ctx: Record<string, unknown>) => ctx as unknown as DataPlaneCtx

// ── A · mock 档：确定性桩 ────────────────────────────────────────────────────

describe('mock 档：数据面是确定性桩，零网络', () => {
  it('retrieve 默认 topK=5 命中 ≥3 条，文本以 [stub] <dataset>: 开头，两次调用深度相等', async () => {
    const { fetchImpl, calls } = countingFetch()
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig, { fetchImpl }))

    const a = await ctx.retrieve({ dataset: 'contract-review', query: '违约金 上限' })
    const b = await ctx.retrieve({ dataset: 'contract-review', query: '违约金 上限' })

    expect(a.chunks.length).toBeGreaterThanOrEqual(3)
    expect(a.chunks.length).toBe(5) // 缺省 topK=5
    for (const chunk of a.chunks) {
      expect(chunk.text.startsWith('[stub] contract-review: ')).toBe(true)
      expect(Number.isInteger(chunk.docId)).toBe(true)
      expect(Number.isInteger(chunk.chunkNo)).toBe(true)
      expect(typeof chunk.score).toBe('number')
    }
    // 分数递减（页面按它排序/卡阈值，桩必须给出稳定序）
    const scores = a.chunks.map((c) => c.score)
    expect([...scores].sort((x, y) => y - x)).toEqual(scores)
    // 纯函数：同入参两次深度相等；且 query 只做回声
    expect(b).toEqual(a)
    expect(a.query).toBe('违约金 上限')
    expect(a.dataset).toBe('contract-review')
    // 零网络：给了 fetch 也一次都不许调
    expect(calls).toEqual([])
  })

  it('4 个数据集都有种子，topK=1 只回第一条', async () => {
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig))
    for (const dataset of STUB_DATASETS) {
      const out = await ctx.retrieve({ dataset, query: 'q', topK: 1 })
      expect(out.dataset).toBe(dataset)
      expect(out.chunks).toHaveLength(1)
      expect(out.chunks[0].text.startsWith(`[stub] ${dataset}: `)).toBe(true)
    }
    // 缺省 topK=5 吃满块池：每一块的 score 都必须是 number（种子加长时不许掉出分数阶梯 → undefined）
    for (const dataset of STUB_DATASETS) {
      const out = await ctx.retrieve({ dataset, query: 'q' })
      expect(out.chunks.length).toBeGreaterThanOrEqual(3)
      for (const chunk of out.chunks) expect(typeof chunk.score).toBe('number')
    }
  })

  it('db.query(dataset-stats) 返回 4 行，统计与种子一致', async () => {
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig))
    const out = await ctx.db.query({ queryId: 'dataset-stats' })

    expect(out.queryId).toBe('dataset-stats')
    expect(Object.keys(out.rows)).toHaveLength(4)
    expect(out.rows.map((r) => r.dataset)).toEqual([...STUB_DATASETS])
    for (const row of out.rows) {
      expect(Object.keys(row).sort()).toEqual(['chars', 'chunks', 'dataset', 'docs', 'embedded'])
      expect(row.docs).toBeGreaterThanOrEqual(3)
      expect(row.chunks).toBeGreaterThanOrEqual(3)
      // 桩里每块都已向量化：embedded 与 chunks 同步，不另编一组数
      expect(row.embedded).toBe(row.chunks)
    }
    // 两次调用深度相等（没有 Date.now / random）
    expect(await ctx.db.query({ queryId: 'dataset-stats' })).toEqual(out)
  })

  it('db.query(documents-by-dataset / chunks-by-doc / recent-ingest-jobs) 形状合规且不编造', async () => {
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig))

    const docs = await ctx.db.query({ queryId: 'documents-by-dataset', params: { dataset: 'samples' } })
    expect(docs.rows.length).toBeGreaterThanOrEqual(3)
    for (const row of docs.rows) {
      expect(Object.keys(row).sort()).toEqual(['chars', 'chunk_count', 'dataset', 'ext', 'id', 'title'])
      expect(row.dataset).toBe('samples')
    }

    const known = await ctx.db.query({ queryId: 'chunks-by-doc', params: { docId: 1 } })
    expect(known.rows.length).toBeGreaterThanOrEqual(1)
    for (const row of known.rows) {
      expect(Object.keys(row).sort()).toEqual(['chars', 'chunk_id', 'chunk_no', 'text'])
      expect(String(row.text)).toContain('[stub] ')
    }
    // 未知 docId = 查无结果：空 rows，绝不给假数据
    expect(await ctx.db.query({ queryId: 'chunks-by-doc', params: { docId: 9999 } })).toEqual({
      queryId: 'chunks-by-doc',
      rows: [],
    })

    const jobs = await ctx.db.query({ queryId: 'recent-ingest-jobs' })
    expect(jobs.rows.length).toBeGreaterThanOrEqual(1)
    for (const row of jobs.rows) {
      expect(Object.keys(row).sort()).toEqual(['chunks', 'dataset', 'id', 'started_at', 'state'])
      expect(String(row.started_at)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    }
  })

  it('kg.neighbors 返回空图（服务端 kg_node 是空表，桩绝不编造节点）', async () => {
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig))
    const out = await ctx.kg.neighbors({ dataset: 'samples', node: '1' })
    expect(out).toEqual({ dataset: 'samples', node: '1', nodes: [] })
    expect(Object.keys(out).sort()).toEqual(['dataset', 'node', 'nodes'])
  })
})

// ── B · live 档：路由与请求体 ───────────────────────────────────────────────

describe('live 档：三键打到正确路由，请求体键集恰好合规', () => {
  it('retrieve → POST dataRoute("retrieve")，body 恰为 {query,k,dataset}', async () => {
    const stub = stubFetch(async () =>
      json({
        chunks: [
          { chunkId: 101, docId: 1, dataset: 'contract-review', title: 't', chunkNo: 1, chars: 20, text: '条款正文', score: 0.93 },
        ],
      }),
    )
    const events: Ev[] = []
    const plane = createDataPlane(liveConfig, { emit: (e) => events.push(e), fetchImpl: stub.fetchImpl })

    const out = await plane.retrieve({ dataset: 'contract-review', query: '违约金', topK: 3 })

    expect(stub.calls).toHaveLength(1)
    expect(stub.calls[0].url).toBe(dataRoute('retrieve'))
    expect(stub.calls[0].method).toBe('POST')
    const body = stub.calls[0].body as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['dataset', 'k', 'query']) // 服务端字段是 k，不是 topK
    expect(body).toEqual({ query: '违约金', k: 3, dataset: 'contract-review' })
    // 投影只留契约字段（chunkId/title/chars 等服务端字段不外泄）
    expect(out).toEqual({
      dataset: 'contract-review',
      query: '违约金',
      chunks: [{ docId: 1, chunkNo: 1, text: '条款正文', score: 0.93 }],
    })
    expect(events).toEqual([]) // 成功路径不留任何 note
  })

  it('retrieve 缺省 topK 时 body.k = 5', async () => {
    const stub = stubFetch(async () => json({ chunks: [] }))
    const plane = createDataPlane(liveConfig, { emit: () => {}, fetchImpl: stub.fetchImpl })
    await plane.retrieve({ dataset: 'samples', query: 'q' })
    expect((stub.calls[0].body as Record<string, unknown>).k).toBe(5)
  })

  it('db.query → POST dataRoute("db")，body 只有 queryId/params（客户端不发 SQL）', async () => {
    const stub = stubFetch(async () => json({ rows: [{ dataset: 'samples', docs: 3 }], rowCount: 1, tookMs: 2 }))
    const plane = createDataPlane(liveConfig, { emit: () => {}, fetchImpl: stub.fetchImpl })

    const out = await plane.db.query({ queryId: 'dataset-stats' })

    expect(stub.calls[0].url).toBe(dataRoute('db'))
    expect(stub.calls[0].method).toBe('POST')
    expect(Object.keys(stub.calls[0].body as Record<string, unknown>).sort()).toEqual(['params', 'queryId'])
    expect(stub.calls[0].body).toEqual({ queryId: 'dataset-stats', params: {} })
    // 只留 {queryId, rows}：rowCount / tookMs 不进契约
    expect(out).toEqual({ queryId: 'dataset-stats', rows: [{ dataset: 'samples', docs: 3 }] })
    expect(JSON.stringify(stub.calls[0].body)).not.toMatch(/select|sql/i)
  })

  it('kg.neighbors → GET dataRoute("kg")?nodeId=…&depth=1，节点按 dataset 过滤', async () => {
    const stub = stubFetch(async () =>
      json({
        nodes: [
          { id: 1, dataset: 'samples', nodeKey: 'k1', label: '样机 A', kind: 'product' },
          { id: 7, dataset: 'procurement', nodeKey: 'k7', label: '供应商 A', kind: 'vendor' },
          { id: 9, dataset: 'samples', nodeKey: 'k9', kind: 'part' },
        ],
        edges: [],
      }),
    )
    const plane = createDataPlane(liveConfig, { emit: () => {}, fetchImpl: stub.fetchImpl })

    const out = await plane.kg.neighbors({ dataset: 'samples', node: '1' })

    expect(stub.calls[0].url).toBe(`${dataRoute('kg')}?nodeId=1&depth=1`)
    expect(stub.calls[0].method).toBe('GET')
    expect(out).toEqual({
      dataset: 'samples',
      node: '1',
      // 跨数据集节点被过滤；id 统一成字符串；无 label 时就是 undefined（不编一个名字）
      nodes: [{ id: '1', label: '样机 A' }, { id: '9', label: undefined }],
    })
  })
})

// ── C · 失败纪律：4xx 原样抛，其它回落 + note ───────────────────────────────

describe('live 档失败纪律', () => {
  it('403 dataset-not-allowed 原样抛出：不回落桩、事件流里没有任何 note', async () => {
    const stub = stubFetch(async () => json({ error: 'dataset-not-allowed' }, 403))
    const events: Ev[] = []
    const plane = createDataPlane(liveConfig, { emit: (e) => events.push(e), fetchImpl: stub.fetchImpl })

    await expect(plane.retrieve({ dataset: 'nope', query: 'q' })).rejects.toThrow('dataset-not-allowed: nope')
    // 没有回落痕迹（回落会给 note），也没有「返回了桩数据」这回事
    expect(events).toEqual([])
    expect(stub.calls).toHaveLength(1)
  })

  it('400 / 404 同样原样抛：detail 取 dataset、node 或 queryId', async () => {
    const datasetStub = stubFetch(async () => json({ error: 'bad-params' }, 400))
    await expect(
      createDataPlane(liveConfig, { emit: () => {}, fetchImpl: datasetStub.fetchImpl }).db.query({
        queryId: 'chunks-by-doc',
        params: { docId: 0 },
      }),
    ).rejects.toThrow('bad-params: chunks-by-doc') // 无 params.dataset 时用 queryId 定位

    const unknown = stubFetch(async () => json({ error: 'unknown-query' }, 404))
    await expect(
      createDataPlane(liveConfig, { emit: () => {}, fetchImpl: unknown.fetchImpl }).db.query({ queryId: 'nope' }),
    ).rejects.toThrow('unknown-query: nope')

    const nodeStub = stubFetch(async () => json({ error: 'bad-params' }, 400))
    await expect(
      createDataPlane(liveConfig, { emit: () => {}, fetchImpl: nodeStub.fetchImpl }).kg.neighbors({
        dataset: 'samples',
        node: '3',
      }),
    ).rejects.toThrow('bad-params: 3')
  })

  it('400 没有 error 字段时用 http-<status> 当码', async () => {
    const stub = stubFetch(async () => new Response('nope', { status: 400 }))
    await expect(
      createDataPlane(liveConfig, { emit: () => {}, fetchImpl: stub.fetchImpl }).retrieve({ dataset: 'samples', query: 'q' }),
    ).rejects.toThrow('http-400: samples')
  })

  const fallbackCases: Array<[string, () => Promise<Response>, string]> = [
    ['500', async () => new Response('boom', { status: 500 }), 'data-fallback:mock:http-500'],
    ['非 JSON 应答', async () => new Response('<html>oops</html>', { status: 200 }), 'data-fallback:mock:bad-response'],
    ['形状不对（chunks 不是数组）', async () => json({ chunks: 'nope' }), 'data-fallback:mock:bad-response'],
    [
      '网络错',
      async () => {
        throw new TypeError('fetch failed')
      },
      'data-fallback:mock:network',
    ],
    [
      '超时',
      async () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
      'data-fallback:mock:timeout',
    ],
  ]

  for (const [name, handler, expected] of fallbackCases) {
    it(`${name}：留 ${expected} 并回落同一份桩数据`, async () => {
      const stub = stubFetch(handler)
      const events: Ev[] = []
      const plane = createDataPlane(liveConfig, { emit: (e) => events.push(e), fetchImpl: stub.fetchImpl })

      const out = await plane.retrieve({ dataset: 'procurement', query: '报价', topK: 2 })
      const notes = events.filter((e) => e.type === 'note').map((e) => String(e.text))
      expect(notes).toContain(expected)
      expect(schemaFails(events)).toEqual([]) // 没有新事件类型，note 闭集照旧

      // 回落值必须与 mock 档逐字节一致（同一份实现，不是另一套逻辑）
      const mockOut = await planeOf(createScenarioContext(() => {}, undefined, mockConfig)).retrieve({
        dataset: 'procurement',
        query: '报价',
        topK: 2,
      })
      expect(out).toEqual(mockOut)
    })
  }

  it('db / kg 的回落同样走桩并留痕', async () => {
    const dbEvents: Ev[] = []
    const dbPlane = createDataPlane(liveConfig, {
      emit: (e) => dbEvents.push(e),
      fetchImpl: stubFetch(async () => new Response('boom', { status: 502 })).fetchImpl,
    })
    const dbOut = await dbPlane.db.query({ queryId: 'dataset-stats' })
    expect(dbOut.rows).toHaveLength(4)
    expect(dbEvents.map((e) => String(e.text))).toContain('data-fallback:mock:http-502')

    const kgEvents: Ev[] = []
    const kgPlane = createDataPlane(liveConfig, {
      emit: (e) => kgEvents.push(e),
      fetchImpl: stubFetch(async () => {
        throw new TypeError('fetch failed')
      }).fetchImpl,
    })
    expect(await kgPlane.kg.neighbors({ dataset: 'samples', node: '1' })).toEqual({
      dataset: 'samples',
      node: '1',
      nodes: [],
    })
    expect(kgEvents.map((e) => String(e.text))).toContain('data-fallback:mock:network')
  })
})

// ── D · 形状：ctx 键集与返回值键集，mock / live 完全一致 ────────────────────

describe('ctx 形状：mock 与 live 同键同形', () => {
  const liveStub = stubFetch(async (url) => {
    if (url.startsWith(dataRoute('retrieve'))) {
      return json({
        chunks: [{ chunkId: 1, docId: 2, dataset: 'samples', title: 't', chunkNo: 1, chars: 3, text: 'x', score: 0.9 }],
      })
    }
    if (url === dataRoute('db')) return json({ rows: [{ dataset: 'samples' }], rowCount: 1, tookMs: 1 })
    if (url.startsWith(dataRoute('kg'))) return json({ nodes: [], edges: [] })
    return json({}, 404)
  })

  it('Object.keys 两侧逐项相等，且含 retrieve / db / kg（llm 之后与 memory 之后的位置不变）', async () => {
    const mockCtx = createScenarioContext(() => {}, undefined, mockConfig)
    const liveCtx = createScenarioContext(() => {}, undefined, liveConfig, { fetchImpl: liveStub.fetchImpl })

    expect(Object.keys(mockCtx)).toEqual(Object.keys(liveCtx))
    for (const key of ['emit', 'llm', 'expect', 'tool', 'human', 'memory', 'retrieve', 'db', 'kg']) {
      expect(Object.keys(mockCtx)).toContain(key)
    }
    // 数据面三键追加在 memory 之后（既有六键顺序不动）
    expect(Object.keys(mockCtx).slice(0, 6)).toEqual(['emit', 'llm', 'expect', 'tool', 'human', 'memory'])
    expect(Object.keys(mockCtx).slice(6)).toEqual(['retrieve', 'db', 'kg'])
  })

  it('mock 的 emit 仍是薄包装（不带 record 通道）', () => {
    const ctx = createScenarioContext(() => {}, undefined, mockConfig)
    expect((ctx.emit as { record?: unknown }).record).toBeUndefined()
  })

  it('三键返回值键集：mock 与 live 相同', async () => {
    const mockCtx = planeOf(createScenarioContext(() => {}, undefined, mockConfig))
    const liveCtx = planeOf(createScenarioContext(() => {}, undefined, liveConfig, { fetchImpl: liveStub.fetchImpl }))

    const keysOf = (value: object) => Object.keys(value).sort()

    const [mRetrieve, lRetrieve] = await Promise.all([
      mockCtx.retrieve({ dataset: 'samples', query: 'q' }),
      liveCtx.retrieve({ dataset: 'samples', query: 'q' }),
    ])
    expect(keysOf(mRetrieve)).toEqual(['chunks', 'dataset', 'query'])
    expect(keysOf(lRetrieve)).toEqual(keysOf(mRetrieve))
    expect(keysOf(mRetrieve.chunks[0])).toEqual(keysOf(lRetrieve.chunks[0]))

    const [mDb, lDb] = await Promise.all([
      mockCtx.db.query({ queryId: 'dataset-stats' }),
      liveCtx.db.query({ queryId: 'dataset-stats' }),
    ])
    expect(keysOf(mDb)).toEqual(['queryId', 'rows'])
    expect(keysOf(lDb)).toEqual(keysOf(mDb))

    const [mKg, lKg] = await Promise.all([
      mockCtx.kg.neighbors({ dataset: 'samples', node: '1' }),
      liveCtx.kg.neighbors({ dataset: 'samples', node: '1' }),
    ])
    expect(keysOf(mKg)).toEqual(['dataset', 'node', 'nodes'])
    expect(keysOf(lKg)).toEqual(keysOf(mKg))
  })
})

// ── E · 注入式失败：校验先于请求 ────────────────────────────────────────────

describe('注入式失败：校验发生在任何 fetch 之前', () => {
  it('assertTopK / assertKgNode 的错误码与边界', () => {
    expect(assertTopK(undefined)).toBe(5)
    expect(assertTopK(1)).toBe(1)
    expect(() => assertTopK(0)).toThrow('retrieve-topK-invalid: 0')
    expect(() => assertTopK(2.5)).toThrow('retrieve-topK-invalid: 2.5')
    expect(() => assertTopK(6)).toThrow('retrieve-topK-over-max: 6')
    expect(assertKgNode('1')).toBe('1')
    expect(() => assertKgNode('0')).toThrow('kg-node-invalid: 0')
    expect(() => assertKgNode('abc')).toThrow('kg-node-invalid: abc')
    expect(() => assertKgNode('1.5')).toThrow('kg-node-invalid: 1.5')
  })

  it('topK=6：mock 档 reject 且 fetch 0 次', async () => {
    const { fetchImpl, calls } = countingFetch()
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig, { fetchImpl }))
    await expect(ctx.retrieve({ dataset: 'samples', query: 'q', topK: 6 })).rejects.toThrow('retrieve-topK-over-max: 6')
    expect(calls).toEqual([])
  })

  it('topK=6：live 档 reject 且 fetch 0 次（不许悄悄 clamp 成 5）', async () => {
    const stub = stubFetch(async () => json({ chunks: [] }))
    const events: Ev[] = []
    const plane = createDataPlane(liveConfig, { emit: (e) => events.push(e), fetchImpl: stub.fetchImpl })
    await expect(plane.retrieve({ dataset: 'samples', query: 'q', topK: 6 })).rejects.toThrow(
      'retrieve-topK-over-max: 6',
    )
    expect(stub.calls).toEqual([])
    expect(events).toEqual([]) // 参数错误不是 live 故障，不写回落 note
  })

  it('kg node 非法：mock 与 live 都不发请求，同码 kg-node-invalid', async () => {
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig))
    await expect(ctx.kg.neighbors({ dataset: 'samples', node: 'x' })).rejects.toThrow('kg-node-invalid: x')

    const stub = stubFetch(async () => json({ nodes: [], edges: [] }))
    const plane = createDataPlane(liveConfig, { emit: () => {}, fetchImpl: stub.fetchImpl })
    await expect(plane.kg.neighbors({ dataset: 'samples', node: 'x' })).rejects.toThrow('kg-node-invalid: x')
    expect(stub.calls).toEqual([])
  })

  it('未知 dataset：mock 直接拒；live 由服务端 403 拒，消息同形', async () => {
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig))
    await expect(ctx.retrieve({ dataset: 'nope', query: 'q' })).rejects.toThrow('dataset-not-allowed: nope')

    const stub = stubFetch(async () => json({ error: 'dataset-not-allowed' }, 403))
    const plane = createDataPlane(liveConfig, { emit: () => {}, fetchImpl: stub.fetchImpl })
    await expect(plane.retrieve({ dataset: 'nope', query: 'q' })).rejects.toThrow('dataset-not-allowed: nope')
  })

  it('未知 queryId 与未注册参数：stub 与 live 的错误码同族', async () => {
    const ctx = planeOf(createScenarioContext(() => {}, undefined, mockConfig))
    await expect(ctx.db.query({ queryId: 'nope' })).rejects.toThrow('unknown-query: nope')
    await expect(ctx.db.query({ queryId: 'chunks-by-doc', params: { docId: 0 } })).rejects.toThrow('bad-params: docId')
    await expect(ctx.db.query({ queryId: 'documents-by-dataset', params: {} })).rejects.toThrow('bad-params: dataset')
    await expect(ctx.db.query({ queryId: 'documents-by-dataset', params: { dataset: 'nope' } })).rejects.toThrow(
      'dataset-not-allowed: nope',
    )
    // 多给一个键 = 服务端 400（queries.mjs:74-77）；桩必须同判，否则键名写错时 mock 绿、live 红。
    await expect(
      ctx.db.query({ queryId: 'documents-by-dataset', params: { dataset: 'samples', docid: 1 } }),
    ).rejects.toThrow('bad-params: docid')
    await expect(ctx.db.query({ queryId: 'dataset-stats', params: { limit: 5 } })).rejects.toThrow('bad-params: limit')
    // 可选 limit 显式给了但不合规 → 也是 bad-params（不静默改成 20）
    await expect(ctx.db.query({ queryId: 'recent-ingest-jobs', params: { limit: 'abc' } })).rejects.toThrow(
      'bad-params: limit',
    )
    // 合规 limit 生效（与服务端 LIMIT 语义一致）
    const limited = await ctx.db.query({ queryId: 'documents-by-dataset', params: { dataset: 'samples', limit: 1 } })
    expect(limited.rows).toHaveLength(1)
  })
})

// ── F · 静态判据：src/** 不出现连续的后端路由字面量 ────────────────────────

const SRC = resolve(import.meta.dirname, '..', 'src')
/** 路由字面量在断言里也拆开写（与 tests/llm-artifact-safety.test.ts 同一手法）。 */
const api = (...parts: string[]) => ['', 'api', ...parts].join('/')
const FORBIDDEN_ROUTES = ['retrieve', 'db', 'kg'].map((part) => api(part))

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

describe('静态判据：客户端源码里没有连续的后端路由字面量', () => {
  it('src/** 的 .ts/.vue 零命中（注释也算）', () => {
    const files = walkFiles(SRC).filter((f) => /\.(ts|vue)$/.test(f))
    expect(files.length).toBeGreaterThan(0)
    const offenders = files.filter((file) => {
      const text = readFileSync(file, 'utf8')
      return FORBIDDEN_ROUTES.some((route) => text.includes(route))
    })
    expect(offenders.map((f) => relative(SRC, f)), '客户端源码里出现了后端路由字面量').toEqual([])
  })

  it('扫描串自施：3 组各自都能在拼出来的样本里命中（门没空转）', () => {
    expect(FORBIDDEN_ROUTES).toHaveLength(3)
    for (const route of FORBIDDEN_ROUTES) {
      expect(`const url = '${route}'`.includes(route)).toBe(true)
    }
  })
})