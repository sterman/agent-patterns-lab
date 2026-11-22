// LangGraph 栈（advanced/procurement-sourcing）：询价 → 汇并 → 比价 → 审批 →（条件边）下单。
// 「审批驳回」在图里是一条**条件边**（不是 try/catch）：驳回就走到 END，下单节点根本不进 ——
// 这正是框架栏省下的那句 if。业务公式与质量门判据全部来自页面根 `scenario.ts`。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { approveAndOrder, callTool, collectQuotes, gatherEvidence, qualityGate, scoreQuotes } from '../../scenario'

// 节点名闭集：handoff 的 to 必须 ∈ declared.agents（schema:handoff-target-exists）。
export const agents = ['取证据', '询价', '汇并', '审批', '下单']

export const tools = ['check-credit', 'issue-po']

interface Quote {
  supplier: string
  unit_price: number
  lead_time_days: number
  tiers: { min_qty: number; unit_price: number }[]
  score: number
  recommend: boolean
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  human: (question: string) => Promise<boolean>
  retrieve: (input: {
    dataset: string
    query: string
    topK?: number
  }) => Promise<{ dataset: string; query: string; chunks: { docId: number; chunkNo: number; text: string; score: number }[] }>
  db: { query: (input: { queryId: string; params?: Record<string, string | number> }) => Promise<{ queryId: string; rows: Array<Record<string, unknown>> }> }
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

interface State {
  quotes: Quote[]
  ledger: string
  usedSelfScore: boolean
  chosenSupplier: string
  chosenPrice: number
  chosenLead: number
  chosenLanded: number | null
  approved: boolean
}

const S = Annotation.Root({
  quotes: Annotation<Quote[]>({ reducer: (_, b) => b, default: () => [] }),
  ledger: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  usedSelfScore: Annotation<boolean>({ reducer: (_, b) => b, default: () => false }),
  chosenSupplier: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  chosenPrice: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  chosenLead: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  chosenLanded: Annotation<number | null>({ reducer: (_, b) => b, default: () => null }),
  approved: Annotation<boolean>({ reducer: (_, b) => b, default: () => false }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '取证据',
      ctx.node<State>('取证据', async () => {
        await gatherEvidence(ctx)
        return {}
      }),
    )
    // 三家并行询价在一个节点里跑（Promise.all）：图只管「谁下一个」，并发粒度在节点内部
    .addNode(
      '询价',
      ctx.node<State>('询价', async () => ({ quotes: await collectQuotes(ctx) })),
    )
    .addNode(
      '汇并',
      ctx.node<State>('汇并', async (s) => {
        const { chosen, usedSelfScore, ledger } = scoreQuotes(s.quotes)
        return {
          ledger,
          usedSelfScore,
          chosenSupplier: chosen.q.supplier,
          chosenPrice: chosen.q.unit_price,
          chosenLead: chosen.q.lead_time_days,
          chosenLanded: chosen.landed,
        }
      }),
    )
    .addNode(
      '审批',
      ctx.node<State>('审批', async (s) => {
        const chosenQuote = s.quotes.find((q) => q.supplier === s.chosenSupplier) as Quote
        // 驳回时 approveAndOrder 已发 guard.block 并返回 false → 条件边走到 END
        const ordered = await approveAndOrder(ctx, { q: chosenQuote, landed: s.chosenLanded }, s.ledger, s.usedSelfScore)
        return { approved: ordered }
      }),
    )
    .addNode(
      '下单',
      ctx.node<State>('下单', async (s) => {
        // approveAndOrder 已经发过 marker 与 issue-po；这里补质量门（比价信号的可复算性）
        qualityGate(ctx, s.quotes, { q: s.quotes.find((q) => q.supplier === s.chosenSupplier) as Quote })
        return {}
      }),
    )
    .addEdge(START, '取证据')
    .addEdge('取证据', '询价')
    .addEdge('询价', '汇并')
    .addEdge('汇并', '审批')
    // 条件边：批准才下单，驳回直接收尾（不静默继续下单）
    .addConditionalEdges('审批', (s: State) => (s.approved ? '下单' : END))
    .addEdge('下单', END)

  await g.compile().invoke({})
}

/** 工具白名单校验也从这里转出一份，两个栈共用同一份实现（避免某栈绕过 callTool）。 */
export { callTool }