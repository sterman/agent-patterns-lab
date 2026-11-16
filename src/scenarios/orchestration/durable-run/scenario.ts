// durable run：状态交给检查点，进程被打断后从断点续跑。
// 这一页的判据只有一条：检查点里存的必须是**能反序列化的结构化进度**。
// 存的是一句自由文本摘要时，检查点原样交回来，页面却复原不出「哪几步已完成」——
// 状态不可恢复，只能整轮重跑（重跑会把有副作用的步骤再做一遍）。
//
// 业务形态：发布系统的「发布说明整理」流水线 —— fetch 拉变更单（打 JIRA/Confluence，有副作用）、
// draft 写正文、review 校对；流水线跑在三台部署机上，进程随时可能被滚动重启替换。
//
// 页根是**两栈共用的业务核心**（K8 起本页从纯框架页拆成双栈）：
//   · 手写版用一个显式的检查点字符串 + 阶段函数模拟「提交 → 被打断 → 续跑」；
//   · langgraph 版把这份状态交给 MemorySaver（框架的 checkpointer），阶段函数完全相同。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

const TASK =
  '为版本 REL-2026.11.3 整理发布说明（输入：JIRA 变更单 RFC-4412/RFC-4417/RFC-4420 + 灰度结果；输出：面向研发与客服的三段稿）'
export const STEPS = ['fetch', 'draft', 'review'] as const

/** 复原判据：检查点必须能解析成「已完成哪几步、下一步是谁」。解析不出来就是不可恢复。 */
export const parseCheckpoint = (raw: string): { done: string[]; next: string } | null => {
  try {
    const v = JSON.parse(raw)
    if (!Array.isArray(v?.done) || typeof v?.next !== 'string') return null
    return { done: v.done.map(String), next: v.next }
  } catch {
    return null
  }
}

// 检查点：恢复逻辑读它，不读日志 —— 所以产物必须是机器能反序列化的 JSON，不是「已完成 fetch」这句人话。
export const ckptPrompt = (done: string[]) =>
  [
    `检查点：已完成 ${done.join('/')}。请把进度写进检查点`,
    '你在发布系统的 durable run 里负责写检查点：流水线跑在三台部署机上，进程随时可能被滚动重启替换。',
    '下游是恢复逻辑而不是人：它只认能反序列化的结构化进度，解析不出来就整轮重跑。',
    '输出硬约束：单行 JSON、不加代码围栏、不加注释，schema={"done": string[], "next": string}；',
    'done 只能取 fetch / draft / review（按执行顺序），next 写下一个步骤名，全部完成写 "end"。',
    '禁止项：不许写自然语言摘要、不许省略 next、不许改步骤名、不许把没跑的步骤写进 done。',
  ].join('\n')

// draft：正文会直接粘进对外发布页，所以读者与格式先定死。
export const writePrompt = () =>
  [
    `写正文：${TASK}`,
    '你是发布经理的文档助理，正文会粘进对内发布页，读者是研发值班、客服一线与销售支持。',
    '输出硬约束：三段，小标题固定为「改了什么」「已知问题」「怎么验证」，每段 ≤120 字。',
    '禁止项：不许编造变更单号、不许写「详见工单」这类外部指代、不许承诺修复时间。',
  ].join('\n')

// review：读的是已完成步骤清单，缺一步就校不过。
export const proofPrompt = (done: string) =>
  [
    `校对：${done}`,
    '你是同一条流水线里的校对节点，上游给的是已完成步骤清单，下游是把正文与检查点一起归档。',
    '输出硬约束：一行，通过写「校对通过」，不通过写「校准失败：<缺的步骤名>」。',
    '禁止项：不许改写正文、不许补写没跑的步骤、不许输出 JSON。',
  ].join('\n')

// ---- 两栈共用的阶段函数（每个阶段自己提交检查点）----

/** fetch：有副作用的步骤（重跑会重复它的代价），提交的检查点里 done 仍是「进入这一步之前」。 */
export const stepFetch = async (ctx: Ctx, done: string[]) => {
  ctx.emit({ type: 'step', name: 'fetch' })
  return ctx.llm(ckptPrompt(done))
}

/** draft：写正文 → 提交「draft 已完成」。进程若在写完正文后、提交前被替换，续跑会重做这一步。 */
export const stepDraft = async (ctx: Ctx, done: string[]) => {
  ctx.emit({ type: 'step', name: 'draft' })
  await ctx.llm(writePrompt())
  return ctx.llm(ckptPrompt([...done, 'draft']))
}

/** review：校对已完成步骤，提交最终检查点。 */
export const stepReview = async (ctx: Ctx, done: string[]) => {
  ctx.emit({ type: 'step', name: 'review' })
  await ctx.llm(proofPrompt(done.join('/')))
  return ctx.llm(ckptPrompt([...done, 'review']))
}

/** 检查点原文进事件流：可恢复 / 不可恢复的分叉就读这一行，不看日志。 */
export const reportCheckpoint = (ctx: Ctx, ckpt: string) => {
  ctx.emit({ type: 'note', text: `检查点原文：${ckpt || '(空)'}` })
}

/** 可恢复：续跑完剩下的阶段并收尾（marker 里同时写「从哪恢复」与「跑到哪」）。 */
export const resumeAndReport = async (ctx: Ctx, restored: { done: string[]; next: string }) => {
  let done = restored.done
  await stepDraft(ctx, done)
  done = [...done, 'draft']
  await stepReview(ctx, done)
  done = [...done, 'review']
  ctx.emit({ type: 'note', text: `marker:durable-run 复原 ${restored.done.join('/') || '-'} 续跑至 ${done.join('/')}` })
}

/** 不可恢复：整轮重跑（fetch 的副作用被再做一遍），并把它落成类型化证据。 */
export const rerunAndFail = async (ctx: Ctx) => {
  let done: string[] = []
  await stepFetch(ctx, done)
  done = ['fetch']
  await stepDraft(ctx, done)
  done = [...done, 'draft']
  await stepReview(ctx, done)
  ctx.emit({ type: 'note', text: `marker:durable-run 检查点不可解析 重跑 ${STEPS.length} 步` })
  // 走到这一行本身就等于「检查点不可反序列化」，所以断言条件是字面 false。
  // mock 档（fixture 让检查点退回自由文本）＝本页教学点，致命错误；live 档模型可能就不写 JSON
  // → 输出差异，记 live-drift 后按「整轮重跑」收尾（重跑已经发生，事件流里看得见）。
  ctx.expect(false, 'non-resumable-state', '检查点里没有可反序列化的进度，只能整轮重跑')
}

export default async function run(ctx: Ctx) {
  // 第一次尝试：fetch 提交检查点；draft 写完正文后进程被替换（本步**没有**提交检查点）。
  const ckpt = await stepFetch(ctx, [])
  ctx.emit({ type: 'step', name: 'draft' })
  await ctx.llm(writePrompt())
  reportCheckpoint(ctx, ckpt)

  const restored = parseCheckpoint(ckpt)
  if (restored) {
    await resumeAndReport(ctx, restored)
    return
  }
  await rerunAndFail(ctx)
}