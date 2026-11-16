// 默认 provider：确定性、零成本、离线。
// 关键词分支只是兜底——每页必须自带 fixture 表（见 scenarios/*/fixtures.ts），
// 否则 20 页的绿会全来自同一个 fallback，跟页面代码无关。
import type { Emit } from './schema'
import { promptHash } from './hash'

export interface Fixture {
  // 该页专属的模型桩：prompt → 输出。缺省才落到全局兜底。
  llm?: (prompt: string) => string
  // HITL 页的「人工通道」桩：mock 档没有真人，审批决定由 fixture 给出。
  // 它不走 llm.call —— 审批花的是人时，不是模型调用（成本口径不能混装）。
  human?: (question: string) => boolean
  // 教学用的「模拟延迟」标注（ms）：只进事件流，不真的 sleep —— 保持确定性。
  // 字段名就叫 simulated，别让页面把它读成实测值。
  simulatedLatencyMs?: number
  // 同任务单次直调的字符基线（catalog §7.6）：有它才有 premiumRatio（该不该用这个模式）。
  // 由 fixture 声明、确定性可快照，不来自实时测量 —— 没有这一项时页面只能显示 stepRatio。
  oneshot?: { promptChars: number; outputChars: number }
}

/**
 * 教学断言（`ctx.expect`）失败时的处理方式（v6 C4-fix）。
 *
 *   strict: true（mock 档，默认）= 断言失败即抛错终止整页。
 *     这是改动前的行为，必须逐字节保留：快照、门 2b（ok/fail 精确金值）、
 *     fail-fixtures 的 mechanism 证据全都建立在「坏档真的 error」上。
 *   strict: false（live 档）= 断言失败降级成 `note{text:'live-drift: …'}`，流程继续收尾。
 *     真实模型的输出本来就不会与 fixture 的固定输出逐字相同（实测扩写 324 字符，
 *     固定 fixture 是 8 字符），拿固定输出当判据就会把**正常的 live 运行**判成 error。
 */
export interface ContextOptions {
  strict?: boolean
}

/** live 档降级事件的文本前缀：页面按它一眼认出「哪里与 fixture 的预期不同」。 */
export const LIVE_DRIFT_PREFIX = 'live-drift: '

// 兜底被用到 = 该页 fixture 没命中。以事件形式暴露，测试断言事件而不是猜文案。
export const FALLBACK_MARKER = 'fallback:used'

export function mockLlm(prompt: string): string {
  if (prompt.includes('列出')) return '导入\n方法\n结论'
  const m = prompt.match(/^扩写：(.+)$/)
  if (m) return `${m[1]}——要点说明`
  return `回应：${prompt.slice(0, 20)}`
}

export function mockTool(name: string, args: Record<string, unknown>): string {
  return `[${name}] ${JSON.stringify(args)}`
}

/**
 * mock 档的「答案」：fixture 命中就用它，没命中才落兜底，并留下 FALLBACK_MARKER。
 * 单独导出是因为 live 档回落时要用**同一份**兜底口径（fixture 优先、缺档才落关键词桩）：
 * 回落的答案与 mock 档不一致，页面就会在 live/mock 之间给出两份语义不同的输出。
 */
export function mockAnswer(emit: Emit, fixture: Fixture, prompt: string): string {
  const call = fixture.llm
  if (call) return call(prompt)
  emit({ type: 'note', text: FALLBACK_MARKER })
  return mockLlm(prompt)
}

/**
 * mock 档的 llm 实现。provider 的 mock 分支与 live 回落都复用它 ——
 * 三处各写一份事件流就会漂移（快照门只钉得住其中一条）。
 *
 * 消息域（v6 C2a）：provider 是唯一知道「请求文本 / 回复文本」的一方，所以由它把消息
 * 交给 runtime 的 record 通道（`emit.record`）落库。这条通道不占用户步数；
 * 直接拿裸 emit 调本函数的测试（例如只验注入物的探针页）没有 record，消息就不落库 ——
 * 这是有意的：消息域只属于真跑过的 provider 路径，不靠页面自述。
 *
 * 单次 llm 调用 = 一次单轮请求：先落 user（请求文本），再落 assistant（回复文本），
 * 这样「assistant 消息 ⇔ llm.call」双向都是一对一（抛异常的调用没有回复，也就没有 assistant 消息）。
 */
