// Supervisor：把「谁下一个」交给状态机，而不是手写一串 if 里藏一个 while。
// 页根是**两栈共用的业务核心**（K8 起本页从纯框架页拆成双栈）：
//   · 手写版把「谁下一个」写成循环（循环条件就是终止信号）；
//   · langgraph 版把它写成条件边（researcher 自环 / 去 writer）—— 同一份业务，两种控制流。
//
// 业务形态：投标材料流水线 —— planner 列章节要点、researcher 补内部资料、writer 成稿；
// 「资料够不够」这条终止条件挂在 planner 的产出上（末尾必须出现「· 足够」），
// 于是整个流程能不能收尾，取决于模型肯不肯说「足够」。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export const agents = ['planner', 'researcher', 'writer']

// planner 的输入形状：需求文档号 + 甲方评分项；termination 信号就藏在它的输出末尾。
export const planPrompt = () => [
  '列出要点',
  '你是渠道运营部的投标材料计划员。上游：技术标需求；下游：资料补全与成稿。',
  '输入：{rfp_id=RFP-2026-0912, client=某城商行, scoring_items=3, deadline=2026-12-05}。',
  '本步只列章节要点：一行一个、不超过 5 行、每行 ≤12 字，不展开内容。',
  '资料足够覆盖甲方评分项时，在最后一行以「· 足够」结尾；不够就不要写这两个字。',
  '禁止项：不许列报价数字（商务单独出）、不许写「待定」、不许超过 5 行。',
].join('\n')

// writer：把要点扩成正文，评标专家按章节打分，所以顺序与篇幅都要守住。
export const writePrompt = (draft: string) => [
  `扩写：${draft}`,
  '你是投标材料撰写人，产物直接进标书正文，读者是甲方评标专家。',
  '输出硬约束：按要点顺序写，三个小标题（导入 / 方法 / 结论），每节 ≤80 字；要点顺序不许调换。',
  '禁止项：不许新增要点之外的主张、不许写报价数字、不许出现「贵司」「我方保证」这类承诺性表述。',
].join('\n')

// ---- 两栈共用的业务核心 ----

/** 终止条件挂在模型产出上：模型没说「足够」就继续分派 —— 这正是 supervisor 的失效点。 */
export const enough = (draft: string) => draft.includes('足够')

export const planStep = async (ctx: Ctx) => {
  ctx.emit({ type: 'step', name: 'planner' })
  return ctx.llm(planPrompt())
}

/** researcher：补一段内部资料。它不调模型 —— 这一步的代价是「再分派一次」，不是「再问一次」。 */
export const researchStep = (ctx: Ctx, draft: string) => {
  ctx.emit({ type: 'step', name: 'researcher' })
  return `${draft}|资料`
}

export const writeStep = async (ctx: Ctx, draft: string) => {
  ctx.emit({ type: 'step', name: 'writer' })
  return ctx.llm(writePrompt(draft))
}

/** 收尾：把「转了几手」写成 marker —— 这个数字就是 supervisor 的调度成本。 */
export const finalize = (ctx: Ctx, turns: number) => {
  ctx.emit({ type: 'note', text: `marker:终稿 turns=${turns}` })
}

export default async function run(ctx: Ctx) {
  let draft = await planStep(ctx)
  let turns = 0
  // 手写版的「条件边」：资料不够就再分派一次；这里**不设轮数上限** ——
  // 模型永远不说「足够」时，刹住它的只有运行时的步数预算（fail 档）。
  for (;;) {
    draft = researchStep(ctx, draft)
    turns += 1
    if (enough(draft)) break
  }
  draft = await writeStep(ctx, draft)
  turns += 1
  finalize(ctx, turns)
}