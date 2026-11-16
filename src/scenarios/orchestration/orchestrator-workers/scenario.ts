// 编排-工作者（orchestrator-workers）：主 agent 先拆解任务，再把子任务并行交给 worker，
// 最后由归并节点收口。**扇出 + 归并**正是手写最容易写错的两处：并发分支共享上下文会互相覆盖，
// 归并成不成都取决于「行动」段有没有真的建立在「原因」段上。
//
// 业务形态：运营周会的「复购率下滑」复盘 —— 主 agent 拆出 现象 / 原因 / 行动 三段，
// 三个 worker 并行各写一段，归并时要求「行动」建立在「原因」的结论上。
//
// 页根是**两栈共用的业务核心**（K8 起本页从纯框架页拆成双栈）：
//   · 控制流（谁并行、谁归并）在这里用 Promise.all 写死；
//   · langgraph 栈把同一份业务换成「一次连三条边的扇出 + 归并屏障」；
//   · 两个栈的 handoff 都按**真实拓扑**发（三个 worker 的 from 都是 orchestrator，
//     归并的 from 是各自的 worker），不用适配层的单链 node() —— 扇出会被它串成假链。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

// 主 agent 拿到的输入：周报摘要（字段：指标 / 本周 / 上周）。子任务边界由它拆 —— 拆不清就是本页的失效点。
const WEEKLY = [
  '指标 / 本周 / 上周',
  '会员复购率 / 42% / 45%',
  '平均交付时长 / 6.2 天 / 4.8 天',
  '客诉率 / 1.1% / 0.9%',
].join('\n')

const PLAN_PROMPT = [
  '你是运营总监的周会助理。下面是本周经营周报摘要（字段：指标 / 本周 / 上周）：',
  WEEKLY,
  '把「会员复购率下滑」这件事的复盘拆成 3 个子任务：一行一个，只写子任务名（现象 / 原因 / 行动），不要写内容。',
  '硬约束：子任务之间不许共用上下文；拆完就分派，后续不再合并。',
].join('\n')

// 每个 worker 只拿到自己那一段的输入要求 —— 它看不到兄弟 worker 的输出（并行的事实）。
const SEGMENT_ASK: Record<string, string> = {
  现象: '只写你从周报里看到的事实与数字，不做归因',
  原因: '只写一条可验证的原因（能被数据或访谈证实），不写对策',
  行动: '只写一条本周就能执行的动作，必须针对「交付时长」',
}

const segmentPrompt = (segment: string) =>
  [
    `子任务：${segment}（只写这一段，不要解释上下文）`,
    `周报摘要：\n${WEEKLY}`,
    `要求：${SEGMENT_ASK[segment] ?? '只写这一段'}。输出 ≤20 字，不要标题、不要分点、不要复述指标名。`,
  ].join('\n')

export const agents = ['orchestrator', 'worker-outline', 'worker-cause', 'worker-action', 'merger']

/** 扇出的三个子任务（顺序 = superstep 内的注册顺序，两栈必须一致）。 */
export const WORKERS = [
  { node: 'worker-outline', segment: '现象' },
  { node: 'worker-cause', segment: '原因' },
  { node: 'worker-action', segment: '行动' },
] as const

// ---- 两栈共用的业务核心 ----

/** orchestrator：一次模型调用拆出子任务名（拆不清就是本页的失效点）。 */
export const plan = async (ctx: Ctx) => {
  const text = await ctx.llm(PLAN_PROMPT)
  const outline = text.split('\n').filter(Boolean)
  ctx.emit({ type: 'step', name: `orchestrator：拆解 ${outline.length} 个子任务` })
  return outline
}

/** 单个 worker：进入时按真实拓扑发 handoff（from = 扇出源），做完再交棒给归并节点。 */
export const runWorker = async (ctx: Ctx, node: string, segment: string) => {
  ctx.emit({ type: 'handoff', from: 'orchestrator', to: node })
  ctx.emit({ type: 'step', name: node })
  const text = await ctx.llm(segmentPrompt(segment))
  ctx.emit({ type: 'handoff', from: node, to: 'merger' })
  return `${segment}：${text}`
}

/**
 * 归并契约：行动段必须建立在此次原因段的结论上。
 * 分派前拆不清「行动要不要用原因」→ 三个 worker 各写各的，只能在归并处返工。
 * mock 档（固定 fixture）契约破 = 本页教学点，致命错误；live 档归并文本来自模型，
 * 「行动段没引用原因段」是输出差异 → 记 live-drift 后按契约破收尾（不谎称「归并通过」）。
 */
export const merge = (ctx: Ctx, parts: string[]) => {
  ctx.emit({ type: 'step', name: `merger：归并 ${parts.length} 段` })
  const cause = parts.find((p) => p.startsWith('原因：'))?.slice('原因：'.length) ?? ''
  const action = parts.find((p) => p.startsWith('行动：')) ?? ''
  const merged = cause !== '' && action.includes(cause)
  if (!merged) {
    ctx.emit({ type: 'note', text: `marker:返工 1 个子任务（行动段拿不到原因段 ${cause || '?'} 的输出）` })
    ctx.emit({ type: 'guard.block', rule: 'unplannable-subtasks' })
  }
  if (!ctx.expect(merged, 'unplannable-subtasks', '「行动」子任务依赖「原因」的输出，分派前拆不清，只能在归并处返工')) {
    return false
  }
  ctx.emit({ type: 'note', text: `marker:归并通过 ${parts.length} 个子任务` })
  return true
}

export default async function run(ctx: Ctx) {
  await plan(ctx)
  // 派发：三个子任务彼此独立（不许共用上下文 —— 共享了就会互相覆盖）。
  // 手写版按注册顺序**依次**跑：串行是「独立」的最简实现，也让两栈的事件顺序可逐条对照；
  // 真正的并行扇出（同一 superstep 三个 worker）在 langgraph 栈里由条件边体现。
  const parts: string[] = []
  for (const w of WORKERS) parts.push(await runWorker(ctx, w.node, w.segment))
  merge(ctx, parts)
}