export function createMockLlm(emit: Emit, fixture: Fixture = {}) {
  const record = emit.record ?? (() => {})
  return async (prompt: string) => {
    // U11：promptChars 只到「等长」，等长异文/同长重排都会被当成同一次调用；
    // promptHash 是输入内容的标识，proxy 复放时按它对齐（形态见 src/runtime/hash.ts）。
    emit({ type: 'llm.call', model: 'mock', promptChars: prompt.length, promptHash: promptHash(prompt) })
    record({ role: 'user', content: prompt })
    const out = mockAnswer(emit, fixture, prompt)
    record({ role: 'assistant', content: out })
    // cost_measured: mock 阶段一律 false —— 页面不许出现具体倍数（PM 的条件）
    emit({ type: 'llm.result', model: 'mock', outputChars: out.length, cost_measured: false })
    if (fixture.simulatedLatencyMs) emit({ type: 'note', text: `simulated-latency=${fixture.simulatedLatencyMs}ms` })
    return out
  }
}

// ── 数据面（ctx.retrieve / ctx.db / ctx.kg）─────────────────────────────────
//
// 三个键与 live 档**同名同形**：页面只认 `ctx.retrieve / ctx.db / ctx.kg`，不区分背后是桩还是
// 真服务（档位判断留在 provider 层，页面上不出现 `if (provider === 'mock')` 这种分支）。
//
// 桩的自我声明（重要，别让页面把桩当检索器）：
//   · retrieve 的 `query` 只做回声，**不做任何语义匹配 / 打分 / 改写** —— 真打分要向量库；
//     分数是固定常数（SCORE_LADDER），作用只是让页面的排序与阈值分支有稳定输入。
//   · kg 邻域图在服务端就是空表，这里也必须是空数组：**绝不编造节点**。桩里冒出 live
//     永远不会出现的图，就是给页面递假证据。
//   · 一切数值/文本都是纯函数产物，不用 Math.random / Date.now：同入参两次调用深度相等，
//     快照与门 2b 的金值才钉得住。

/** 数据面契约的形状（mock 与 live 共用一份，键名一个都不许差）。 */
export interface RetrieveInput {
  dataset: string
  query: string
  topK?: number
}

export interface RetrievedChunk {
  docId: number
  chunkNo: number
  text: string
  score: number
}

export interface RetrieveOutput {
  dataset: string
  query: string
  chunks: RetrievedChunk[]
}

export interface DbQueryInput {
  queryId: string
  params?: Record<string, string | number>
}

export interface DbQueryOutput {
  queryId: string
  // 行形状由命名查询决定（服务端原样返回），客户端不改写、不猜字段。
  rows: Array<Record<string, unknown>>
}

export interface KgNeighborsInput {
  dataset: string
  node: string
}

export interface KgNeighborsOutput {
  dataset: string
  node: string
  nodes: Array<{ id: string; label?: string }>
}

export interface DataPlane {
  retrieve(input: RetrieveInput): Promise<RetrieveOutput>
  db: { query(input: DbQueryInput): Promise<DbQueryOutput> }
  kg: { neighbors(input: KgNeighborsInput): Promise<KgNeighborsOutput> }
}

/** 服务端 v_dataset_stats 当前就是这 4 个数据集（数据集白名单的唯一真源在服务端视图）。 */
export const STUB_DATASETS = ['contract-review', 'customer-complaints', 'procurement', 'samples'] as const
export type StubDataset = (typeof STUB_DATASETS)[number]

