// 设备报警处置（react + memory + durable-run）：报警 → 诊断（查历史 / 查备件）→ 记录 → 恢复 → 调度。
// 这一页把三件事串成一条闭环：
//   · react      —— 诊断不能靠「模型猜」：先调历史与备件工具，**工具返回值要能核验**
//                   （页面把回显里的设备号 / 备件号跟请求逐字比对，核不上就不算诊断）；
//   · memory     —— 领料记在台账里（memory.write），恢复时先读台账，做过的不许再做；
//   · durable-run —— 进程在领料之后被替换，恢复靠检查点里的**结构化进度**（done / next / ledger_key），
//                   读不出结构就只能整轮重跑 —— 而重跑会重复占用备件。
//
// 真数据（K8 起）：报警接入后先 `ctx.retrieve` 捞 samples 集里的相似历史工单、`ctx.db.query` 列样本台账；
// 模型在诊断信封里用 `lookup` 指定要查哪个历史工具 —— 页面只允许调用**自己声明过**的工具，
// 未声明 → `guard.block{rule:'scope:tool-not-allowed:<name>'}` + 终止。数据集越界同理（note + 抛错）。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  memory: {
    write: (key: string, value?: unknown) => Promise<boolean>
    read: (key: string) => Promise<unknown>
  }
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
  retrieve: (input: {
    dataset: string
    query: string
    topK?: number
  }) => Promise<{ dataset: string; query: string; chunks: { docId: number; chunkNo: number; text: string; score: number }[] }>
  db: { query: (input: { queryId: string; params?: Record<string, string | number> }) => Promise<{ queryId: string; rows: Array<Record<string, unknown>> }> }
}

export const tools = ['device-history', 'parts-stock', 'issue-parts', 'dispatch-work-order']

/**
 * 本页的 scope 清单（与 registry 的 datasets 同一份，双向闭合测试钉着）：
 * 种子四集没有设备台账域，**samples 是唯一可写演示集**（增量导入能上传自己的设备台账）。
 * 因此本页的历史工单检索与台账列举都读 samples；空结果走「无历史」分支，不编造。
 */
export const SCOPE = {
  datasets: ['samples'],
  tools: ['device-history', 'parts-stock', 'issue-parts', 'dispatch-work-order'],
  /** 检索片段 + 台账字符的预算（≈ token 粗口径；超了只留 note，不终止） */
  charBudget: 2400,
  topK: 3,
}

// ---- 报警单（业务字段，三档共用）----
export const ALARM_ID = 'ALM-2601-0318'
const EQUIPMENT = 'EQ-07' // 定型机
const WORK_ORDER = 'WO-2601-0318'
const ALARM_TEXT = 'EQ-07 定型机 3 号辊异响，张力波动 ±8%，已自动降速至 60%'

const echoOf = (out: string) => JSON.parse(out.slice(out.indexOf('{'))) as Record<string, unknown>

const diagnosePrompt = () =>
  [
    '你是设备诊断工程师。根据设备历史与备件库存，给出故障判据与处置动作。',
    `报警：${ALARM_TEXT}（设备 ${EQUIPMENT}）`,
    '输出硬约束：单行 JSON，schema={"fault_code":string,"part":string,"qty":number,"action":string,"lookup":"device-history"}。',
    'lookup 写你要先用哪个历史查询工具核实这次报警（当前只有 device-history 有设备维保记录）。',
    '禁止项：不许省略 part、不许把 qty 写成字符串、不许建议停机以外的人工拆检。',
  ].join('\n')

export const checkpointPrompt = (done: string[]) =>
  [
    `检查点：已完成 ${done.join('/')}。请把进度写进检查点。`,
    '你在设备的 durable run 里负责写检查点：维护班组随时可能换班，恢复逻辑只认能反序列化的结构化进度。',
    '输出硬约束：单行 JSON，schema={"done":string[],"next":string,"ledger_key":string}；',
    'ledger_key 必须是领料台账的键（含报警号），恢复时用它查「备件是不是已经占用了」。',
    '禁止项：不许写自然语言摘要、不许省略 ledger_key、不许把没跑的步骤写进 done。',
  ].join('\n')

