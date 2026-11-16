// LangGraph 栈（orchestration/supervisor）：用图定义把「谁下一个」交给状态机，
// 而不是手写一串 if。状态、条件边、可恢复点都由框架提供 —— 这是它省下的样板。
// 节点经适配层 `ctx.node()` 包装（step/handoff 由它发），业务文案来自页面根 `scenario.ts`。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { enough, finalize, planPrompt, writePrompt } from '../../scenario'

export const agents = ['planner', 'researcher', 'writer']

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

interface State {
  draft: string
  turns: number
}

const S = Annotation.Root({
  draft: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  turns: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode('planner', ctx.node<State>('planner', async () => ({ draft: await ctx.llm(planPrompt()) })))
    .addNode('researcher', ctx.node<State>('researcher', async (s) => ({ turns: s.turns + 1, draft: `${s.draft}|资料` })))
    .addNode('writer', ctx.node<State>('writer', async (s) => ({ turns: s.turns + 1, draft: await ctx.llm(writePrompt(s.draft)) })))
    .addEdge(START, 'planner')
    .addEdge('planner', 'researcher')
    // 终止条件取决于模型产出：模型没说「足够」就继续分派 —— 这正是 supervisor 的失效点
    .addConditionalEdges('researcher', (s: State) => (enough(s.draft) ? 'writer' : 'researcher'))
    .addEdge('writer', END)

  const app = g.compile()
  const out = await app.invoke({})
  finalize(ctx, out.turns)
}