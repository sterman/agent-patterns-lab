// LangGraph 栈（advanced/self-consistency）：采样循环 = **自环条件边** ——
// 前两票一致就走到裁决，否则回到采样节点再抽一票；抽满 SAMPLES 也去裁决。
// 「票一分裂就转人工」这条判据来自页面根 `scenario.ts`（两栈共用）；这里只负责循环形状。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { audit, earlyStop, finalize, sample, shouldContinue } from '../../scenario'

// 节点名闭集：handoff 的 to 必须 ∈ declared.agents（schema:handoff-target-exists）。
export const agents = ['采样', '裁决']

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

interface State {
  votes: string[]
}

const S = Annotation.Root({
  // 票池用 concat 归并：每轮采样只追加一票（不覆盖前几票）
  votes: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '采样',
      ctx.node<State>('采样', async (s) => ({ votes: [await sample(ctx, s.votes.length + 1)] })),
    )
    .addNode(
      '裁决',
      ctx.node<State>('裁决', async (s) => {
        // 分裂：guard.block + expect 抛错（mock 档）；一致：继续做算式复核
        if (!finalize(ctx, s.votes)) return {}
        audit(ctx, s.votes)
        return {}
      }),
    )
    .addEdge(START, '采样')
    // 自环条件边：还要继续抽就回采样，否则去裁决
    .addConditionalEdges('采样', (s: State) => (shouldContinue(s.votes) ? '采样' : '裁决'))
    .addEdge('裁决', END)

  await g.compile().invoke({})
}

/** 早停判据从核心转出（两个栈共用同一份实现，避免某栈自己写一遍「两票一致」）。 */
export { earlyStop }