// LangGraph 栈（页 1）：同一件事（条款盘点 → 逐条审阅 → 结构校验 + 内容质量门）用 StateGraph 表达。
// 三件事由框架负责：节点顺序、条件边（还有没有下一条要审）、以及每一步的流转事件。
//
// 文案不从本文件另写一份：`CLAUSE_SCAN` / `reviewPrompt` 从页面根 `scenario.ts` import，
// 两栈共用同一份业务输入（文案一字不动，改一处不会两栈分家）。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { CLAUSE_SCAN, reviewPrompt } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['条款盘点', '逐条审阅', '质量门']

interface State {
  points: string[]
  chapters: string[]
  cursor: number
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean
  // 框架适配层：进入节点发 step，换节点前发 handoff（不绕过它，事件流才由适配层统一产出）
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  points: Annotation<string[]>({ reducer: (_, b) => b, default: () => [] }),
  chapters: Annotation<string[]>({ reducer: (_, b) => b, default: () => [] }),
  cursor: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '条款盘点',
      ctx.node<State>('条款盘点', async () => {
        const outline = await ctx.llm(CLAUSE_SCAN)
        const points = outline.split('\n').filter(Boolean)
        ctx.emit({ type: 'step', name: `大纲：${points.length} 条` })
        return { points, cursor: 0 }
      }),
    )
    .addNode(
      '逐条审阅',
      ctx.node<State>('逐条审阅', async (s) => {
        const chapter = await ctx.llm(reviewPrompt(s.points[s.cursor]))
        ctx.emit({ type: 'note', text: `${chapter} [marker:扩写完成]` })
        return { chapters: [...s.chapters, chapter], cursor: s.cursor + 1 }
      }),
    )
    .addNode(
      '质量门',
      ctx.node<State>('质量门', async (s) => {
        const body = s.chapters.join('\n')
        if (!body.includes('要点说明')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:chapters-drift' })
        // 结构契约：每条审阅意见必须以自己的条款名开头，破了就是链断（下游没读懂上游的输出）。
        const broken = s.points.filter((p, i) => !s.chapters[i].startsWith(p))
        if (broken.length > 0) ctx.emit({ type: 'guard.block', rule: 'checkpoint-failed' })
        ctx.expect(broken.length === 0, 'checkpoint-failed', `${broken.length}/${s.points.length} 段跑偏`)
        return {}
      }),
    )
    .addEdge(START, '条款盘点')
    .addEdge('条款盘点', '逐条审阅')
    // 循环由条件边表达：审完一条回到自己，条数用尽才进质量门（手写栈里是一个 for 循环）
    .addConditionalEdges('逐条审阅', (s: State) => (s.cursor < s.points.length ? '逐条审阅' : '质量门'))
    .addEdge('质量门', END)

  await g.compile().invoke({})
}