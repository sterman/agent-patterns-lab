// LangGraph 栈（orchestration/loop-interop）：**反向回边**在图上就是两条边 ——
// quote → schedule（正向交棒）与 schedule → quote（回边，冲突未解时），后者带一个条件判断。
//
// 这里不用 `ctx.node()`：适配层只跟踪「上一个节点」这一条单链，而本页要展示的正是
// 「回边时 from 到底是谁」（schedule → quote，不是 quote → quote）。
// 于是节点自报 handoff（与页面根的显式 handoff 是同一条事实），事件流才不是一句假话。
// 交接 state（工艺卡 / 台账 / 交接次数）只在页面根 `scenario.ts` 有一份复原规则，图只搬运它。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import {
  closeWorkOrder,
  conflictDeltaE,
  draftCard,
  finalize,
  handBack,
  initialState,
  readOrder,
  scheduleRound,
  type LoopState,
} from '../../scenario'

export const agents = ['quote', 'schedule']
export const tools = ['reserve-capacity', 'check-dye-lot', 'issue-material', 'open-work-order']

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  human: (question: string) => Promise<boolean>
}

const S = Annotation.Root({
  // 交接 state 整体替换：复原规则在页面根，图里不做逐字段归并（归并逻辑只能有一份）
  st: Annotation<LoopState>({ reducer: (_, b) => b, default: () => initialState() }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode('quote', async (s) => {
      // loop 1：读订单 → 出工艺卡 → 交棒给排产
      const order = await readOrder(ctx, s.st)
      const st = await draftCard(ctx, s.st, order)
      ctx.emit({ type: 'handoff', from: 'quote', to: 'schedule' })
      return { st }
    })
    .addNode('schedule', async (s) => {
      // loop 2：排产 → 锁产能 → 冲突校验（是否解冲突由页面根的判据决定）
      await scheduleRound(ctx, s.st)
      return { st: s.st }
    })
    .addNode('handback', async (s) => {
      // 回边：问人 → 驳回就走 END；批准就出 v2 卡再交回排产（超上限时这里会抛错）
      const deltaE = conflictDeltaE(s.st)
      const st = await handBack(ctx, s.st, deltaE ?? 0)
      return { st }
    })
    .addNode('close', async (s) => {
      await closeWorkOrder(ctx, s.st)
      finalize(ctx, s.st)
      return {}
    })
    .addEdge(START, 'quote')
    .addEdge('quote', 'schedule')
    // 条件边：冲突解了就冲收尾，没解就走进反向回边（schedule → quote）
    .addConditionalEdges('schedule', (s: { st: LoopState }) => (conflictDeltaE(s.st) === null ? 'close' : 'handback'))
    // 回边的第二个分支：人驳回 → 结束（不排产）；批准 → 回 schedule 再来一轮
    .addConditionalEdges('handback', (s: { st: LoopState }) => (s.st.rejected ? END : 'schedule'))
    .addEdge('close', END)

  await g.compile().invoke({})
}