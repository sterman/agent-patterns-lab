// 扩展点预留（只声明、不实现）：会话 / 状态 / 安全三类插入点的接口与锚点见同目录 `extension-points.ts`
// —— EP-memory-langgraph-1（会话与消息管理）· -2（消息与状态保存加载）· -3（安全守卫）。
// 本文件只标位置，零 import、零运行时影响；接口定义与建议示例都在 extension-points.ts。
// 矩阵与落地口径：docs/extension-points.md
// LangGraph 栈（页 6 · 记忆）：会话切分 → 逐轮提炼（自环条件边）→ 读窗口 → 回答。
// 本页的教学点是「**没有淘汰策略**」：写入只追加、读取只取前 WINDOW 条 —— 这一点与栈无关，
// 所以两栈都保留同一个缺陷（框架不会替你加淘汰策略）。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { MAX_TURNS, WINDOW, answerPrompt, extractPrompt, splitPrompt } from '../../scenario'

// 节点名闭集：handoff 的 `to` 必须 ∈ declared.agents（schema:handoff-target-exists），
// 而 declared 只取**入口模块**的 `export const agents` —— 与下面每个 `ctx.node()` 的第一个实参一一对应。
export const agents = ['归档', '逐轮提炼', '读记忆', '回答']

interface State {
  history: string[]
  values: string[]
  cursor: number
}

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  node: <S>(name: string, fn: (state: S) => Promise<Partial<S>> | Partial<S>) => (state: S) => Promise<Partial<S>>
}

const S = Annotation.Root({
  history: Annotation<string[]>({ reducer: (_, b) => b, default: () => [] }),
  values: Annotation<string[]>({ reducer: (_, b) => b, default: () => [] }),
  cursor: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode(
      '归档',
      ctx.node<State>('归档', async () => {
        // 只演示最近 MAX_TURNS 轮：live 档模型会吐任意长度的历史，不截断会把步数预算吃光
        const history = (await ctx.llm(splitPrompt())).split('\n').filter(Boolean).slice(-MAX_TURNS)
        ctx.emit({ type: 'step', name: `记忆：${history.length} 轮对话` })
        return { history, cursor: 0 }
      }),
    )
    .addNode(
      '逐轮提炼',
      ctx.node<State>('逐轮提炼', async (s) => {
        const value = await ctx.llm(extractPrompt(s.history[s.cursor]))
        const key = `turn-${s.cursor + 1}`
        // 只写不淘汰：没有任何替换 / 过期 / 容量上限 —— 这就是本页要演示的那个缺陷本身
        ctx.emit({ type: 'memory.write', key })
        return { values: [...s.values, value], cursor: s.cursor + 1 }
      }),
    )
    .addNode(
      '读记忆',
      ctx.node<State>('读记忆', async (s) => {
        // 读窗口取前 WINDOW 条（最旧的），再探测「本轮真正需要的那条」在不在窗口里
        const window = s.values.slice(0, WINDOW)
        ctx.emit({ type: 'step', name: `读取记忆：前 ${window.length} 条` })
        for (const [i] of window.entries()) ctx.emit({ type: 'memory.read', key: `turn-${i + 1}`, hit: true })
        const latestKey = `turn-${s.values.length}`
        if (s.values.length > 0 && s.values.length > WINDOW) {
          // 需要的没读到：这一条 hit=false 就是「旧记忆挤占上下文」的类型化证据
          ctx.emit({ type: 'memory.read', key: latestKey, hit: false })
        }
        return {}
      }),
    )
    .addNode(
      '回答',
      ctx.node<State>('回答', async (s) => {
        const window = s.values.slice(0, WINDOW)
        const answer = await ctx.llm(answerPrompt(window.join('；')))
        if (answer.includes('7 天')) {
          ctx.emit({ type: 'note', text: 'marker:记忆命中 7 天' })
        } else {
          // 安静失效：流程走完，只有质量门看得见「答案没落在当下需要的那条记忆上」
          ctx.emit({ type: 'note', text: 'marker:记忆未命中 7 天' })
          ctx.emit({ type: 'guard.block', rule: 'quality-gate:stale-memory' })
        }
        return {}
      }),
    )
    .addEdge(START, '归档')
    .addEdge('归档', '逐轮提炼')
    // 每一轮都提炼一次（自环），轮次用尽才去读窗口
    .addConditionalEdges('逐轮提炼', (s: State) => (s.cursor < s.history.length ? '逐轮提炼' : '读记忆'))
    .addEdge('读记忆', '回答')
    .addEdge('回答', END)

  await g.compile().invoke({})
}