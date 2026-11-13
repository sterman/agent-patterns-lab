// 采购寻源（parallelization + evaluator-optimizer + HITL）：三家供应商并行询价 → 比价 → 审批 → 下单。
// 本页只教一件事：**比价信号必须是能复算的数**。
//   · 询价分支并行跑（Promise.all），三家拿到的 prompt 各自独立；
//   · 比价不采信任何分支的 `score` / `recommend`（那是同源自评，裁判与选手是同一个模型），
//     只认页内公式：到厂成本 = 阶梯单价 × 数量 + 逾交期天数 × 数量 × 逾期费率；
//   · 汇并键（供应商）来自模型输出 —— 并行分支一旦共享上下文互相覆盖，三家会变成一家。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  // 人工通道：下单前的采购审批
  human: (question: string) => Promise<boolean>
}

export const tools = ['check-credit', 'issue-po']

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

export default async function run(ctx: Ctx) {
  ctx.emit({ type: 'step', name: 'build-rfq' })

  // ---- 1. 三家并行询价 ----
  const raw = await Promise.all(SUPPLIERS.map((s) => ctx.llm(rfqPrompt(s))))
  const quotes = new Map<string, Quote>()
  for (const line of raw) {
    const q = JSON.parse(line) as Quote
    // 汇并键取自信封自报的供应商编号。并行分支若共享了同一份上下文，这里就会互相覆盖。
    quotes.set(q.supplier, q)
  }
  ctx.emit({ type: 'step', name: 'merge-quotes' })
  if (quotes.size !== SUPPLIERS.length) {
    // 隐藏分支依赖：三家询价本该各自独立，结果只剩几家 —— 下游的比价从此只在残片上做。
    ctx.emit({ type: 'guard.block', rule: 'hidden-branch-dependency' })
    throw new Error(`hidden-branch-dependency: 询价 ${SUPPLIERS.length} 家只汇并出 ${quotes.size} 家（${[...quotes.keys()].join('/')}）`)
  }

  // ---- 2. 比价：只用可复算的公式 ----
  ctx.emit({ type: 'step', name: 'score-quotes' })
  const all = [...quotes.values()]
  const priced = all.map((q) => ({ q, landed: landedCost(q) })).filter((x) => x.landed !== null)
  // 阶梯档缺失 = 复算不出来。这里的回退是把模型的 `score` 当排序键 —— 同源自评冒充比价信号，
  // 正是本页的 silent 失效面（下面收尾的质量门会留下证据）。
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

  // ---- 3. 下单前核资信 + 采购审批 ----
  await ctx.tool('check-credit', { supplier: chosen.q.supplier, amount: Number((chosen.q.unit_price * QTY).toFixed(0)) })
  const approved = await ctx.human(
    `采购审批：${chosen.q.supplier}｜单价 ${chosen.q.unit_price} 元 × ${QTY} 件｜交期 ${chosen.q.lead_time_days} 天｜到厂成本 ${chosen.landed ?? '未复算'}。是否下单？`,
  )
  if (!approved) {
    ctx.emit({ type: 'guard.block', rule: 'po-rejected-by-human' })
    return
  }

  // ---- 4. 下单 ----
  await ctx.tool('issue-po', { supplier: chosen.q.supplier, qty: QTY, unit_price: chosen.q.unit_price, lead_time_days: chosen.q.lead_time_days })
  ctx.emit({
    type: 'note',
    text: `marker:procurement 复算 ${ledger} 选中=${chosen.q.supplier} 信号=${usedSelfScore ? 'self-score' : 'landed-cost'}`,
  })

  // 质量门（silent）：被选中的供应商在**单价与交期**上都被另一家支配 ——
  // 它不可能是最优，选中它只说明比价信号来自自评而不是复算。
  const dominated = all.some(
    (o) =>
      o.supplier !== chosen.q.supplier &&
      Number(o.unit_price) <= Number(chosen.q.unit_price) &&
      Number(o.lead_time_days) <= Number(chosen.q.lead_time_days) &&
      (Number(o.unit_price) < Number(chosen.q.unit_price) || Number(o.lead_time_days) < Number(chosen.q.lead_time_days)),
  )
  if (dominated) {
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:dominated-choice' })
  }
}