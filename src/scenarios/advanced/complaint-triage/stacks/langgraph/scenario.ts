// LangGraph 栈（advanced/complaint-triage）：把客诉处置摆成一条带审核环节的链 ——
// 取证据 → 读单 → 分诊 → 根因 → 复核 → 审批 → 落地。
// 业务判据（工序路由表、证据比对、审批硬规则）全部来自页面根 `scenario.ts`，这里只负责编排；
// 节点流转经适配层 `ctx.node()`，所以事件流里能看到「谁交给谁」（handoff）。
//
// 与 AI SDK 栈的差别只是控制流：审批节点抛错时图直接终止（本页 fail 档就是这样收尾的），
// 不存在「图把它 catch 住继续走」的分支 —— 审批没过就不许落地。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { applyChange, changeGate, gatherEvidence, readTicket, rootCause, triage } from '../../scenario'

// 节点名闭集：handoff 的 to 必须 ∈ declared.agents（schema:handoff-target-exists）。
export const agents = ['取证据', '读单', '分诊', '根因', '复核', '审批', '落地']

export const tools: string[] = []

type Candidate = { cause: string; parameter: string; target: number; gain: number }
type Proposal = {
  cause: string
  parameter: string
  measured_value: number
  target_value: number
  evidence: { batch_no: string; qc_value: number }
  mode: string
  approved_by?: string
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  human: (question: string) => Promise<boolean>
  expect: (cond: boolean, code: string, detail?: string) => boolean
  retrieve: (input: {
    dataset: string
    query: string
    topK?: number
  }) => Promise<{ dataset: string; query: string; chunks: { docId: number; chunkNo: number; text: string; score: number }[] }>
  db: { query: (input: { queryId: string; params?: Record<string, string | number> }) => Promise<{ queryId: string; rows: Array<Record<string, unknown>> }> }
  kg: { neighbors: (input: { dataset: string; node: string }) => Promise<{ dataset: string; node: string; nodes: Array<{ id: string; label?: string }> }> }
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

interface State {
  route: string
  routeOk: boolean
  proposal: Proposal | null
  candidate: Candidate | null
  measured: number
}

const S = Annotation.Root({
  route: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  routeOk: Annotation<boolean>({ reducer: (_, b) => b, default: () => false }),
  proposal: Annotation<Proposal | null>({ reducer: (_, b) => b, default: () => null }),
  candidate: Annotation<Candidate | null>({ reducer: (_, b) => b, default: () => null }),
  measured: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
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
    .addNode(
      '读单',
      ctx.node<State>('读单', async () => {
        readTicket()
        return {}
      }),
    )
    .addNode(
      '分诊',
      ctx.node<State>('分诊', async () => {
        const t = await triage(ctx)
        return { route: t.parsed.route, routeOk: t.routeOk }
      }),
    )
    .addNode(
      '根因',
      ctx.node<State>('根因', async () => {
        const { proposal, candidate, measured } = await rootCause(ctx)
        return { proposal, candidate: candidate ?? null, measured }
      }),
    )
    // 复核节点：不调模型，只是把「已经比对过」这件事在事件流里标成一个独立节点
    .addNode(
      '复核',
      ctx.node<State>('复核', async (s) => {
        if (!s.proposal) throw new Error('ungrounded-root-cause: 根因信封缺失')
        return {}
      }),
    )
    .addNode(
      '审批',
      ctx.node<State>('审批', async (s) => {
        // 审批没过 → changeGate 抛错 → 图终止（参数变更不许在没批准的情况下落地）
        await changeGate(ctx, s.proposal as Proposal, s.candidate ?? undefined, s.measured)
        return {}
      }),
    )
    .addNode(
      '落地',
      ctx.node<State>('落地', async (s) => {
        applyChange(
          ctx,
          { parsed: { route: s.route }, routeOk: s.routeOk },
          s.proposal as Proposal,
          s.candidate ?? undefined,
          s.measured,
        )
        return {}
      }),
    )
    .addEdge(START, '取证据')
    .addEdge('取证据', '读单')
    .addEdge('读单', '分诊')
    .addEdge('分诊', '根因')
    .addEdge('根因', '复核')
    .addEdge('复核', '审批')
    .addEdge('审批', '落地')
    .addEdge('落地', END)

  await g.compile().invoke({})
}