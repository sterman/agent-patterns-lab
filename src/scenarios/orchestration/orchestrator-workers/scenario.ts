// 编排-工作者（orchestrator-workers，框架栏）：主 agent 先拆解任务，再把子任务并行交给 worker，
// 最后由归并节点收口。扇出由 LangGraph 提供：orchestrator 一次连出三条边，三个 worker 落在同一个
// superstep；状态用 reducer 归并 —— 「并发归并 + 谁下一个」正是手写最容易写错的两处。
//
// 业务形态：运营周会的「复购率下滑」复盘 —— 主 agent 拆出 现象 / 原因 / 行动 三段，
// 三个 worker 并行各写一段，归并时要求「行动」建立在「原因」的结论上。
//
// 为什么这里没有用 ctx.node：适配层的 node() 只跟踪「上一个节点」（单链），遇到扇出会把三个 worker
// 串成 w1→w2→w3 的假链。fan-out 的 handoff.from 必须按真实拓扑写（三个都是 orchestrator），
// 所以 worker 侧显式发 handoff/step —— 事件流不能是一句假话（catalog §6 硬约束 1）。
import { StateGraph, Annotation, START, END } from '@langchain/langgraph'

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

// 主 agent 拿到的输入：周报摘要（字段：指标 / 本周 / 上周）。子任务边界由它拆 —— 拆不清就是本页的失效点。
const WEEKLY = [
  '指标 / 本周 / 上周',
  '会员复购率 / 42% / 45%',
  '平均交付时长 / 6.2 天 / 4.8 天',
  '客诉率 / 1.1% / 0.9%',
].join('\n')

const PLAN_PROMPT = [
  '你是运营总监的周会助理。下面是本周经营周报摘要（字段：指标 / 本周 / 上周）：',
  WEEKLY,
  '把「会员复购率下滑」这件事的复盘拆成 3 个子任务：一行一个，只写子任务名（现象 / 原因 / 行动），不要写内容。',
  '硬约束：子任务之间不许共用上下文；拆完就分派，后续不再合并。',
].join('\n')

// 每个 worker 只拿到自己那一段的输入要求 —— 它看不到兄弟 worker 的输出（并行的事实）。
const SEGMENT_ASK: Record<string, string> = {
  现象: '只写你从周报里看到的事实与数字，不做归因',
  原因: '只写一条可验证的原因（能被数据或访谈证实），不写对策',
  行动: '只写一条本周就能执行的动作，必须针对「交付时长」',
}

const segmentPrompt = (segment: string) =>
  [
    `子任务：${segment}（只写这一段，不要解释上下文）`,
    `周报摘要：\n${WEEKLY}`,
    `要求：${SEGMENT_ASK[segment] ?? '只写这一段'}。输出 ≤20 字，不要标题、不要分点、不要复述指标名。`,
  ].join('\n')

const S = Annotation.Root({
  // 拆解结果：只有 orchestrator 写，保持最后一次写入
  outline: Annotation<string[]>({ reducer: (_, b) => b, default: () => [] }),
  // 子任务产出：三个 worker 并行写同一个键，靠 reducer 归并（顺序由 superstep 内的注册顺序决定）
  parts: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
})

export const agents = ['orchestrator', 'worker-outline', 'worker-cause', 'worker-action', 'merger']

export default async function run(ctx: Ctx) {
  // 子 worker：进入时按真实拓扑发 handoff（from = 扇出源），做完再交棒给归并节点。
  const worker = (name: string, segment: string) => async () => {
    ctx.emit({ type: 'handoff', from: 'orchestrator', to: name })
    ctx.emit({ type: 'step', name })
    const text = await ctx.llm(segmentPrompt(segment))
    ctx.emit({ type: 'handoff', from: name, to: 'merger' })
    return { parts: [`${segment}：${text}`] }
  }

  const g = new StateGraph(S)
    .addNode('orchestrator', async () => {
      const plan = await ctx.llm(PLAN_PROMPT)
      const outline = plan.split('\n').filter(Boolean)
      ctx.emit({ type: 'step', name: `orchestrator：拆解 ${outline.length} 个子任务` })
      return { outline }
    })
    .addNode('worker-outline', worker('worker-outline', '现象'))
    .addNode('worker-cause', worker('worker-cause', '原因'))
    .addNode('worker-action', worker('worker-action', '行动'))
    .addNode('merger', async (s) => {
      ctx.emit({ type: 'step', name: `merger：归并 ${s.parts.length} 段` })
      const cause = s.parts.find((p) => p.startsWith('原因：'))?.slice('原因：'.length) ?? ''
      const action = s.parts.find((p) => p.startsWith('行动：')) ?? ''
      // 归并契约：行动段必须建立在此次原因段的结论上。
      // 分派前拆不清「行动要不要用原因」→ 三个 worker 各写各的，只能在归并处返工。
      // mock 档（固定 fixture）契约破 = 本页教学点，致命错误；live 档归并文本来自模型，
      // 「行动段没引用原因段」是输出差异 → 记 live-drift 后按契约破收尾（不谎称「归并通过」）。
      const merged = cause !== '' && action.includes(cause)
      if (!merged) {
        ctx.emit({ type: 'note', text: `marker:返工 1 个子任务（行动段拿不到原因段 ${cause || '?'} 的输出）` })
        ctx.emit({ type: 'guard.block', rule: 'unplannable-subtasks' })
      }
      if (!ctx.expect(merged, 'unplannable-subtasks', '「行动」子任务依赖「原因」的输出，分派前拆不清，只能在归并处返工')) {
        return {}
      }
      ctx.emit({ type: 'note', text: `marker:归并通过 ${s.parts.length} 个子任务` })
      return {}
    })
    .addEdge(START, 'orchestrator')
    // 扇出：一次连三条边 = 三个 worker 并行（同一 superstep）
    .addEdge('orchestrator', 'worker-outline')
    .addEdge('orchestrator', 'worker-cause')
    .addEdge('orchestrator', 'worker-action')
    // 归并屏障：三条边都完成后才进 merger
    .addEdge(['worker-outline', 'worker-cause', 'worker-action'], 'merger')
    .addEdge('merger', END)

  await g.compile().invoke({})
}