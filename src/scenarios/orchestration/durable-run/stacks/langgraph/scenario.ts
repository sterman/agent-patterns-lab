// LangGraph 栈（orchestration/durable-run）：状态交给框架的 checkpointer（MemorySaver），
// 进程被打断后从检查点续跑。阶段函数（fetch / draft / review）与检查点 prompt 全部来自
// 页面根 `scenario.ts` —— 两栈共用同一份业务，框架只负责「把状态存到哪儿」。
//
// 本页刻意不用 `ctx.node()`：节点自己发 step（与手写版逐条同形），
// 图里也没有 handoff —— 三个阶段是同一台机器上的顺序流水线，不是两个 agent 在交接。
import { Annotation, END, MemorySaver, START, StateGraph } from '@langchain/langgraph'
import { parseCheckpoint, reportCheckpoint, rerunAndFail, stepDraft, stepFetch, stepReview, writePrompt } from '../../scenario'

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

const S = Annotation.Root({
  done: Annotation<string[]>({ reducer: (_, b) => b, default: () => [] }),
  ckpt: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
})

export default async function run(ctx: Ctx) {
  // 第一次尝试会在 draft 之后被打断（模拟进程被替换）：同一个 run 里只打断一次。
  let interrupted = false

  const graph = new StateGraph(S)
    .addNode('fetch', async (s) => ({ done: [...s.done, 'fetch'], ckpt: await stepFetch(ctx, s.done) }))
    .addNode('draft', async (s) => {
      // 第一次进来：写完正文、提交检查点**之前**进程被替换（所以这一步没有 ckpt 返回值）
      if (!interrupted) {
        interrupted = true
        ctx.emit({ type: 'step', name: 'draft' })
        await ctx.llm(writePrompt())
        throw new Error('interrupted: 这一步之后进程被替换')
      }
      return { done: [...s.done, 'draft'], ckpt: await stepDraft(ctx, s.done) }
    })
    .addNode('review', async (s) => ({ done: [...s.done, 'review'], ckpt: await stepReview(ctx, s.done) }))
    .addEdge(START, 'fetch')
    .addEdge('fetch', 'draft')
    .addEdge('draft', 'review')
    .addEdge('review', END)

  const app = graph.compile({ checkpointer: new MemorySaver() })
  const thread = { configurable: { thread_id: 'durable-run' } }

  // 第一次尝试：被打断在这一步，框架把最后一个成功的检查点留了下来。
  try {
    await app.invoke({}, thread)
  } catch {
    /* 打断不是这页的失效面，下面才是 */
  }

  const snap = await app.getState(thread)
  const ckpt = String(snap?.values?.ckpt ?? '')
  reportCheckpoint(ctx, ckpt)

  const restored = parseCheckpoint(ckpt)
  if (restored) {
    // 可恢复：让框架从检查点继续，已完成的步骤不重跑。
    const out = (await app.invoke(null, thread)) as { done: string[] }
    ctx.emit({ type: 'note', text: `marker:durable-run 复原 ${restored.done.join('/') || '-'} 续跑至 ${out.done.join('/')}` })
    return
  }

  // 不可恢复：检查点里只有一句自由文本。只能整轮重跑 —— 而重跑会把 fetch 的副作用再做一遍。
  await rerunAndFail(ctx)
}