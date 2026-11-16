// LangGraph 栈（页 10 · 成本预算）：五节发布说明 = 自环条件边上的五个回合，
// 预算记账写在节点里 —— 框架不替你记账，记账口径漏了哪一半，预算就永远不会撞线。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { BUDGET_CHARS, PLAN, sectionPrompt } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['逐节撰写', '审计']

interface State {
  cursor: number
  promptChars: number
  outputChars: number
  sections: number
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  cursor: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  promptChars: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  outputChars: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  sections: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '逐节撰写',
      ctx.node<State>('逐节撰写', async (s) => {
        const prompt = sectionPrompt(PLAN[s.cursor])
        const out = await ctx.llm(prompt)
        const promptChars = s.promptChars + prompt.length
        const outputChars = s.outputChars + out.length
        const sections = s.sections + 1
        ctx.emit({ type: 'note', text: `预算记账（只记输入）：${promptChars}/${BUDGET_CHARS}` })
        // 刹车只看输入字符：输出那一半没记进来，所以它几乎不可能先撞线
        return { cursor: s.cursor + 1, promptChars, outputChars, sections }
      }),
    )
    .addNode(
      '审计',
      ctx.node<State>('审计', async (s) => {
        // 末尾按真值校对：真实成本 = 输入 + 输出（与事件流里 promptChars + outputChars 的合计同一口径）
        const measured = s.promptChars + s.outputChars
        ctx.emit({
          type: 'note',
          text: `marker:成本口径 输入=${s.promptChars} 输出=${s.outputChars} 合计=${measured} 预算=${BUDGET_CHARS} 段=${s.sections}`,
        })
        // 质量门（silent）：预算检查漏了输出 → 循环没被拦住 → 审计才发现早已超支
        if (measured > BUDGET_CHARS) ctx.emit({ type: 'guard.block', rule: 'quality-gate:unmeasured-cost' })
        return {}
      }),
    )
    .addEdge(START, '逐节撰写')
    // 两种收手方式都在边上：预算撞线（只看输入）或者五节写完
    .addConditionalEdges('逐节撰写', (s: State) => (s.promptChars >= BUDGET_CHARS || s.cursor >= PLAN.length ? '审计' : '逐节撰写'))
    .addEdge('审计', END)

  await g.compile().invoke({})
}