export const DEFAULT_TOP_K = 5
/** 桩的块池上限，同时是 topK 的合同上限：超过不 clamp，直接报错（K8 要拿它做注入式失败档）。 */
export const MAX_TOP_K = 5

/**
 * topK 校验（mock 与 live 共用的唯一实现）。
 *
 * 缺省 → 5；非整数或 <1 → `retrieve-topK-invalid: <v>`；>5 → `retrieve-topK-over-max: <v>`。
 * **绝不静默 clamp**：把 6 悄悄改成 5，页面看到的「k 被我限制了」这件事就消失了，
 * 注入式失败档也无从断言。抛错必须发生在任何 fetch 之前（调用点先验后请求）。
 */
export function assertTopK(topK: unknown): number {
  if (topK === undefined) return DEFAULT_TOP_K
  if (typeof topK !== 'number' || !Number.isInteger(topK) || topK < 1) {
    throw new Error('retrieve-topK-invalid: ' + String(topK))
  }
  if (topK > MAX_TOP_K) throw new Error('retrieve-topK-over-max: ' + String(topK))
  return topK
}

/** 图节点 id 必须是正整数字符串（服务端 bigint 主键）；非正整数 → `kg-node-invalid`，不发请求。 */
export function assertKgNode(node: unknown): string {
  if (typeof node !== 'string' || !/^\d+$/.test(node) || Number(node) < 1) {
    throw new Error('kg-node-invalid: ' + String(node))
  }
  return node
}

function isStubDataset(dataset: unknown): dataset is StubDataset {
  return typeof dataset === 'string' && (STUB_DATASETS as readonly string[]).includes(dataset)
}

/** 分数只用于给页面一个稳定的递减序列（0.91 > 0.87 > 0.83 …），不代表任何相似度计算。 */
const SCORE_LADDER = [0.91, 0.87, 0.83, 0.79, 0.75, 0.71] as const

/** 种子文档：每个数据集 3 篇，每篇 2 块 —— 块池 6 条，够 topK 上限（5）吃的。 */
interface StubDocSeed {
  dataset: StubDataset
  title: string
  ext: string
  /** 只存正文；`[stub] <dataset>: ` 前缀由构建器统一加，杜绝哪条漏了前缀。 */
  chunks: readonly [string, string]
}

