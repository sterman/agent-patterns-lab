// LangGraph 栈（页 4 · 评测-优化）：循环用**条件边**表达 —— 评审节点给出分数，
// 分数够了进定稿节点，不够就回改写节点再评一次。循环的刹车仍然是裁判自己（同源裁判 = 本页缺陷）。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { critiquePrompt, draftPrompt, rewritePrompt } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['起草', '评审', '改写', '定稿']

interface State {
  draft: string
  score: number
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  draft: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  score: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode('起草', ctx.node<State>('起草', async () => ({ draft: await ctx.llm(draftPrompt()), score: 0 })))
    .addNode(
      '评审',
      ctx.node<State>('评审', async (s) => {
        const critique = await ctx.llm(critiquePrompt(s.draft))
        const m = critique.match(/score=(\d+)/)
        const score = m ? Number(m[1]) : 0
        ctx.emit({ type: 'note', text: `评审 score=${score}` })
        return { score }
      }),
    )
    .addNode('改写', ctx.node<State>('改写', async (s) => ({ draft: await ctx.llm(rewritePrompt(s.draft)) })))
    .addNode(
      '定稿',
      ctx.node<State>('定稿', async (s) => {
        ctx.emit({ type: 'note', text: `${s.draft} [marker:终稿 score=${s.score}]` })
        // 质量门（silent）：分数从没降过，稿子却把要点丢了 —— 同源裁判给的是噪音
        if (!s.draft.includes('要点')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:revision-degraded' })
        return {}
      }),
    )
    .addEdge(START, '起草')
    .addEdge('起草', '评审')
    // 终止条件挂在裁判身上：它说到 10 分才停（手写栈里是 while (score < 10)）
    .addConditionalEdges('评审', (s: State) => (s.score >= 10 ? '定稿' : '改写'))
    .addEdge('改写', '评审')
    .addEdge('定稿', END)

  await g.compile().invoke({})
}