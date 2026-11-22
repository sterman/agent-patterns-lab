// LangGraph 栈（advanced/rag）：把「改检索词 → 检索 → 作答 → 质量门」摆成一条链。
// 业务文案、检索校验、质量门判据全部来自页面根 `scenario.ts`（两栈共用一份，不复制第二份），
// 这里只负责**控制流**：四段各自是一个节点，节点流转经适配层 `ctx.node()`（step/handoff 由此发出）。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { SCOPE, composeAnswer, fetchEvidence, finalize, planQuery } from '../../scenario'

// 节点名闭集：handoff 的 to 必须 ∈ declared.agents（schema:handoff-target-exists）。
export const agents = ['改检索词', '检索', '作答', '质量门']

export const tools: string[] = []

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  retrieve: (input: {
    dataset: string
    query: string
    topK?: number
  }) => Promise<{ dataset: string; query: string; chunks: { docId: number; chunkNo: number; text: string; score: number }[] }>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

/** 检索状态：图里流动的就是「查哪个库、命中什么、答了什么」。 */
interface State {
  dataset: string
  query: string
  evidence: string
  hitCount: number
  answer: string
}

const S = Annotation.Root({
  dataset: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  query: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  evidence: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  hitCount: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  answer: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '改检索词',
      ctx.node<State>('改检索词', async () => {
        const plan = await planQuery(ctx)
        return { dataset: plan.dataset, query: plan.query }
      }),
    )
    .addNode(
      '检索',
      ctx.node<State>('检索', async (s) => {
        const { evidence, hitCount } = await fetchEvidence(ctx, { dataset: s.dataset, query: s.query })
        return { evidence, hitCount }
      }),
    )
    .addNode(
      '作答',
      ctx.node<State>('作答', async (s) => ({ answer: await composeAnswer(ctx, s.evidence, s.hitCount) })),
    )
    // 质量门是纯判据节点：不调模型，只把「答案能不能被检索原文核对」落成类型化证据
    .addNode(
      '质量门',
      ctx.node<State>('质量门', async (s) => {
        finalize(ctx, s.answer, s.evidence, s.hitCount)
        return {}
      }),
    )
    .addEdge(START, '改检索词')
    .addEdge('改检索词', '检索')
    .addEdge('检索', '作答')
    .addEdge('作答', '质量门')
    .addEdge('质量门', END)

  await g.compile().invoke({})
}

/** 检索条数的上限常量从核心转出，避免两个栈各写一份 3。 */
export const topK = SCOPE.topK