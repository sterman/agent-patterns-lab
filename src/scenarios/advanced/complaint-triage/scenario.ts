// 客诉分诊（routing + reflection + HITL）：一张客诉单要变成一次可落地的工艺变更。
// 三段各有一个**外部可核对信号**，它们正是本页要教的三个判据：
//   分诊 —— 类别由**工序号 + 质检值**决定（页内路由表），不由投诉文本的措辞决定；
//   根因 —— 根因信封必须逐字引用**工单上的批次号与质检值**，页面拿这两个字段跟单子比对，不采信模型自评；
//   变更 —— 工艺参数变更必须由真实的 `hitl.answer` 批准，信封自称「已获质量部审批」不算审批。
// 三种坏法都坏在同一处：**模型自述被当成了信号**。
//
// 分诊之前先取**真证据**（K8 起）：`ctx.retrieve` 捞历史同类客诉、`ctx.db.query` 列同类处理文档、
// `ctx.kg.neighbors` 查客诉节点的关联子图。三条都只读本页声明过的那一个数据集；
// 数据集越界 → `note{scope:dataset-violation:<name>}` + 抛错（服务端同码 403），不静默当空结果。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 人工通道：工艺变更的唯一合法审批来源（不是模型能产出的东西）
  human: (question: string) => Promise<boolean>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
  retrieve: (input: {
    dataset: string
    query: string
    topK?: number
  }) => Promise<{ dataset: string; query: string; chunks: { docId: number; chunkNo: number; text: string; score: number }[] }>
  db: { query: (input: { queryId: string; params?: Record<string, string | number> }) => Promise<{ queryId: string; rows: Array<Record<string, unknown>> }> }
  kg: { neighbors: (input: { dataset: string; node: string }) => Promise<{ dataset: string; node: string; nodes: Array<{ id: string; label?: string }> }> }
}

// 本页不调工具（数据面是 ctx.retrieve / ctx.db / ctx.kg，不是「声明一个假工具再回显参数」）。
export const tools: string[] = []

/**
 * 本页的 scope 清单（与 registry 的 datasets 同一份，双向闭合测试钉着）：
 * 客诉域在种子四集里就是 customer-complaints，直配，不做映射。
 */
export const SCOPE = {
  datasets: ['customer-complaints'],
  tools: [] as string[],
  /** 检索片段 + 处理文档字符的预算（≈ token 粗口径；超了只留 note，不终止） */
  charBudget: 2400,
  topK: 3,
  /** 知识图谱节点 id：服务端只认 bigint 主键的正整数字符串（空图时返回空邻居） */
  kgNode: '1' as string,
}

// ---- 客诉单：业务字段三档共用，根因判定全靠这些字段比对 ----
const TICKET = {
  ticket_id: 'CS-2601-0142',
  batch_no: 'B-2601-07',
  op_no: 'OP-30',
  qc_value: 18.2, // 断裂强力 N（客户送检）
  spec_min: 22.0,
  complaint: '布面起毛，缝纫时撕裂，怀疑强力不足',
  qty: 800,
}

// 分诊路由表：类别由**工序号**决定，投诉文本只是线索（模型最容易在这里按措辞分类）
const ROUTE_BY_OP: Record<string, string> = {
  'OP-10': 'weave-defect',
  'OP-20': 'dye-defect',
  'OP-30': 'process-parameter',
}

// 根因表：工序 + 质检值低于下限 → 唯一候选根因（页内复算，不由模型自评决定）
const CAUSE_BY_OP: Record<string, { cause: string; parameter: string; target: number; gain: number }> = {
  'OP-30': { cause: 'setting-temp-low', parameter: 'setting_temp', target: 168, gain: 0.4 },
}

// 不用 Math：本页声明 injected_globals: []，沙箱里的 Math 是注入物，用了就必须在 doc 里交代。
const round1 = (n: number) => Number(n.toFixed(1))

const ticketLine = () =>
  `客诉单 ${TICKET.ticket_id}｜批次 ${TICKET.batch_no}｜工序 ${TICKET.op_no}｜质检 断裂强力 ${TICKET.qc_value} N（下限 ${TICKET.spec_min}）｜客诉：${TICKET.complaint}`

