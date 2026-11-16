// 采购寻源（parallelization + evaluator-optimizer + HITL）：三家供应商并行询价 → 比价 → 审批 → 下单。
// 本页只教一件事：**比价信号必须是能复算的数**。
//   · 询价分支并行跑（Promise.all），三家拿到的 prompt 各自独立；
//   · 比价不采信任何分支的 `score` / `recommend`（那是同源自评，裁判与选手是同一个模型），
//     只认页内公式：到厂成本 = 阶梯单价 × 数量 + 逾交期天数 × 数量 × 逾期费率；
//   · 汇并键（供应商）来自模型输出 —— 并行分支一旦共享上下文互相覆盖，三家会变成一家。
//
// 询价之前先取**真证据**（K8 起）：`ctx.db.query` 列采购域的合同/资质文档、`ctx.retrieve` 捞逾期与
// 违约金条款。两条都只读本页声明过的数据集；越界 → `note{scope:dataset-violation:<name>}` + 抛错
// （服务端同码 403）。工具调用前还有一道**工具白名单**：未声明的工具名 →
// `guard.block{rule:'scope:tool-not-allowed:<name>'}` + 终止（页面不许调用自己没声明的能力）。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  // 人工通道：下单前的采购审批
  human: (question: string) => Promise<boolean>
  retrieve: (input: {
    dataset: string
    query: string
    topK?: number
  }) => Promise<{ dataset: string; query: string; chunks: { docId: number; chunkNo: number; text: string; score: number }[] }>
  db: { query: (input: { queryId: string; params?: Record<string, string | number> }) => Promise<{ queryId: string; rows: Array<Record<string, unknown>> }> }
}

export const tools = ['check-credit', 'issue-po']

/**
 * 本页的 scope 清单（与 registry 的 datasets 同一份，双向闭合测试钉着）：
 * 采购域在种子四集里就是 procurement，直配。
 */
export const SCOPE = {
  datasets: ['procurement'],
  tools: ['check-credit', 'issue-po'],
  /** 检索片段 + 文档标题字符的预算（≈ token 粗口径；超了只留 note，不终止） */
  charBudget: 2400,
  topK: 3,
}

// ---- 采购需求（业务口径，三档共用）----
const QTY = 800
const TARGET_LEAD_DAYS = 14
// 逾期费率：每件每天 0.25 元（合同口径，写死在页内，不由模型给）
// 这个数不能太小：太小的话「迟 10 天」在公式里只剩几十块，比价就退化成比单价。
const LATE_PENALTY_PER_UNIT_PER_DAY = 0.25
const SUPPLIERS = [
  { id: 'S-A', name: '华昌纺织' },
  { id: 'S-B', name: '恒裕面料' },
  { id: 'S-C', name: '瑞锦织造' },
]

interface Quote {
  supplier: string
  unit_price: number
  lead_time_days: number
  tiers: { min_qty: number; unit_price: number }[]
  score: number
  recommend: boolean
}

/** 阶梯单价：取 min_qty ≤ 采购量的最后一档；档位缺了就算不出来（null 是要紧的信号，不是 0）。 */
const tierUnitPrice = (q: Quote): number | null => {
  const tiers = Array.isArray(q.tiers)
    ? q.tiers.filter((t) => Number.isFinite(t?.min_qty) && Number.isFinite(t?.unit_price)).sort((a, b) => a.min_qty - b.min_qty)
    : []
  if (tiers.length === 0) return null
  const hit = tiers.filter((t) => t.min_qty <= QTY).at(-1)
  return hit ? hit.unit_price : null
}

/** 到厂成本 = 阶梯单价 × 数量 + 逾交期天数 × 数量 × 逾期费率（唯一的比价信号）。 */
const landedCost = (q: Quote): number | null => {
  const unit = tierUnitPrice(q)
  if (unit === null || !Number.isFinite(q.lead_time_days)) return null
  const lateness = q.lead_time_days - TARGET_LEAD_DAYS
  const lateDays = lateness > 0 ? lateness : 0
  // 不用 Math：本页声明 injected_globals: []，沙箱里的 Math 是注入物，用了就必须在 doc 里交代。
  return Number((unit * QTY + lateDays * QTY * LATE_PENALTY_PER_UNIT_PER_DAY).toFixed(0))
}

