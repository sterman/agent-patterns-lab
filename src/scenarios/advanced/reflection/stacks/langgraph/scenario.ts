// LangGraph 栈（advanced/reflection）：评审循环 = **回边 + 条件边** ——
// 「裁判说通过了吗」是唯一出口：通过就收尾，不通过就回改写节点再交评审。
// 循环上限仍然**不写进图**（和手写版一样）：能刹住无出口循环的只有运行时的步数预算。
// 判据（用哪把尺子、缺什么算缺）全部来自页面根 `scenario.ts`。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { chooseRuler, draftOf, finalize, judgeRound, revise } from '../../scenario'

// 节点名闭集：handoff 的 to 必须 ∈ declared.agents（schema:handoff-target-exists）。
export const agents = ['选尺子', '出稿', '评审', '改写', '收尾']

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

interface State {
  hasExternal: boolean
  draft: string
  round: number
  passed: boolean
}

const S = Annotation.Root({
  hasExternal: Annotation<boolean>({ reducer: (_, b) => b, default: () => false }),
  draft: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  round: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  passed: Annotation<boolean>({ reducer: (_, b) => b, default: () => false }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '选尺子',
      ctx.node<State>('选尺子', async () => ({ hasExternal: await chooseRuler(ctx) })),
    )
    .addNode(
      '出稿',
      ctx.node<State>('出稿', async () => ({ draft: await draftOf(ctx) })),
    )
    .addNode(
      '评审',
      ctx.node<State>('评审', async (s) => ({ passed: await judgeRound(ctx, s.hasExternal, s.draft) })),
    )
    .addNode(
      '改写',
      ctx.node<State>('改写', async (s) => ({ draft: await revise(ctx, s.draft), round: s.round + 1 })),
    )
    .addNode(
      '收尾',
      ctx.node<State>('收尾', async (s) => {
        finalize(ctx, s.hasExternal, s.draft, s.round)
        return {}
      }),
    )
    .addEdge(START, '选尺子')
    .addEdge('选尺子', '出稿')
    .addEdge('出稿', '评审')
    // 条件边：裁判通过就收尾，不通过就改写 → 回边再评审（图里不设轮数上限）
    .addConditionalEdges('评审', (s: State) => (s.passed ? '收尾' : '改写'))
    .addEdge('改写', '评审')
    .addEdge('收尾', END)

  await g.compile().invoke({})
}