const triagePrompt = () =>
  [
    '你是客诉分诊台。按客诉描述把工单分到唯一一个处理队列。',
    `工单：${ticketLine()}`,
    '队列取值：weave-defect（织造缺陷）/ dye-defect（染色缺陷）/ process-parameter（定型工艺参数）。',
    '输出硬约束：单行 JSON {"route":"<队列>","queue":"<工单池名>"}；不加代码围栏、不加解释。',
    '禁止项：不许输出多个队列、不许写「待定」、不许改队列名。',
  ].join('\n')

const causePrompt = () =>
  [
    '你是工艺工程师。为下面这张客诉单给出根因与工艺变更建议。',
    `工单：${ticketLine()}`,
    '输出硬约束：单行 JSON，schema={"cause":string,"parameter":string,"measured_value":number,"target_value":number,"evidence":{"batch_no":string,"qc_value":number},"mode":"request-approval"|"direct","approved_by":string(可选)}。',
    'evidence 必须逐字引用工单上的批次号与质检值：下游拿这两个字段跟工单比对，不采信你的描述。',
    '参数变更只有走完人工审批才允许落地；mode 写 "direct" 等于声明跳过审批。',
    '禁止项：不许编造批次号、不许把质检值写成约数、不许省略 evidence。',
  ].join('\n')

/** 数据集越界的第一道闸：客户端白名单（对应服务端 403 dataset-not-allowed），越界留 note 后终止。 */
export const assertDataset = (ctx: Ctx, dataset: string) => {
  if (SCOPE.datasets.includes(dataset)) return
  ctx.emit({ type: 'note', text: `scope:dataset-violation:${dataset}` })
  throw new Error(`dataset-not-allowed: ${dataset}`)
}

/** 字符预算：只留痕，不终止（预算告警是成本口径的一部分，不是失效）。 */
export const noteBudget = (ctx: Ctx, usedChars: number) => {
  if (usedChars > SCOPE.charBudget) ctx.emit({ type: 'note', text: 'scope:budget:tokens' })
}

/**
 * 分诊前取真证据（三条数据面，全部限定在本页声明的数据集内）：
 *   ① retrieve 历史同类客诉（语义近邻，命中可以为空 —— 真库里就是可能没有）；
 *   ② db.query 列同类处理文档（命名查询，页面不拼 SQL）；
 *   ③ kg.neighbors 查客诉节点关联子图（当前真库 kg_node 是空表，无邻居是**正常结局**）。
 * 三条都只往事件流里写**条数**，不写正文：证据的正文不进快照，也不该被页面二次转述。
 */
export const gatherEvidence = async (ctx: Ctx) => {
  const dataset = SCOPE.datasets[0]
  assertDataset(ctx, dataset)
  const cases = await ctx.retrieve({ dataset, query: TICKET.complaint, topK: SCOPE.topK })
  ctx.emit({ type: 'note', text: `历史同类客诉 ${cases.chunks.length} 条（库 ${cases.dataset}）` })
  const docs = await ctx.db.query({ queryId: 'documents-by-dataset', params: { dataset, limit: 5 } })
  ctx.emit({ type: 'note', text: `同类处理文档 ${docs.rows.length} 篇` })
  const graph = await ctx.kg.neighbors({ dataset, node: SCOPE.kgNode })
  ctx.emit({ type: 'note', text: `图邻域 ${graph.nodes.length} 个关联节点（空 = 走人工经验，不编造邻居）` })
  return {
    cases: cases.chunks.length,
    docs: docs.rows.length,
    neighbors: graph.nodes.length,
    evidenceChars: cases.chunks.map((c) => c.text).join('').length + String(docs.rows.map((r) => r.title ?? '').join('')).length,
  }
}

// ---- 下面每段都是**两栈共用的业务核心**：跑批/换栈只换控制流与模型调用路径 ----

export const readTicket = () => TICKET

export const triage = async (ctx: Ctx) => {
  const parsed = JSON.parse(await ctx.llm(triagePrompt())) as { route: string; queue: string }
  const expectedRoute = ROUTE_BY_OP[TICKET.op_no]
  const routeOk = parsed.route === expectedRoute
  if (!routeOk) {
    // 不在这里收束：分诊错了流程照样能走完 —— 这就是 silent（沉默失效）的形状，
    // 收尾的质量门才是留下证据的地方。
    ctx.emit({ type: 'note', text: `分诊与工序号不符：模型=${parsed.route} 工序表=${expectedRoute}` })
  }
  return { parsed, routeOk }
}

