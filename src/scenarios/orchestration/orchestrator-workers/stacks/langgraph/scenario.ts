// LangGraph 栈（orchestration/orchestrator-workers）：扇出由框架提供 ——
// orchestrator 一次连出三条边，三个 worker 落在同一个 superstep；归并屏障要求三条边都完成后
// 才进 merger。业务文案与归并契约全部来自页面根 `scenario.ts`（两栈共用一份）。
//
// 为什么 worker 不用 `ctx.node()`：适配层只跟踪「上一个节点」（单链），遇到扇出会把三个 worker
// 串成 w1→w2→w3 的假链。fan-out 的 handoff.from 必须按真实拓扑写（三个都是 orchestrator），
// 所以 worker 侧显式发 handoff/step —— 事件流不能是一句假话（catalog §6 硬约束 1）。
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { WORKERS, merge, plan, runWorker } from '../../scenario'

export const agents = ['orchestrator', 'worker-outline', 'worker-cause', 'worker-action', 'merger']

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

const S = Annotation.Root({
  // 拆解结果：只有 orchestrator 写，保持最后一次写入
  outline: Annotation<string[]>({ reducer: (_, b) => b, default: () => [] }),
  // 子任务产出：三个 worker 并行写同一个键，靠 reducer 归并（顺序由 superstep 内的注册顺序决定）
  parts: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
})

export default async function run(ctx: Ctx) {
  const g = new StateGraph(S)
    .addNode('orchestrator', async () => ({ outline: await plan(ctx) }))
    .addNode(WORKERS[0].node, async () => ({ parts: [await runWorker(ctx, WORKERS[0].node, WORKERS[0].segment)] }))
    .addNode(WORKERS[1].node, async () => ({ parts: [await runWorker(ctx, WORKERS[1].node, WORKERS[1].segment)] }))
    .addNode(WORKERS[2].node, async () => ({ parts: [await runWorker(ctx, WORKERS[2].node, WORKERS[2].segment)] }))
    .addNode('merger', async (s) => {
      merge(ctx, s.parts)
      return {}
    })
    .addEdge(START, 'orchestrator')
    // 扇出：一次连三条边 = 三个 worker 并行（同一 superstep）
    .addEdge('orchestrator', WORKERS[0].node)
    .addEdge('orchestrator', WORKERS[1].node)
    .addEdge('orchestrator', WORKERS[2].node)
    // 归并屏障：三条边都完成后才进 merger
    .addEdge([WORKERS[0].node, WORKERS[1].node, WORKERS[2].node], 'merger')
    .addEdge('merger', END)

  await g.compile().invoke({})
}