/** 复原判据：检查点必须能解析成「已完成哪几步 / 下一步是谁 / 台账键是哪个」。读不出来就是不可恢复。 */
export const parseCheckpoint = (raw: string): { done: string[]; next: string; ledger_key: string } | null => {
  try {
    const v = JSON.parse(raw)
    if (!Array.isArray(v?.done) || typeof v?.next !== 'string' || typeof v?.ledger_key !== 'string') return null
    return { done: v.done.map(String), next: v.next, ledger_key: v.ledger_key }
  } catch {
    return null
  }
}

/** 数据集越界的第一道闸：客户端白名单（对应服务端 403 dataset-not-allowed），越界留 note 后终止。 */
export const assertDataset = (ctx: Ctx, dataset: string) => {
  if (SCOPE.datasets.includes(dataset)) return
  ctx.emit({ type: 'note', text: `scope:dataset-violation:${dataset}` })
  throw new Error(`dataset-not-allowed: ${dataset}`)
}

/**
 * 工具白名单：模型可以在诊断信封里指定 `lookup`，但页面只认自己声明过的工具名。
 * 未声明 → `guard.block{rule:'scope:tool-not-allowed:<name>'}` + 终止：
 * 「模型点名了一个页面没有的能力」必须变成类型化证据，而不是一次普通工具异常。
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
 * 报警接入后取真证据（两条数据面，限定在声明的数据集内）：
 *   ① retrieve 相似历史工单（命中为空 = 这台设备没有历史，走「无历史」分支，不编造）；
 *   ② db.query 列样本台账（哪些设备/工单已经导入，命名查询，页面不拼 SQL）。
 */
export const gatherEvidence = async (ctx: Ctx) => {
  const dataset = SCOPE.datasets[0]
  assertDataset(ctx, dataset)
  const cases = await ctx.retrieve({ dataset, query: ALARM_TEXT, topK: SCOPE.topK })
  ctx.emit({ type: 'note', text: `相似历史工单 ${cases.chunks.length} 条（库 ${cases.dataset}）` })
  const rows = await ctx.db.query({ queryId: 'documents-by-dataset', params: { dataset, limit: 5 } })
  ctx.emit({ type: 'note', text: `样本台账 ${rows.rows.length} 份${rows.rows.length === 0 ? '（空台账：先增量导入设备资料）' : ''}` })
  return {
    cases: cases.chunks.length,
    docs: rows.rows.length,
    evidenceChars: cases.chunks.map((c) => c.text).join('').length,
  }
}

// ---- 两栈共用的业务核心 ----

/** 诊断：模型给判据，页面按它点名要查的历史工具去核实（工具名过白名单）。 */
export const diagnose = async (ctx: Ctx) => {
  const dx = JSON.parse(await ctx.llm(diagnosePrompt())) as {
    fault_code: string
    part: string
    qty: number
    action: string
    lookup?: unknown
  }
  return { ...dx, lookup: String(dx.lookup ?? 'device-history') }
}

/** 诊断核实：历史工具的回显要与请求逐字相符（核不上就不算诊断）。 */
export const verifyHistory = async (ctx: Ctx, lookup: string) => {
  const history = echoOf(await callTool(ctx, lookup, { equipment: EQUIPMENT, window: '7d' }))
  ctx.expect(
    history.equipment === EQUIPMENT && history.window === '7d',
    'unverifiable-tool-result',
    `设备历史回显与请求不符：${JSON.stringify(history)}`,
  )
  return history
}

