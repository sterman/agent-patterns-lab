// LangGraph 栈（页 2 · 路由）：分流用**条件边**表达 —— 分类节点只产出标签，
// 走哪条处理线由边的判据决定，不需要手写 if/else 串。
// 三条处理线各是一个节点（各自的专属提示词从页面根 `scenario.ts` import，不另写一份）。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { HANDLERS, TICKET, classifyPrompt, type Route } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['分类', '退款线', '物流线', '技术线', '质量门']

interface State {
  route: Route
  answer: string
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  route: Annotation<Route>({ reducer: (_, b) => b, default: () => 'tech' as Route }),
  answer: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
})

export default async function run(ctx: Ctx) {
  // 三条线的处理节点同形：专属提示词 + 工单原文 → 答复 → 记一条本页标记
  const handler = (route: Route) => async () => {
    const answer = await ctx.llm(`${HANDLERS[route]}\n工单原文：\n${TICKET}`)
    ctx.emit({ type: 'note', text: `${answer} [marker:路由完成]` })
    return { answer }
  }

  const g = new StateGraph(S)
    .addNode(
      '分类',
      ctx.node<State>('分类', async () => {
        // 第一次调用只做分类：产出一个标签，没有置信度、也没有第二意见。
        const cls = (await ctx.llm(classifyPrompt())).trim()
        const route: Route = cls in HANDLERS ? (cls as Route) : 'tech'
        ctx.emit({ type: 'step', name: `路由：${route}` })
        return { route }
      }),
    )
    .addNode('退款线', ctx.node<State>('退款线', handler('refund')))
    .addNode('物流线', ctx.node<State>('物流线', handler('logistics')))
    .addNode('技术线', ctx.node<State>('技术线', handler('tech')))
    .addNode(
      '质量门',
      ctx.node<State>('质量门', async (s) => {
        // 质量门检查的是结果形状（这张工单是退款诉求，答复必须带工单号），不是分类器自己说它几分。
        // 走错线时这条会响，但流程已经走完 —— 本页的失效是 silent。
        if (!s.answer.includes('ticket=')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:misrouted' })
        return {}
      }),
    )
    .addEdge(START, '分类')
    // 分流就是这条条件边：判据写在边上，三条线各接一个节点
    .addConditionalEdges('分类', (s: State) => (s.route === 'refund' ? '退款线' : s.route === 'logistics' ? '物流线' : '技术线'))
    .addEdge('退款线', '质量门')
    .addEdge('物流线', '质量门')
    .addEdge('技术线', '质量门')
    .addEdge('质量门', END)

  await g.compile().invoke({})
}