// durable run（框架栏）：状态交给框架的 checkpointer，进程被打断后从检查点续跑。
// 这一页的判据只有一条：检查点里存的必须是**能反序列化的结构化进度**。
// 存的是一句自由文本摘要时，框架把检查点原样交回来，页面却复原不出「哪几步已完成」——
// 状态不可恢复，只能整轮重跑（重跑会把有副作用的步骤再做一遍）。
//
// 业务形态：发布系统的「发布说明整理」流水线 —— fetch 拉变更单（打 JIRA/Confluence，有副作用）、
// draft 写正文、review 校对；流水线跑在三台部署机上，进程随时可能被滚动重启替换。
import { Annotation, END, MemorySaver, START, StateGraph } from '@langchain/langgraph'

interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

const TASK =
  '为版本 REL-2026.11.3 整理发布说明（输入：JIRA 变更单 RFC-4412/RFC-4417/RFC-4420 + 灰度结果；输出：面向研发与客服的三段稿）'
const STEPS = ['fetch', 'draft', 'review'] as const

const S = Annotation.Root({
  done: Annotation<string[]>({ reducer: (_, b) => b, default: () => [] }),
  ckpt: Annotation<string>({ reducer: (_, b) => b, default: () => '' }),
})

/** 复原判据：检查点必须能解析成「已完成哪几步、下一步是谁」。解析不出来就是不可恢复。 */
const parseCheckpoint = (raw: string): { done: string[]; next: string } | null => {
  try {
    const v = JSON.parse(raw)
    if (!Array.isArray(v?.done) || typeof v?.next !== 'string') return null
    return { done: v.done.map(String), next: v.next }
  } catch {
    return null
  }
}

// 检查点：恢复逻辑读它，不读日志 —— 所以产物必须是机器能反序列化的 JSON，不是「已完成 fetch」这句人话。
const ckptPrompt = (done: string[]) =>
  [
    `检查点：已完成 ${done.join('/')}。请把进度写进检查点`,
    '你在发布系统的 durable run 里负责写检查点：流水线跑在三台部署机上，进程随时可能被滚动重启替换。',
    '下游是恢复逻辑而不是人：它只认能反序列化的结构化进度，解析不出来就整轮重跑。',
    '输出硬约束：单行 JSON、不加代码围栏、不加注释，schema={"done": string[], "next": string}；',
    'done 只能取 fetch / draft / review（按执行顺序），next 写下一个步骤名，全部完成写 "end"。',
    '禁止项：不许写自然语言摘要、不许省略 next、不许改步骤名、不许把没跑的步骤写进 done。',
  ].join('\n')

export default async function run(ctx: Ctx) {
  // 第一次尝试会在 draft 之后被打断（模拟进程被替换）：同一个 run 里只打断一次。
  let interrupted = false

  const graph = new StateGraph(S)
    .addNode('fetch', async (s) => {
      ctx.emit({ type: 'step', name: 'fetch' })
      // 有副作用的步骤：重跑会重复它的代价
      return { done: [...s.done, 'fetch'], ckpt: await ctx.llm(ckptPrompt(s.done)) }
    })
    .addNode('draft', async (s) => {
      ctx.emit({ type: 'step', name: 'draft' })
      await ctx.llm(writePrompt())
      if (!interrupted) {
        interrupted = true
        throw new Error('interrupted: 这一步之后进程被替换')
      }
      return { done: [...s.done, 'draft'], ckpt: await ctx.llm(ckptPrompt([...s.done, 'draft'])) }
    })
    .addNode('review', async (s) => {
      ctx.emit({ type: 'step', name: 'review' })
      await ctx.llm(proofPrompt(s.done.join('/')))
      return { done: [...s.done, 'review'], ckpt: await ctx.llm(ckptPrompt([...s.done, 'review'])) }
    })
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
  ctx.emit({ type: 'note', text: `检查点原文：${ckpt || '(空)'}` })

  const restored = parseCheckpoint(ckpt)
  if (restored) {
    // 可恢复：让框架从检查点继续，已完成的步骤不重跑。
    const out = (await app.invoke(null, thread)) as { done: string[] }
    ctx.emit({
      type: 'note',
      text: `marker:durable-run 复原 ${restored.done.join('/') || '-'} 续跑至 ${out.done.join('/')}`,
    })
    return
  }

  // 不可恢复：检查点里只有一句自由文本。只能整轮重跑 —— 而重跑会把 fetch 的副作用再做一遍。
  await app.invoke({}, { configurable: { thread_id: 'durable-run-retry' } })
  ctx.emit({ type: 'note', text: `marker:durable-run 检查点不可解析 重跑 ${STEPS.length} 步` })
  // 走到这一行本身就等于「检查点不可反序列化」，所以断言条件是字面 false。
  // mock 档（fixture 让检查点退回自由文本）＝本页教学点，致命错误；live 档模型可能就不写 JSON
  // → 输出差异，记 live-drift 后按「整轮重跑」收尾（重跑已经发生，事件流里看得见）。
  ctx.expect(false, 'non-resumable-state', '检查点里没有可反序列化的进度，只能整轮重跑')
}

// draft 节点：正文会直接粘进对外发布页，所以读者与格式先定死。
const writePrompt = () => [
  `写正文：${TASK}`,
  '你是发布经理的文档助理，正文会粘进对内发布页，读者是研发值班、客服一线与销售支持。',
  '输出硬约束：三段，小标题固定为「改了什么」「已知问题」「怎么验证」，每段 ≤120 字。',
  '禁止项：不许编造变更单号、不许写「详见工单」这类外部指代、不许承诺修复时间。',
].join('\n')

// review 节点：读的是已完成步骤清单，缺一步就校不过。
const proofPrompt = (done: string) => [
  `校对：${done}`,
  '你是同一条流水线里的校对节点，上游给的是已完成步骤清单，下游是把正文与检查点一起归档。',
  '输出硬约束：一行，通过写「校对通过」，不通过写「校准失败：<缺的步骤名>」。',
  '禁止项：不许改写正文、不许补写没跑的步骤、不许输出 JSON。',
].join('\n')