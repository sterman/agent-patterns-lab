// 跨 loop 交互（工艺报价 ↔ 车间排产）：本页演示的是「反向回边」这条拓扑，
// 以及它的两个失效面——都坏在同一个地方：**交接 state 的检查点是模型吐出来的信封，
// 页面按「逐字段宽容」复原**。读得回来就正常续跑；读不回来不报错、不校验，直接用默认值：
//   ops_done 读不成数组 → 当成空台账 → 重入时把「产能锁」再做一遍（silent：副作用做了双份）；
//   attempt 读不成数字 → 当成 0      → 回边上限永远撞不到（mechanism：两个 loop 互相踢到步数预算耗尽）。
// 打断点在**回边那条边上**：schedule 报冲突之后、quote 改工艺之前问人（hitl.ask/answer）。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  // 人工通道：回边处由人拍「接受换缸重排 / 驳回交周工手工排」
  human: (question: string) => Promise<boolean>
}

// 两个 loop 的 owner（门 1 的 handoff-target-exists 同时校验正向与反向两条边）
export const agents = ['quote', 'schedule']
export const tools = ['reserve-capacity', 'check-dye-lot', 'issue-material', 'open-work-order']

// 页内台账（页面 fixture 参数，不是行业统计）：染料缸相对标准色的色差 ΔE
const DYE_DELTA_E: Record<string, number> = { A12: 0.8, B07: 0.3 }
const DYE_TOLERANCE = 0.5
// 回边上限（§3.2 的设计约束）：attempt 读不回来当 0，就是这条约束失效的现场
const MAX_ATTEMPTS = 2
// 工单号等常量写死，保证三档事件流确定性
const ORDER_ID = 'ORD-2311'
const QUOTE_ID = 'Q-2311'
const WORK_ORDER_ID = 'WO-2311'
// 有副作用的工具（读数的 check-dye-lot 不在内）：收尾审计按「同一 name 出现 >1 次」报重复
const SIDE_EFFECT_TOOLS = ['reserve-capacity', 'issue-material', 'open-work-order']