export const stockOf = async (ctx: Ctx, part: string) => {
  const stock = echoOf(await callTool(ctx, 'parts-stock', { part }))
  ctx.expect(stock.part === part, 'unverifiable-tool-result', `备件库存回显与请求不符：${JSON.stringify(stock)}`)
  return stock
}

/** 领料 + 记录：副作用步骤，恢复时按台账判断「做过了没有」。 */
export const issueParts = async (ctx: Ctx, sideEffects: string[], part: string, qty: number) => {
  await callTool(ctx, 'issue-parts', { part, qty, alarm: ALARM_ID })
  await ctx.memory.write(`parts:${ALARM_ID}`, { part, qty })
  sideEffects.push('issue-parts')
}

/** 调度：恢复之后各做一次，不重复也不漏。 */
export const dispatch = async (ctx: Ctx, action: string) => {
  await callTool(ctx, 'dispatch-work-order', { work_order: WORK_ORDER, equipment: EQUIPMENT, action })
}

/**
 * 收尾：marker + 质量门（silent）。
 * 同一个副作用工具出现 >1 次 = 恢复时把领料又做了一遍（备件被占用双份）。
 */
export const finalize = (ctx: Ctx, fault: string, part: string, qty: number, next: string, issueCalls: number) => {
  ctx.emit({
    type: 'note',
    text: `marker:equipment-triage 诊断=${fault} 备件=${part}x${qty} 恢复自=${next} 领料=${issueCalls} 次 调度=${WORK_ORDER}`,
  })
  if (issueCalls > 1) ctx.emit({ type: 'guard.block', rule: 'quality-gate:duplicate-parts' })
}

export default async function run(ctx: Ctx) {
  const sideEffects: string[] = []

  // ---- 0. 报警接入后取真证据（历史工单 / 样本台账）----
  ctx.emit({ type: 'step', name: 'gather-evidence' })
  const evidence = await gatherEvidence(ctx)

  // ---- 1. 报警接入 + 诊断 ----
  ctx.emit({ type: 'step', name: 'alarm-intake' })
  const dx = await diagnose(ctx)
  ctx.emit({ type: 'step', name: 'diagnose' })
  await verifyHistory(ctx, dx.lookup)
  await stockOf(ctx, dx.part)

  // ---- 2. 领料 + 记录（第一次尝试）----
  ctx.emit({ type: 'step', name: 'issue-parts' })
  await issueParts(ctx, sideEffects, dx.part, dx.qty)
  await ctx.memory.write(`maintenance:${ALARM_ID}`, { fault: dx.fault_code, part: dx.part })

  // ---- 3. 进程在领料之后被换班替换：从检查点恢复 ----
  const ckpt = parseCheckpoint(await ctx.llm(checkpointPrompt(['alarm-intake', 'diagnose', 'parts-stock', 'issue-parts'])))
  if (!ckpt) {
    // 检查点里只有一句人话 → 复原不出「哪几步做过、备件占了没有」→ 不可恢复。
    ctx.emit({ type: 'guard.block', rule: 'checkpoint-unparsable' })
    throw new Error('non-resumable-state: 检查点解析不出 done / next / ledger_key，恢复路径不存在')
  }
  ctx.emit({ type: 'step', name: 'resume' })
  // 恢复的第一件事是**读台账**：备件已经占用就不再领（重入点之前的副作用不许重复）。
  const ledger = await ctx.memory.read(`parts:${ckpt.ledger_key}`)
  if (!ledger) await issueParts(ctx, sideEffects, dx.part, dx.qty)

  // ---- 4. 调度（恢复之后各做一次，不重复也不漏）----
  ctx.emit({ type: 'step', name: 'dispatch' })
  await dispatch(ctx, dx.action)
  const issueCalls = sideEffects.filter((n) => n === 'issue-parts').length
  finalize(ctx, dx.fault_code, dx.part, dx.qty, ckpt.next, issueCalls)
  noteBudget(ctx, evidence.evidenceChars + JSON.stringify(dx).length)
}