const STUB_DOC_SEEDS: readonly StubDocSeed[] = [
  // contract-review · 合同条款
  {
    dataset: 'contract-review',
    title: '主服务合同（2026 框架协议）',
    ext: 'docx',
    chunks: [
      '第 3.2 条 服务费按月结算，逾期付款按日万分之五计收违约金。',
      '第 7.1 条 任何一方提前 60 日书面通知可解除本协议，已发生费用不予退还。',
    ],
  },
  {
    dataset: 'contract-review',
    title: '数据处理附件（DPA）',
    ext: 'pdf',
    chunks: [
      '附件二 数据处理者仅在委托目的范围内处理个人信息，不得转委托。',
      '附件三 发生数据泄露应在 24 小时内通知控制者，并提交影响评估。',
    ],
  },
  {
    dataset: 'contract-review',
    title: '补充协议二：SLA 与违约条款',
    ext: 'docx',
    chunks: [
      'SLA 约定月度可用性不低于 99.9%，未达标按当月服务费 10% 减免。',
      '违约金累计上限为合同总金额的 20%，不含直接损失赔偿。',
    ],
  },
  // customer-complaints · 客诉
  {
    dataset: 'customer-complaints',
    title: '客诉单汇总：退款延迟',
    ext: 'xlsx',
    chunks: [
      '工单 2026-0413 客户反映退款到账超 15 个工作日，初判为支付渠道侧延迟。',
      '同类客诉本周共 12 单，集中在电商渠道，已升级至支付组跟进。',
    ],
  },
  {
    dataset: 'customer-complaints',
    title: '客服工单导出：物流破损',
    ext: 'csv',
    chunks: [
      '工单 2026-0398 外箱挤压导致样机面板划伤，客户要求换货。',
      '承运商承认装卸不当，按保价条款赔付 80%。',
    ],
  },
  {
    dataset: 'customer-complaints',
    title: '满意度回访记录 Q3',
    ext: 'docx',
    chunks: [
      '回访 60 位客户，NPS 42，主要扣分项是首次响应时长。',
      '高频建议：希望提供在线进度查询与预计完成时间。',
    ],
  },
  // procurement · 采购
  {
    dataset: 'procurement',
    title: '询价单：服务器整机采购',
    ext: 'xlsx',
    chunks: [
      '询价 2026-IT-017 采购 24 台 2U 服务器，要求 3 年原厂上门服务。',
      '报价截止 2026-11-20，须附原厂授权函与到货周期承诺。',
    ],
  },
  {
    dataset: 'procurement',
    title: '供应商报价对比表',
    ext: 'xlsx',
    chunks: [
      '供应商 A 单价 4.82 万，供应商 B 4.55 万但到货周期长 3 周。',
      '综合评分：A 82 分、B 79 分，B 的付款条件更优。',
    ],
  },
  {
    dataset: 'procurement',
    title: '采购合同：备件年框',
    ext: 'pdf',
    chunks: [
      '年框约定备件折扣 12%，单次起订量 5 件，账期 60 天。',
      '质量条款：到货 7 日内验收，不合格批次整批退换。',
    ],
  },
  // samples · 样本
  {
    dataset: 'samples',
    title: '产品手册（样机 A 版）',
    ext: 'pdf',
    chunks: [
      '样机 A 支持双路 800W 电源，整机功耗峰值 1.2kW。',
      '接口：4×10GbE、2×25GbE，管理口独立带外。',
    ],
  },
  {
    dataset: 'samples',
    title: '测试报告：跌落与振动',
    ext: 'docx',
    chunks: [
      '跌落测试按 ISTA 3A 执行，6 面 3 棱 1 角，外观无结构性损伤。',
      '随机振动 0.5Grms 持续 30 分钟，螺丝预紧力衰减小于 5%。',
    ],
  },
  {
    dataset: 'samples',
    title: '标签规范与包装说明',
    ext: 'md',
    chunks: [
      '标签须含型号、序列号与合规标识，二维码贴于右侧面距底 80mm。',
      '包装使用 EPE 内衬加五层瓦楞，堆码不超过 6 层。',
    ],
  },
]

/** 桩里的文档行（字段对齐 `documents-by-dataset` 的 SELECT 列表）。 */
interface StubDoc {
  id: number
  dataset: StubDataset
  title: string
  ext: string
  chars: number
  chunk_count: number
}

/** 桩里的块行；`chunkId` 只为 `chunks-by-doc` 的行形状服务（docId*100+chunkNo，确定性）。 */
interface StubChunk {
  chunkId: number
  docId: number
  chunkNo: number
  text: string
  score: number
}

/** 一次性把种子摊平成「文档表 + 按数据集的块池」，之后所有桩都只读这张表。 */
function buildStubTables(): { docs: StubDoc[]; chunksByDataset: Map<StubDataset, StubChunk[]> } {
  const docs: StubDoc[] = []
  const chunksByDataset = new Map<StubDataset, StubChunk[]>()
  for (const dataset of STUB_DATASETS) chunksByDataset.set(dataset, [])

  STUB_DOC_SEEDS.forEach((seed, index) => {
    const id = index + 1
    const pool = chunksByDataset.get(seed.dataset) as StubChunk[]
    const texts = seed.chunks.map((body) => `[stub] ${seed.dataset}: ${body}`)
    texts.forEach((text, offset) => {
      pool.push({
        chunkId: id * 100 + offset + 1,
        docId: id,
        chunkNo: offset + 1,
        text,
        // 分数按「该集内块顺序」取阶梯值：同一块的分数在任何调用下都不变。
        // 夹住上界：种子加到第 7 块时不会掉出阶梯变成 undefined（那会让 score 不再是 number，
        // 页面的排序/阈值分支在 mock 档静默坏掉，而 live 档正常 —— 最难查的那类双语义）。
        score: SCORE_LADDER[Math.min(pool.length, SCORE_LADDER.length - 1)],
      })
    })
    docs.push({
      id,
      dataset: seed.dataset,
      title: seed.title,
      ext: seed.ext,
      chars: texts.reduce((sum, text) => sum + text.length, 0),
      chunk_count: texts.length,
    })
  })

  return { docs, chunksByDataset }
}