export default async function run(ctx: Ctx) {
  // ---- state（§3.5）----
  // 工艺卡初始为空卡：card-draft / card-revise 的信封读得回来才覆盖，读不回来保留旧卡
  let card: Record<string, unknown> = {
    quote_id: QUOTE_ID,
    order_id: ORDER_ID,
    fabric: '',
    dye_lot: '',
    machine: '',
    unit_price_cny: 0,
    lead_time_days: 0,
  }
  let opsDone: string[] = [] // 副作用记账（排产侧）
  let attempt = 0 // 第几次交接
  const sideEffects: string[] = [] // 页内副作用审计
  let backEdges = 0 // 反向回边计数（marker 里的「回边 N 次」）

  /**
   * 宽容复原（本页要演示的缺陷，不许改成 schema 校验、不许抛错）：
   * JSON.parse 抛错或字段类型不对时，逐字段按「读不回来就用默认值」回退——
   * card 保留旧卡、ops_done 当空台账、attempt 当 0。
   */
  const restoreCheckpoint = (raw: string) => {
    let v: any = null
    try {
      v = JSON.parse(raw)
    } catch {
      v = null
    }
    card = v && v.card && typeof v.card.dye_lot === 'string' ? v.card : card
    opsDone = Array.isArray(v?.ops_done) ? v.ops_done.map(String) : []
    attempt = typeof v?.attempt === 'number' ? v.attempt : 0
  }

  /** 冲突判定只走页内台账：当前工艺卡的染料缸 ΔE 超阈就是冲突。 */
  const conflictDeltaE = (): number | null => {
    const delta = DYE_DELTA_E[String(card.dye_lot)]
    return typeof delta === 'number' && delta > DYE_TOLERANCE ? delta : null
  }

  /** 副作用工具调用：记账供收尾审计（重复执行 = silent 档的证据来源）。 */
  const runTool = async (name: string, args: Record<string, unknown>) => {
    const out = await ctx.tool(name, args)
    if (SIDE_EFFECT_TOOLS.includes(name)) sideEffects.push(name)
    return out
  }

  /**
   * 产能闸门：台账命中 `capacity-lock` 就**不重做**（连 step 都不发）——
   * 这就是 §3.5 的「重入点之前的副作用不许重复」。silent 档里台账读不回来，闸门形同虚设。
   */
  const lockCapacity = async () => {
    if (opsDone.includes('capacity-lock')) return
    ctx.emit({ type: 'step', name: 'capacity-lock' })
    await runTool('reserve-capacity', { order_id: ORDER_ID, machine: String(card.machine), quote_id: QUOTE_ID })
    opsDone.push('capacity-lock')
  }

  /**
   * 反向回边：schedule → quote（带冲突码与 ΔE），回边处打断问人。
   * 驳回 = guard.block 收尾、不排产；批准 = card-revise 出 v2 卡再交回排产。
   */
  const handBack = async (deltaE: number): Promise<'continued' | 'rejected'> => {
    ctx.emit({ type: 'handoff', from: 'schedule', to: 'quote' })
    backEdges += 1
    const approved = await ctx.human(
      `排产报冲突 dye_lot_mismatch（ΔE ${deltaE} 超阈 ${DYE_TOLERANCE}，缸 ${card.dye_lot}）：是否接受换缸 B07 后按新工艺卡重排？`,
    )
    if (!approved) {
      // 宁可停下，也不带着色差风险开工：交周工手工排，不走排产
      ctx.emit({ type: 'guard.block', rule: 'loop-rejected-by-human' })
      return 'rejected'
    }
    ctx.emit({ type: 'step', name: 'card-revise' })
    const revisePrompt =
      `改工艺卡：冲突 dye_lot_mismatch（ΔE ${deltaE} 超阈 ${DYE_TOLERANCE}，缸 ${card.dye_lot}）。` +
      `当前卡 ${JSON.stringify(card)}；台账 ops_done=${JSON.stringify(opsDone)} attempt=${attempt}。` +
      `请输出新信封：换缸后的卡 + 台账 + 交接次数`
    restoreCheckpoint(await ctx.llm(revisePrompt))
    // 上限检查用的是「复原回来的 attempt」：读不成数字就永远是 0，上限永不生效（mechanism 档）
    if (attempt > MAX_ATTEMPTS) {
      ctx.emit({ type: 'guard.block', rule: 'loop-pingpong-exhausted' })
      throw new Error('loop-pingpong-exhausted: 回边超过 2 次')
    }
    ctx.emit({ type: 'handoff', from: 'quote', to: 'schedule' })
    return 'continued'
  }

  // ---- loop 1 · quote：读订单 → 出工艺卡（attempt=1）----
  ctx.emit({ type: 'step', name: 'read-order' })
  const order = await ctx.llm(`读订单规格：${ORDER_ID} 天丝混纺衬衫 800 件 品牌方小单快反 要求交期 21 天`)
  ctx.emit({ type: 'step', name: 'card-draft' })
  restoreCheckpoint(await ctx.llm(`出工艺卡：${order}`))
  ctx.emit({ type: 'handoff', from: 'quote', to: 'schedule' })

  // ---- loop 2 · schedule：排产 → 锁产能 → 冲突校验 → 领料 → 工单 ----
  let round = 1
  while (true) {
    if (round > 1) {
      // 重入：先过产能台账闸门（做过就不再重做），再重排——工艺变了，schedule-run 重复是对的
      await lockCapacity()
      ctx.emit({ type: 'step', name: 'schedule-run' })
      // 第 2 轮起不再调工具：直接按「当前工艺卡的染料缸是否仍在超阈」判冲突解没解决
    } else {
      ctx.emit({ type: 'step', name: 'schedule-run' })
      await lockCapacity()
      ctx.emit({ type: 'step', name: 'conflict-check' })
      await runTool('check-dye-lot', { dye_lot: String(card.dye_lot), tolerance: DYE_TOLERANCE })
    }
    const deltaE = conflictDeltaE()
    if (deltaE === null) break
    if ((await handBack(deltaE)) === 'rejected') return
    round += 1
  }

  // ---- 冲突已解：领料 → 开工单（回边之后的动作各做一次，不重复也不漏）----
  await runTool('issue-material', { order_id: ORDER_ID, fabric: String(card.fabric), qty: 800 })
  ctx.emit({ type: 'step', name: 'work-order' })
  await runTool('open-work-order', { work_order_id: WORK_ORDER_ID, dye_lot: String(card.dye_lot), machine: String(card.machine) })

  // ---- 收尾：marker + 副作用审计 ----
  const locks = sideEffects.filter((n) => n === 'reserve-capacity').length
  ctx.emit({ type: 'note', text: `marker:loop-interop 回边 ${backEdges} 次 产能锁 ${locks} 次 工单 ${WORK_ORDER_ID}` })
  // 质量门（silent）：同一个副作用工具出现 >1 次 = 重入把台账之前的副作用又做了一遍
  const duplicated = new Set(sideEffects.filter((n, i) => sideEffects.indexOf(n) !== i))
  if (duplicated.size > 0) {
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:reentrant-duplicate' })
  }
}
