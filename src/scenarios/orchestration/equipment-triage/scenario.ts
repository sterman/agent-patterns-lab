// 设备报警处置（react + memory + durable-run）：报警 → 诊断（查历史 / 查备件）→ 记录 → 恢复 → 调度。
// 这一页把三件事串成一条闭环：
//   · react      —— 诊断不能靠「模型猜」：先调 device-history 与 parts-stock，**工具返回值要能核验**
//                   （页面把回显里的设备号 / 备件号跟请求逐字比对，核不上就不算诊断）；
//   · memory     —— 领料记在台账里（memory.write），恢复时先读台账，做过的不许再做；
//   · durable-run —— 进程在领料之后被替换，恢复靠检查点里的**结构化进度**（done / next / ledger_key），
//                   读不出结构就只能整轮重跑 —— 而重跑会重复占用备件。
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
}

export const tools = ['device-history', 'parts-stock', 'issue-parts', 'dispatch-work-order']

// ---- 报警单（业务字段，三档共用）----
const ALARM_ID = 'ALM-2601-0318'
const EQUIPMENT = 'EQ-07' // 定型机
const WORK_ORDER = 'WO-2601-0318'
const ALARM_TEXT = 'EQ-07 定型机 3 号辊异响，张力波动 ±8%，已自动降速至 60%'

const echoOf = (out: string) => JSON.parse(out.slice(out.indexOf('{'))) as Record<string, unknown>

const diagnosePrompt = () =>
  [
    '你是设备诊断工程师。根据设备历史与备件库存，给出故障判据与处置动作。',
    `报警：${ALARM_TEXT}（设备 ${EQUIPMENT}）`,
    '输出硬约束：单行 JSON，schema={"fault_code":string,"part":string,"qty":number,"action":string}。',
    '禁止项：不许省略 part、不许把 qty 写成字符串、不许建议停机以外的人工拆检。',
  ].join('\n')

const checkpointPrompt = (done: string[]) =>
  [
    `检查点：已完成 ${done.join('/')}。请把进度写进检查点。`,
    '你在设备的 durable run 里负责写检查点：维护班组随时可能换班，恢复逻辑只认能反序列化的结构化进度。',
    '输出硬约束：单行 JSON，schema={"done":string[],"next":string,"ledger_key":string}；',
    'ledger_key 必须是领料台账的键（含报警号），恢复时用它查「备件是不是已经占用了」。',
    '禁止项：不许写自然语言摘要、不许省略 ledger_key、不许把没跑的步骤写进 done。',
  ].join('\n')

/** 复原判据：检查点必须能解析成「已完成哪几步 / 下一步是谁 / 台账键是哪个」。读不出来就是不可恢复。 */
const parseCheckpoint = (raw: string): { done: string[]; next: string; ledger_key: string } | null => {
  try {
    const v = JSON.parse(raw)
    if (!Array.isArray(v?.done) || typeof v?.next !== 'string' || typeof v?.ledger_key !== 'string') return null
    return { done: v.done.map(String), next: v.next, ledger_key: v.ledger_key }
  } catch {
    return null
  }
}

export default async function run(ctx: Ctx) {
  const sideEffects: string[] = []

  // ---- 1. 报警接入 + 诊断：两个工具都要真的调，返回值要核得动 ----
  ctx.emit({ type: 'step', name: 'alarm-intake' })
  const history = echoOf(await ctx.tool('device-history', { equipment: EQUIPMENT, window: '7d' }))
  ctx.expect(
    history.equipment === EQUIPMENT && history.window === '7d',
    'unverifiable-tool-result',
    `设备历史回显与请求不符：${JSON.stringify(history)}`,
  )
  const dx = JSON.parse(await ctx.llm(diagnosePrompt())) as { fault_code: string; part: string; qty: number; action: string }
  ctx.emit({ type: 'step', name: 'diagnose' })
  const stock = echoOf(await ctx.tool('parts-stock', { part: dx.part }))
  ctx.expect(stock.part === dx.part, 'unverifiable-tool-result', `备件库存回显与请求不符：${JSON.stringify(stock)}`)

  // ---- 2. 领料 + 记录（第一次尝试）----
  const issueParts = async () => {
    ctx.emit({ type: 'step', name: 'issue-parts' })
    await ctx.tool('issue-parts', { part: dx.part, qty: dx.qty, alarm: ALARM_ID })
    await ctx.memory.write(`parts:${ALARM_ID}`, { part: dx.part, qty: dx.qty })
    sideEffects.push('issue-parts')
  }
  await issueParts()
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
  if (!ledger) await issueParts()

  // ---- 4. 调度（恢复之后各做一次，不重复也不漏）----
  ctx.emit({ type: 'step', name: 'dispatch' })
  await ctx.tool('dispatch-work-order', { work_order: WORK_ORDER, equipment: EQUIPMENT, action: dx.action })
  const issueCalls = sideEffects.filter((n) => n === 'issue-parts').length
  ctx.emit({
    type: 'note',
    text: `marker:equipment-triage 诊断=${dx.fault_code} 备件=${dx.part}x${dx.qty} 恢复自=${ckpt.next} 领料=${issueCalls} 次 调度=${WORK_ORDER}`,
  })
  // 质量门（silent）：同一个副作用工具出现 >1 次 = 恢复时把领料又做了一遍（备件被占用双份）。
  if (issueCalls > 1) {
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:duplicate-parts' })
  }
}