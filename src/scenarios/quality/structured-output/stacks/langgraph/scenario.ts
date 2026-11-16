// LangGraph 栈（页 7 · 结构化输出）：一次模型调用一个节点，解析与字段校验各是图上的一步。
// 语法层崩溃仍然抛出去（框架不接、页面也不接 —— 本页教学点就是「没有校验/重试」）。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { PROMPT } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['抽取', '解析与校验']

interface State {
  raw: string
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  raw: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode('抽取', ctx.node<State>('抽取', async () => ({ raw: await ctx.llm(PROMPT) })))
    .addNode(
      '解析与校验',
      ctx.node<State>('解析与校验', async (s) => {
        let parsed: unknown
        try {
          parsed = JSON.parse(s.raw)
        } catch (e) {
          // 具名包装：运行时只把 `error: ` + 原 message 收成 note，不包装就取不到本页的定位证据。
          // **这不是教学断言而是真异常**（语法层崩溃，没人接得住）：live 档也照样 error。
          throw new Error('json-parse-failed: ' + (e as Error).message)
        }
        const obj = parsed as Record<string, unknown> | null
        // 语义层：键名/类型漂移。字段校验比对的是模型的输出形状。
        const shapeOk = typeof obj?.name === 'string' && Array.isArray(obj?.skills)
        if (!shapeOk) ctx.emit({ type: 'guard.block', rule: 'schema-mismatch' })
        if (!ctx.expect(shapeOk, 'schema-mismatch', '键名或类型漂移')) return {}
        ctx.emit({ type: 'note', text: 'marker:structured 一轮通过' })
        return {}
      }),
    )
    .addEdge(START, '抽取')
    .addEdge('抽取', '解析与校验')
    .addEdge('解析与校验', END)

  await g.compile().invoke({})
}