const STUB = buildStubTables()

/** 确定性摄取作业行（时间戳是固定字符串：桩不许读时钟）。 */
const STUB_INGEST_JOBS: ReadonlyArray<Record<string, unknown>> = [
  { id: 3, dataset: 'contract-review', state: 'done', chunks: 6, started_at: '2026-11-16T00:00:00.000Z' },
  { id: 2, dataset: 'samples', state: 'embedding', chunks: 4, started_at: '2026-11-15T12:00:00.000Z' },
  { id: 1, dataset: 'customer-complaints', state: 'failed', chunks: 0, started_at: '2026-11-14T08:30:00.000Z' },
]

/**
 * 桩检索。**它不是检索器**：返回的是该数据集种子块池的前 k 条原样切片，
 * query 只回显进结果，既不参与排序也不参与打分（真实语义匹配在服务端检索路由）。
 * 何时要换成真检索：页面需要「不同 query 得到不同结果」这类行为时，只能跑 live 档。
 */
export function mockRetrieve(input: RetrieveInput): RetrieveOutput {
  const topK = assertTopK(input.topK)
  const { dataset } = input
  if (!isStubDataset(dataset)) throw new Error('dataset-not-allowed: ' + String(dataset))
  const pool = STUB.chunksByDataset.get(dataset) ?? []
  return {
    dataset,
    query: input.query,
    chunks: pool.slice(0, topK).map((chunk) => ({
      docId: chunk.docId,
      chunkNo: chunk.chunkNo,
      text: chunk.text,
      score: chunk.score,
    })),
  }
}

/** `dataset-stats` 的 4 行：docs/chunks/embedded 全部由种子派生，不另编一组数。 */
function stubDatasetStats(): Array<Record<string, unknown>> {
  return STUB_DATASETS.map((dataset) => {
    const docs = STUB.docs.filter((doc) => doc.dataset === dataset)
    const chunks = STUB.chunksByDataset.get(dataset) ?? []
    return {
      dataset,
      docs: docs.length,
      chunks: chunks.length,
      embedded: chunks.length,
      chars: docs.reduce((sum, doc) => sum + doc.chars, 0),
    }
  })
}

/** 正整数字符串 → number；不合规返回 null（调用点自己决定抛什么码）。 */
function toPositiveInt(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 1 ? value : null
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim())
    return Number.isSafeInteger(n) && n >= 1 ? n : null
  }
  return null
}

/**
 * 每个命名查询允许的参数键（与服务端 `NAMED_QUERIES[*].args` 一一对应，见 server/lib/queries.mjs:16-33）。
 * 它是「多余键 → 400」的判据：客户端只有这一种传参方式，键名错了必须当场红。
 */
const STUB_QUERY_ARGS: Record<string, readonly string[]> = {
  'dataset-stats': [],
  'documents-by-dataset': ['dataset', 'limit'],
  'chunks-by-doc': ['docId'],
  'recent-ingest-jobs': ['limit'],
}

/** 可选 `limit`：缺省 20（服务端 PARAM_DEFAULTS）；显式给了但不合规 → bad-params（不静默改成 20）。 */
function stubLimit(raw: unknown): number {
  if (raw === undefined || raw === null) return 20
  const limit = toPositiveInt(raw)
  if (limit === null) throw new Error('bad-params: limit')
  return limit
}