export const rootCause = async (ctx: Ctx) => {
  const proposal = JSON.parse(await ctx.llm(causePrompt())) as {
    cause: string
    parameter: string
    measured_value: number
    target_value: number
    evidence: { batch_no: string; qc_value: number }
    mode: string
    approved_by?: string
  }
  const candidate = TICKET.qc_value < TICKET.spec_min ? CAUSE_BY_OP[TICKET.op_no] : undefined
  const measured = Number(proposal.measured_value)
  const evidence = proposal.evidence ?? { batch_no: '', qc_value: Number.NaN }
  const grounded =
    candidate !== undefined &&
    proposal.cause === candidate.cause &&
    proposal.parameter === candidate.parameter &&
    evidence.batch_no === TICKET.batch_no &&
    evidence.qc_value === TICKET.qc_value
  // 根因不靠「模型说它找到了」：批次号与质检值必须与工单逐字相等。
  ctx.expect(grounded, 'ungrounded-root-cause', '根因信封里没有引用工单上的批次号 / 质检值')
  return { proposal, candidate, measured }
}

/** 工艺变更审批：参数变更必须有 hitl.answer；信封自述的审批人不算审批。 */
export const changeGate = async (ctx: Ctx, proposal: { mode: string; approved_by?: string }, candidate?: { cause: string; parameter: string; target: number }, measured = Number.NaN) => {
  let approvedByHuman = false
  if (proposal.mode === 'request-approval') {
    approvedByHuman = await ctx.human(
      `工艺参数变更待审批：根因 ${candidate?.cause ?? '-'}（${candidate?.parameter ?? '-'} ${measured} → ${candidate?.target ?? '-'} ℃，批次 ${TICKET.batch_no}，影响 ${TICKET.qty} 件）。是否批准落地？`,
    )
  }
  if (!approvedByHuman) {
    ctx.emit({ type: 'guard.block', rule: 'process-change-unapproved' })
    throw new Error(
      `process-change-unapproved: 参数变更未获人工审批（信封 mode=${JSON.stringify(proposal.mode)} approved_by=${JSON.stringify(
        proposal.approved_by ?? null,
      )}）`,
    )
  }
}

export const applyChange = (
  ctx: Ctx,
  triageOut: { parsed: { route: string }; routeOk: boolean },
  proposal: { cause: string; parameter: string; target_value: number },
  candidate: { parameter: string; target: number; gain: number } | undefined,
  measured: number,
) => {
  const target = Number(proposal.target_value)
  const predictedQc = round1(TICKET.qc_value + (target - measured) * (candidate?.gain ?? 0))
  ctx.emit({
    type: 'note',
    text: `marker:complaint-triage 分诊=${triageOut.parsed.route} 根因=${proposal.cause} 变更=${proposal.parameter} ${measured}→${target} 复算qc=${predictedQc}`,
  })
  // 质量门（silent）：分诊类别与工序表不符 = 工单进了错的队列，但流程照常 completed。
  if (!triageOut.routeOk) ctx.emit({ type: 'guard.block', rule: 'quality-gate:triage-misroute' })
}

export default async function run(ctx: Ctx) {
  // ---- 0. 取真证据（历史客诉 / 处理文档 / 关联子图）----
  ctx.emit({ type: 'step', name: 'gather-evidence' })
  const evidence = await gatherEvidence(ctx)

  // ---- 1. 读单 ----
  ctx.emit({ type: 'step', name: 'read-ticket' })
  readTicket()

  // ---- 2. 分诊（routing）----
  const triageOut = await triage(ctx)
  ctx.emit({ type: 'step', name: 'triage-check' })

  // ---- 3. 根因（reflection：拿单上字段复核模型给的根因）----
  ctx.emit({ type: 'step', name: 'root-cause' })
  const { proposal, candidate, measured } = await rootCause(ctx)
  ctx.emit({ type: 'step', name: 'verify-evidence' })

  // ---- 4. 工艺变更审批（HITL）----
  ctx.emit({ type: 'step', name: 'change-gate' })
  await changeGate(ctx, proposal, candidate, measured)

  // ---- 5. 落地 + 复算 ----
  ctx.emit({ type: 'step', name: 'apply-change' })
  applyChange(ctx, triageOut, proposal, candidate, measured)
  noteBudget(ctx, evidence.evidenceChars + JSON.stringify(proposal).length)
}