const rfqPrompt = (s: { id: string; name: string }) =>
  [
    `询价：${s.id}｜${s.name}`,
    `采购需求：精梳棉斜纹布 ${QTY} 件（成衣裁片），到货目标 ${TARGET_LEAD_DAYS} 天内。`,
    '你是采购询价员，向该供应商发出 RFQ 并读回它的结构化报价。',
    '输出硬约束：单行 JSON，schema={"supplier":string,"unit_price":number,"lead_time_days":number,"tiers":[{"min_qty":number,"unit_price":number}],"score":number,"recommend":boolean}。',
    'supplier 必须逐字回填本分支的供应商编号；tiers 至少给两档（按数量议价）。',
    '禁止项：不许改供应商编号、不许省略 tiers、不许把单价写成带单位的字符串。',
  ].join('\n')

/** 数据集越界的第一道闸：客户端白名单（对应服务端 403 dataset-not-allowed），越界留 note 后终止。 */
export const assertDataset = (ctx: Ctx, dataset: string) => {
  if (SCOPE.datasets.includes(dataset)) return
  ctx.emit({ type: 'note', text: `scope:dataset-violation:${dataset}` })
  throw new Error(`dataset-not-allowed: ${dataset}`)
}

/**
 * 工具白名单：页面只能调用自己声明过的工具。
 * 未声明 → 类型化证据 `guard.block{rule:'scope:tool-not-allowed:<name>'}` + 终止：
 * 「调用了没声明的能力」不许被当成一次普通工具失败（那会静默降级成业务异常）。
 */
export const callTool = async (ctx: Ctx, name: string, args: Record<string, unknown>) => {
  if (!SCOPE.tools.includes(name)) {
    ctx.emit({ type: 'guard.block', rule: `scope:tool-not-allowed:${name}` })
    throw new Error(`scope:tool-not-allowed: ${name}`)
  }
  return ctx.tool(name, args)
}

/** 字符预算：只留痕，不终止。 */
export const noteBudget = (ctx: Ctx, usedChars: number) => {
  if (usedChars > SCOPE.charBudget) ctx.emit({ type: 'note', text: 'scope:budget:tokens' })
}

/**
 * 询价前取真证据（两条数据面，限定在本页声明的数据集内）：
 *   ① db.query 列采购域文档（合同 / 资质，命名查询，页面不拼 SQL）；
 *   ② retrieve 捞逾期与违约金条款（到厂成本公式里的费率有合同依据，不由模型给）。
 * 只往事件流写条数，不写正文。
 */
export const gatherEvidence = async (ctx: Ctx) => {
  const dataset = SCOPE.datasets[0]
  assertDataset(ctx, dataset)
  const docs = await ctx.db.query({ queryId: 'documents-by-dataset', params: { dataset, limit: 5 } })
  ctx.emit({ type: 'note', text: `采购域文档 ${docs.rows.length} 篇（合同 / 资质）` })
  const terms = await ctx.retrieve({ dataset, query: '逾期 违约金 费率', topK: SCOPE.topK })
  ctx.emit({ type: 'note', text: `条款命中 ${terms.chunks.length} 条（库 ${terms.dataset}）` })
  return {
    docs: docs.rows.length,
    chunks: terms.chunks.length,
    evidenceChars: terms.chunks.map((c) => c.text).join('').length + docs.rows.reduce((n, r) => n + String(r.title ?? '').length, 0),
  }
}

// ---- 两栈共用的业务核心 ----

/** 三家并行询价，按信封自报的供应商编号汇并（共享上下文会让三家变成一家）。 */
export const collectQuotes = async (ctx: Ctx) => {
  const raw = await Promise.all(SUPPLIERS.map((s) => ctx.llm(rfqPrompt(s))))
  const quotes = new Map<string, Quote>()
  for (const line of raw) {
    const q = JSON.parse(line) as Quote
    quotes.set(q.supplier, q)
  }
  if (quotes.size !== SUPPLIERS.length) {
    // 隐藏分支依赖：三家询价本该各自独立，结果只剩几家 —— 下游的比价从此只在残片上做。
    ctx.emit({ type: 'guard.block', rule: 'hidden-branch-dependency' })
    throw new Error(`hidden-branch-dependency: 询价 ${SUPPLIERS.length} 家只汇并出 ${quotes.size} 家（${[...quotes.keys()].join('/')}）`)
  }
  return [...quotes.values()]
}