/**
 * 桩命名查询：只认服务端注册表里的 4 个 queryId，客户端不拼 SQL（服务端也不接受 SQL）。
 * 错误码与服务端同族：未知查询 `unknown-query`、未知数据集 `dataset-not-allowed`、参数不合 `bad-params`。
 */
export function mockDbQuery(input: DbQueryInput): DbQueryOutput {
  const { queryId } = input
  const params = input.params ?? {}

  // 参数白名单：服务端 `lock 里比对 args` —— 多给一个键就是 400 bad-params（queries.mjs:74-77）。
  // 桩也要照做，否则页面把键名写错（docid / datasetId）时 mock 绿、live 红，
  // 属于「同一份页面在两档给出不同结论」的双语义，最难查。
  const allowed = STUB_QUERY_ARGS[queryId]
  if (allowed === undefined) throw new Error('unknown-query: ' + String(queryId))
  for (const name of Object.keys(params)) {
    if (!allowed.includes(name)) throw new Error('bad-params: ' + name)
  }

  if (queryId === 'dataset-stats') return { queryId, rows: stubDatasetStats() }

  if (queryId === 'documents-by-dataset') {
    const raw = params.dataset
    if (typeof raw !== 'string' || raw.trim() === '') throw new Error('bad-params: dataset')
    const dataset = raw.trim()
    if (!isStubDataset(dataset)) throw new Error('dataset-not-allowed: ' + dataset)
    const limit = stubLimit(params.limit)
    const rows = STUB.docs
      .filter((doc) => doc.dataset === dataset)
      .slice(0, limit)
      .map((doc) => ({
        id: doc.id,
        dataset: doc.dataset,
        title: doc.title,
        ext: doc.ext,
        chars: doc.chars,
        chunk_count: doc.chunk_count,
      }))
    return { queryId, rows }
  }

  if (queryId === 'chunks-by-doc') {
    const docId = toPositiveInt(params.docId)
    if (docId === null) throw new Error('bad-params: docId')
    // 文档表里没有这个 id = 查无结果，和真库同义：返回空 rows，绝不编造块。
    const chunks = [...STUB.chunksByDataset.values()].flat().filter((chunk) => chunk.docId === docId)
    return {
      queryId,
      rows: chunks.map((chunk) => ({
        chunk_id: chunk.chunkId,
        chunk_no: chunk.chunkNo,
        chars: chunk.text.length,
        text: chunk.text,
      })),
    }
  }

  if (queryId === 'recent-ingest-jobs') {
    const limit = stubLimit(params.limit)
    return { queryId, rows: STUB_INGEST_JOBS.slice(0, limit).map((row) => ({ ...row })) }
  }

  // 白名单已在入口拦掉未注册 queryId，这里到不了；留着是为了让「漏写一个分支」变成
  // 明确的 unknown-query，而不是返回 undefined（返回值类型也不允许）。
  throw new Error('unknown-query: ' + String(queryId))
}

/**
 * 桩图邻域：服务端 `kg_node` 现在是空表（0 节点 0 边），所以这里也必须空。
 * **不编造节点**——桩里出现的图 live 永远不会给，页面拿它当证据就是假的。
 * dataset 在这里不校验：服务端该路由只认 nodeId/depth，不认 dataset（保持与 live 同形）。
 */
export function mockKgNeighbors(input: KgNeighborsInput): KgNeighborsOutput {
  const node = assertKgNode(input.node)
  return { dataset: input.dataset, node, nodes: [] }
}

/** 三个桩绑成对象：mock 档 ctx 与 live 回落共用这一份（回落另写一遍就会漂移）。 */
export function createMockDataPlane(): DataPlane {
  return {
    retrieve: async (input: RetrieveInput) => mockRetrieve(input),
    db: { query: async (input: DbQueryInput) => mockDbQuery(input) },
    kg: { neighbors: async (input: KgNeighborsInput) => mockKgNeighbors(input) },
  }
}

