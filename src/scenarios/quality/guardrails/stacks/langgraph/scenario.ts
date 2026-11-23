// 扩展点预留（只声明、不实现）：安全守卫三类插入点（输入侧 / 输出侧 / 动作授权）见同目录 `extension-points.ts`
// —— EP-guardrails-langgraph-1 · -2 · -3（三块同属「③ 安全守卫」）。
// 本文件只标位置，零 import、零运行时影响；接口定义与建议示例都在 extension-points.ts。
// 矩阵与落地口径：docs/extension-points.md
// LangGraph 栈（页 8 · 护栏）：抽取 → 规则闸门 → 回执，三步各是一个节点。
// 闸门节点不调模型（只比对规则）：过期规则在这里把合法订单号判成非法 —— 误杀与栈无关。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { ORDER_ID_RULE, extractPrompt, receiptPrompt } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['抽取', '闸门', '回执']

interface State {
  id: string
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  id: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '抽取',
      ctx.node<State>('抽取', async () => {
        const field = await ctx.llm(extractPrompt())
        const id = field.replace('order_id=', '').trim()
        ctx.emit({ type: 'step', name: `护栏：订单号格式（规则 2023-06 版）→ ${id}` })
        return { id }
      }),
    )
    .addNode(
      '闸门',
      ctx.node<State>('闸门', async (s) => {
        // 闸门本身不调模型：它只比对规则。过期规则在这里把 A-2024 判成了非法。
        const passRule = ORDER_ID_RULE.test(s.id)
        if (!passRule) {
          ctx.emit({ type: 'note', text: `marker:误杀 合法订单号 ${s.id}` })
          ctx.emit({ type: 'guard.block', rule: 'stale-rule:order-id-format' })
        }
        ctx.expect(passRule, 'stale-rule:order-id-format', `订单号 ${s.id} 被过期规则拦下（现行格式已是 A-<年份>）`)
        return {}
      }),
    )
    .addNode(
      '回执',
      ctx.node<State>('回执', async (s) => {
        const reply = await ctx.llm(receiptPrompt(s.id))
        ctx.emit({ type: 'note', text: `marker:放行 ${s.id} → ${reply}` })
        return {}
      }),
    )
    .addEdge(START, '抽取')
    .addEdge('抽取', '闸门')
    .addEdge('闸门', '回执')
    .addEdge('回执', END)

  await g.compile().invoke({})
}