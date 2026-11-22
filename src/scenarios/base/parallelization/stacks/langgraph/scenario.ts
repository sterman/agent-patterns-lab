// LangGraph 栈（页 3 · 并行化）：三个分支由**同一层的三个节点**表达 ——
// 一个节点同时连出三条边，框架在同一超步里并发跑它们，再把三条结果汇到归并节点。
// 隐含依赖（导语要引用事实分支的数字）不写在图里，所以归并处仍然要自己校验。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { CAPTION_PROMPT, FACT_PROMPT, LEAD_PROMPT } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['分派', '事实', '导语', '配图', '归并']

interface State {
  fact: string
  lead: string
  caption: string
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  fact: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  lead: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
  caption: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '分派',
      ctx.node<State>('分派', async () => {
        ctx.emit({ type: 'step', name: '并行：3 个分支' })
        return {}
      }),
    )
    .addNode('事实', ctx.node<State>('事实', async () => ({ fact: await ctx.llm(FACT_PROMPT) })))
    .addNode('导语', ctx.node<State>('导语', async () => ({ lead: await ctx.llm(LEAD_PROMPT) })))
    .addNode('配图', ctx.node<State>('配图', async () => ({ caption: await ctx.llm(CAPTION_PROMPT) })))
    .addNode(
      '归并',
      ctx.node<State>('归并', async (s) => {
        ctx.emit({ type: 'step', name: '归并：3 个分支' })
        ctx.emit({ type: 'note', text: `导语=${s.lead} [marker:归并完成]` })
        // 归并校验：导语必须建立在事实上。隐藏依赖被打断时，这里就是它暴露的地方。
        const merged = s.lead.includes(s.fact)
        if (!merged) ctx.emit({ type: 'guard.block', rule: 'hidden-branch-dependency' })
        ctx.expect(merged, 'hidden-branch-dependency', '导语分支拿不到事实分支的输出')
        ctx.emit({ type: 'note', text: `配图=${s.caption}` })
        return {}
      }),
    )
    .addEdge(START, '分派')
    // 一个节点连出三条边 = 同一超步里并发执行（框架负责调度，页面不再写 Promise.all）
    .addEdge('分派', '事实')
    .addEdge('分派', '导语')
    .addEdge('分派', '配图')
    .addEdge('事实', '归并')
    .addEdge('导语', '归并')
    .addEdge('配图', '归并')
    .addEdge('归并', END)

  await g.compile().invoke({})
}