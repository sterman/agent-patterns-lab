// Supervisor（框架栏）：用 LangGraph 的图定义把「谁下一个」交给状态机，
// 而不是手写一串 if。状态、条件边、可恢复点都由框架提供 —— 这是它省下的样板。
//
// 业务形态：投标材料流水线 —— planner 列章节要点、researcher 补内部资料、writer 成稿；
// 「资料够不够」这条终止条件挂在 planner 的产出上（末尾必须出现「· 足够」），
// 于是整个流程能不能收尾，取决于模型肯不肯说「足够」。
import { StateGraph, Annotation, START, END } from '@langchain/langgraph'

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  draft: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  turns: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
})

export const agents = ['planner', 'researcher', 'writer']

// planner 的输入形状：需求文档号 + 甲方评分项；termination 信号就藏在它的输出末尾。
const planPrompt = () => [
  '列出要点',
  '你是渠道运营部的投标材料计划员。上游：技术标需求；下游：资料补全与成稿。',
  '输入：{rfp_id=RFP-2026-0912, client=某城商行, scoring_items=3, deadline=2026-12-05}。',
  '本步只列章节要点：一行一个、不超过 5 行、每行 ≤12 字，不展开内容。',
  '资料足够覆盖甲方评分项时，在最后一行以「· 足够」结尾；不够就不要写这两个字。',
  '禁止项：不许列报价数字（商务单独出）、不许写「待定」、不许超过 5 行。',
].join('\n')

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode('planner', ctx.node('planner', async () => ({ draft: await ctx.llm(planPrompt()) })))
    .addNode('researcher', ctx.node('researcher', async (s) => ({ turns: s.turns + 1, draft: `${s.draft}|资料` })))
    .addNode('writer', ctx.node('writer', async (s) => ({ turns: s.turns + 1, draft: await ctx.llm(writePrompt(s.draft)) })))
    .addEdge(START, 'planner')
    .addEdge('planner', 'researcher')
    // 终止条件取决于模型产出：模型没说「足够」就继续分派 —— 这正是 supervisor 的失效点
    .addConditionalEdges('researcher', (s) => (s.draft.includes('足够') ? 'writer' : 'researcher'))
    .addEdge('writer', END)

  const app = g.compile()
  const out = await app.invoke({})
  ctx.emit({ type: 'note', text: `marker:终稿 turns=${out.turns}` })
}

// writer：把要点扩成正文，评标专家按章节打分，所以顺序与篇幅都要守住。
const writePrompt = (draft: string) => [
  `扩写：${draft}`,
  '你是投标材料撰写人，产物直接进标书正文，读者是甲方评标专家。',
  '输出硬约束：按要点顺序写，三个小标题（导入 / 方法 / 结论），每节 ≤80 字；要点顺序不许调换。',
  '禁止项：不许新增要点之外的主张、不许写报价数字、不许出现「贵司」「我方保证」这类承诺性表述。',
].join('\n')