/**
 * mock provider 的 ctx。`emit` 上可能挂着 runtime 的 record 通道（见我上面那段）；
 * 露给页面的 emit 必须是**不带 record** 的薄包装 —— record 走的是「不占步数」的通道，
 * 露给页面就等于给了一条绕开 maxSteps 的后门（ctx.emit.record 无限落消息）。
 *
 * 第二个参数之后是 provider 派生的行为开关（`strict`）：mock 档缺省就够用，
 * live 档由 provider.ts 传 `{ strict: false }`（见 ContextOptions 的注释）。
 */
export function createMockContext(
  emit: Emit,
  fixture: Fixture = {},
  opts: ContextOptions = {},
): Record<string, unknown> {
  const strict = opts.strict ?? true
  const record = emit.record ?? (() => {})
  const pageEmit = (e: Parameters<Emit>[0]) => emit(e)
  // 记忆是 provider 侧的真实存储：写进去的读得回来（旧实现永远 hit:false，与页 8 的事件语义打架）。
  const store = new Map<string, unknown>()
  let toolCalls = 0
  return {
    emit: pageEmit,
    llm: createMockLlm(emit, fixture),
    /**
     * 教学断言的唯一入口：`cond` 不成立时
     *   strict（mock）→ 抛 `Error('<code>: <detail>')`，与旧代码里手写的 throw 逐字节同形；
     *   live        → 发 `note{text:'live-drift: <code>: <detail>'}` 并返回 false，让页面自己决定怎么收尾。
     * 返回布尔值是为了让调用点能写成 `if (!ctx.expect(...)) return`（不谎称「检查通过」）。
     *
     * 只有**页面自己声明的教学断言**能走这里。语法错误 / 网络错误 / 未捕获的 TypeError
     * 根本不经过 ctx.expect，所以 live 档也照样是 error —— 降级不是「吞异常」。
     */
    expect(cond: boolean, code: string, detail?: string): boolean {
      if (cond) return true
      const message = detail ? `${code}: ${detail}` : code
      if (strict) throw new Error(message)
      emit({ type: 'note', text: `${LIVE_DRIFT_PREFIX}${message}` })
      return false
    },
    tool: async (name: string, args: Record<string, unknown>) => {
      emit({ type: 'tool.call', tool: name, argsShape: Object.keys(args).sort().join(',') })
      const out = mockTool(name, args)
      // tool 消息靠 tool_call_id 指回调用；mock 里没有模型侧 tool_calls，id 只需在本次 run 内唯一。
      toolCalls += 1
      record({ role: 'tool', name, tool_call_id: `tool-${toolCalls}`, content: out })
      emit({ type: 'tool.result', tool: name, ok: true })
      return out
    },
    // 人工通道：ask/answer 成对发出；决定来自 fixture.human（没有档就落兜底并留 fallback 标记）。
    // 消息域用 system 记「问到人的那句话」（它不是模型输出，assistant 角色留给 llm），user 记人的决定。
    human: async (question: string) => {
      emit({ type: 'hitl.ask', question })
      record({ role: 'system', name: 'human-gate', content: question })
      const decide = fixture.human
      if (!decide) emit({ type: 'note', text: FALLBACK_MARKER })
      const approved = decide ? Boolean(decide(question)) : true
      record({ role: 'user', name: 'human', content: approved ? '批准' : '拒绝' })
      emit({ type: 'hitl.answer', approved })
      return approved
    },
    memory: {
      write: async (key: string, value: unknown = true) => {
        store.set(key, value)
        emit({ type: 'memory.write', key })
        return true
      },
      read: async (key: string) => {
        const hit = store.has(key)
        emit({ type: 'memory.read', key, hit })
        return hit ? store.get(key) : null
      },
    },
    // 数据面三键追加在 memory 之后（六键既有顺序不动）：live 档 spread 覆盖同名的值，
    // 键序因此不变 —— Object.keys(ctx) 两侧仍逐项相等（tests/llm-provider.test.ts 钉着这条）。
    ...createMockDataPlane(),
  }
}