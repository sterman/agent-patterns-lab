// LangGraph 栈（页 9 · HITL）：逐条审批是**自环条件边** —— 一张审批卡一个回合，
// 每回合都走 `ctx.human`（ask/answer 成对），批完才进汇总节点。
// 审批疲劳与栈无关：人工通道怎么接、谁批的，图不管；它只保证每条都过一遍人。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { OPS, summaryPrompt } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['逐条审批', '汇总', '质量门']

interface Decision {
  id: string
  approved: boolean
}

interface State {
  decisions: Decision[]
  cursor: number
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  human: (question: string) => Promise<boolean>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  decisions: Annotation<Decision[]>({ reducer: (_, b) => b, default: () => [] }),
  cursor: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '逐条审批',
      ctx.node<State>('逐条审批', async (s) => {
        const op = OPS[s.cursor]
        // 每条都要人批：hitl.ask / hitl.answer 成对出现，审批本身不调模型
        const approved = await ctx.human(op.question)
        ctx.emit({ type: 'step', name: `审批 ${op.id}：${approved ? '放行' : '驳回'}` })
        return { decisions: [...s.decisions, { id: op.id, approved }], cursor: s.cursor + 1 }
      }),
    )
    .addNode(
      '汇总',
      ctx.node<State>('汇总', async (s) => {
        const approvedCount = s.decisions.filter((d) => d.approved).length
        await ctx.llm(summaryPrompt(approvedCount, s.decisions.length, s.decisions))
        return {}
      }),
    )
    .addNode(
      '质量门',
      ctx.node<State>('质量门', async (s) => {
        const approvedCount = s.decisions.filter((d) => d.approved).length
        const riskyApproved = s.decisions.some((d) => d.approved && OPS.some((o) => o.id === d.id && o.risky))
        if (riskyApproved) {
          // 安静失效：审批全部放行，流程照常收尾，只有质量门记得那条不该过的被过了
          ctx.emit({ type: 'note', text: `marker:审批全放行 ${approvedCount}/${s.decisions.length}` })
          ctx.emit({ type: 'guard.block', rule: 'quality-gate:approval-fatigue' })
        } else {
          ctx.emit({ type: 'note', text: `marker:审批有驳回 ${s.decisions.length - approvedCount}/${s.decisions.length}` })
        }
        return {}
      }),
    )
    .addEdge(START, '逐条审批')
    // 审批卡还没批完就回到自己（自环），批完进汇总
    .addConditionalEdges('逐条审批', (s: State) => (s.cursor < OPS.length ? '逐条审批' : '汇总'))
    .addEdge('汇总', '质量门')
    .addEdge('质量门', END)

  await g.compile().invoke({})
}