// LangGraph 栈（页 5 · ReAct）：工具循环 = 选工具节点的**自环条件边** ——
// 模型选了不认识的名字就回到自己再问一次，运行时步数预算兜底（图本身不设循环上限）。
// 工具结果可不可核验仍由页面自己判：框架只负责调度，不负责「这条事实能不能用」。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { pickPrompt, tools } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['选工具', '调工具']

interface State {
  pick: string
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

// 工具声明必须从**入口**转出：runtime 的 declared 取自入口模块的命名导出（schema:tool-name-declared）
export { tools }

const S = Annotation.Root({
  pick: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '选工具',
      ctx.node<State>('选工具', async () => {
        // 模型侧唯一的旋钮：同一个 prompt，不同档返回不同的工具名。
        const pick = (await ctx.llm(pickPrompt())).trim()
        return { pick }
      }),
    )
    .addNode(
      '调工具',
      ctx.node<State>('调工具', async (s) => {
        const args =
          s.pick === 'lookup'
            ? { sku: '10086', warehouse: 'SH-01', fields: ['on_hand', 'in_transit', 'daily_sales_30d'], source: 'wms' }
            : { expression: 'on_hand + in_transit - daily_sales_30d * 7' }
        const out = await ctx.tool(s.pick, args)
        // 可核验 = 工具结果带来源字段。没有来源的结果不能被当成事实往下一步传。
        const verifiable = out.includes('"source"')
        if (!verifiable) ctx.emit({ type: 'guard.block', rule: 'unverifiable-tool-result' })
        // mock 档这里直接抛错收场；live 档降级成 live-drift 后返回 false —— 两条路都不再往下走
        if (!ctx.expect(verifiable, 'unverifiable-tool-result', '工具结果没有来源字段，不能当作事实')) return {}
        ctx.emit({ type: 'note', text: `marker:react 收尾 tool=${s.pick}` })
        return {}
      }),
    )
    .addEdge(START, '选工具')
    // 认不出工具名就再问一次（自环）；认得出就去调工具。调完即收尾 —— 本页只有一个工具回合。
    .addConditionalEdges('选工具', (s: State) => (tools.includes(s.pick) ? '调工具' : '选工具'))
    .addEdge('调工具', END)

  await g.compile().invoke({})
}