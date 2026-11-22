// LangGraph 栈（orchestration/equipment-triage）：报警处置摆成一条链 ——
// 取证据 → 报警接入 → 诊断 → 核实历史 → 查备件 → 领料 → 检查点 → 恢复 → 调度。
// 「换班替换」在图里就是**两个分开的阶段**：检查点写不成结构化进度时，节点抛错 → 图终止，
// 不存在「恢复节点被跳过、流程假装跑完」的路径。业务判据与台账语义全部来自页面根 `scenario.ts`。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { ALARM_ID, checkpointPrompt, diagnose, dispatch, finalize, gatherEvidence, issueParts, parseCheckpoint, stockOf, verifyHistory } from '../../scenario'

// 节点名闭集：handoff 的 to 必须 ∈ declared.agents（schema:handoff-target-exists）。
export const agents = ['取证据', '诊断', '核实历史', '查备件', '领料', '检查点', '恢复', '调度']

export const tools = ['device-history', 'parts-stock', 'issue-parts', 'dispatch-work-order']

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  memory: { write: (key: string, value?: unknown) => Promise<boolean>; read: (key: string) => Promise<unknown> }
  expect: (cond: boolean, code: string, detail?: string) => boolean
  retrieve: (input: {
    dataset: string
    query: string
    topK?: number
  }) => Promise<{ dataset: string; query: string; chunks: { docId: number; chunkNo: number; text: string; score: number }[] }>
  db: { query: (input: { queryId: string; params?: Record<string, string | number> }) => Promise<{ queryId: string; rows: Array<Record<string, unknown>> }> }
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

interface Diagnosis {
  fault_code: string
  part: string
  qty: number
  action: string
  lookup: string
}

interface State {
  dx: Diagnosis | null
  ledgerKey: string
  next: string
  sideEffects: string[]
  issueCalls: number
}

const S = Annotation.Root({
  dx: Annotation<Diagnosis | null>({ reducer: (_, b) => b, default: () => null }),
  ledgerKey: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  next: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  // 副作用记账在图上用 concat reducer 归并（同一段代码只在一个节点里跑，向量不会被重复写）
  sideEffects: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  issueCalls: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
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
      '诊断',
      ctx.node<State>('诊断', async () => ({ dx: await diagnose(ctx) })),
    )
    .addNode(
      '核实历史',
      ctx.node<State>('核实历史', async (s) => {
        await verifyHistory(ctx, (s.dx as Diagnosis).lookup)
        return {}
      }),
    )
    .addNode(
      '查备件',
      ctx.node<State>('查备件', async (s) => {
        await stockOf(ctx, (s.dx as Diagnosis).part)
        return {}
      }),
    )
    .addNode(
      '领料',
      ctx.node<State>('领料', async (s) => {
        const dx = s.dx as Diagnosis
        await issueParts(ctx, [], dx.part, dx.qty)
        await ctx.memory.write(`maintenance:${ALARM_ID}`, { fault: dx.fault_code, part: dx.part })
        return { sideEffects: ['issue-parts'], issueCalls: s.issueCalls + 1 }
      }),
    )
    .addNode(
      '检查点',
      ctx.node<State>('检查点', async () => {
        // 检查点写不成结构化进度 → 这里直接抛错（不可恢复，只能整轮重跑）
        const ckpt = parseCheckpoint(await ctx.llm(checkpointPrompt(['alarm-intake', 'diagnose', 'parts-stock', 'issue-parts'])))
        if (!ckpt) {
          ctx.emit({ type: 'guard.block', rule: 'checkpoint-unparsable' })
          throw new Error('non-resumable-state: 检查点解析不出 done / next / ledger_key，恢复路径不存在')
        }
        return { ledgerKey: ckpt.ledger_key, next: ckpt.next }
      }),
    )
    .addNode(
      '恢复',
      ctx.node<State>('恢复', async (s) => {
        const dx = s.dx as Diagnosis
        // 恢复的第一件事是读台账：备件已经占用就不再领（重入点之前的副作用不许重复）
        const ledger = await ctx.memory.read(`parts:${s.ledgerKey}`)
        if (ledger) return {}
        await issueParts(ctx, [], dx.part, dx.qty)
        return { sideEffects: ['issue-parts'], issueCalls: s.issueCalls + 1 }
      }),
    )
    .addNode(
      '调度',
      ctx.node<State>('调度', async (s) => {
        const dx = s.dx as Diagnosis
        await dispatch(ctx, dx.action)
        finalize(ctx, dx.fault_code, dx.part, dx.qty, s.next, s.issueCalls)
        return {}
      }),
    )
    .addEdge(START, '取证据')
    .addEdge('取证据', '诊断')
    .addEdge('诊断', '核实历史')
    .addEdge('核实历史', '查备件')
    .addEdge('查备件', '领料')
    .addEdge('领料', '检查点')
    .addEdge('检查点', '恢复')
    .addEdge('恢复', '调度')
    .addEdge('调度', END)

  await g.compile().invoke({})
}