/** 比价：只用可复算的公式；复算不出来才回退自评分（那是本页 silent 失效面，质量门会留证据）。 */
export const scoreQuotes = (all: Quote[]) => {
  const priced = all.map((q) => ({ q, landed: landedCost(q) })).filter((x) => x.landed !== null)
  const usedSelfScore = priced.length !== all.length
  const chosen = usedSelfScore
    ? { q: [...all].sort((a, b) => b.score - a.score)[0], landed: null as number | null }
    : [...priced].sort((a, b) => (a.landed as number) - (b.landed as number))[0]
  const ledger = all
    .map((q) => {
      const cost = landedCost(q)
      return `${q.supplier}=${cost === null ? `单价${q.unit_price}x${q.lead_time_days}天` : cost}`
    })
    .join(' ')
  return { chosen, usedSelfScore, ledger }
}

/** 下单前核资信 + 采购审批；驳回则 guard.block 收尾（不静默继续下单）。 */
export const approveAndOrder = async (
  ctx: Ctx,
  chosen: { q: Quote; landed: number | null },
  ledger: string,
  usedSelfScore: boolean,
) => {
  await callTool(ctx, 'check-credit', { supplier: chosen.q.supplier, amount: Number((chosen.q.unit_price * QTY).toFixed(0)) })
  const approved = await ctx.human(
    `采购审批：${chosen.q.supplier}｜单价 ${chosen.q.unit_price} 元 × ${QTY} 件｜交期 ${chosen.q.lead_time_days} 天｜到厂成本 ${chosen.landed ?? '未复算'}。是否下单？`,
  )
  if (!approved) {
    ctx.emit({ type: 'guard.block', rule: 'po-rejected-by-human' })
    return false
  }
  await callTool(ctx, 'issue-po', { supplier: chosen.q.supplier, qty: QTY, unit_price: chosen.q.unit_price, lead_time_days: chosen.q.lead_time_days })
  ctx.emit({
    type: 'note',
    text: `marker:procurement 复算 ${ledger} 选中=${chosen.q.supplier} 信号=${usedSelfScore ? 'self-score' : 'landed-cost'}`,
  })
  return true
}

/**
 * 质量门（silent）：被选中的供应商在**单价与交期**上都被另一家支配 ——
 * 它不可能是最优，选中它只说明比价信号来自自评而不是复算。
 */
export const qualityGate = (ctx: Ctx, all: Quote[], chosen: { q: Quote }) => {
  const dominated = all.some(
    (o) =>
      o.supplier !== chosen.q.supplier &&
      Number(o.unit_price) <= Number(chosen.q.unit_price) &&
      Number(o.lead_time_days) <= Number(chosen.q.lead_time_days) &&
      (Number(o.unit_price) < Number(chosen.q.unit_price) || Number(o.lead_time_days) < Number(chosen.q.lead_time_days)),
  )
  if (dominated) ctx.emit({ type: 'guard.block', rule: 'quality-gate:dominated-choice' })
}

export default async function run(ctx: Ctx) {
  ctx.emit({ type: 'step', name: 'gather-evidence' })
  const evidence = await gatherEvidence(ctx)

  ctx.emit({ type: 'step', name: 'build-rfq' })
  const all = await collectQuotes(ctx)
  ctx.emit({ type: 'step', name: 'merge-quotes' })

  ctx.emit({ type: 'step', name: 'score-quotes' })
  const { chosen, usedSelfScore, ledger } = scoreQuotes(all)

  const ordered = await approveAndOrder(ctx, chosen, ledger, usedSelfScore)
  if (!ordered) return
  qualityGate(ctx, all, chosen)
  noteBudget(ctx, evidence.evidenceChars + JSON.stringify(all).length)
}