// Supervisor（框架栏）：用 LangGraph 的图定义把「谁下一个」交给状态机，
// 而不是手写一串 if。状态、条件边、可恢复点都由框架提供 —— 这是它省下的样板。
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

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode('planner', ctx.node('planner', async () => ({ draft: await ctx.llm('列出要点') })))
    .addNode('researcher', ctx.node('researcher', async (s) => ({ turns: s.turns + 1, draft: `${s.draft}|资料` })))
    .addNode('writer', ctx.node('writer', async (s) => ({ turns: s.turns + 1, draft: await ctx.llm(`扩写：${s.draft}`) })))
    .addEdge(START, 'planner')
    .addEdge('planner', 'researcher')
    // 终止条件取决于模型产出：模型没说「足够」就继续分派 —— 这正是 supervisor 的失效点
    .addConditionalEdges('researcher', (s) => (s.draft.includes('足够') ? 'writer' : 'researcher'))
    .addEdge('writer', END)

  const app = g.compile()
  const out = await app.invoke({})
  ctx.emit({ type: 'note', text: `marker:终稿 turns=${out.turns}` })
}
