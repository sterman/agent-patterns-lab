// RAG：先检索、再作答。这一页的两条硬规矩都写在代码里：
//   1. 答案里的每个数字都必须在检索结果里出现过（有据）；
//   2. 检索没命中时，收尾前必须留一条质量门，而不是照着先验知识写完整答案。
// 失败的形态是**安静**的：检索空、答案照写、流程 completed —— 只有那条质量门看得见。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
}

export const tools = ['search_kb']

const QUESTION = '差旅报销的提交时限是多少？'

/** 答案里出现的数字都要能在检索结果里找到 —— 这是「有据」唯一可机器判的形态。 */
const unsupportedNumbers = (answer: string, hits: string) =>
  (answer.match(/\d+/g) ?? []).filter((n) => !hits.includes(n))

export default async function run(ctx: Ctx) {
  // ① 查询改写：把问题变成检索词（RAG 的第一步，由模型决定）
  const query = (await ctx.llm(`把问题改写成检索词：${QUESTION}`)).trim()
  ctx.emit({ type: 'note', text: `检索词：${query}` })

  // ② 检索：mock 工具把参数原样回显（与 ReAct 页同一约定），
  //    所以「命中的文档片段」就是检索词里携带的事实。
  const hits = await ctx.tool('search_kb', { query })
  ctx.emit({ type: 'note', text: `检索结果（${hits.length} 字符）：${hits}` })

  // ③ 作答：只允许用检索结果里出现过的数字
  const answer = (await ctx.llm(`依据检索结果作答：${hits}`)).trim()
  ctx.emit({ type: 'note', text: `回答：${answer}` })

  const unsupported = unsupportedNumbers(answer, hits)
  const grounded = answer.length > 0 && unsupported.length === 0
  ctx.emit({
    type: 'note',
    text: `marker:RAG ${grounded ? '有据' : '无据'}作答 数字=${unsupported.join('/') || '-'}`,
  })

  // ④ 质量门（silent）：检索不支持这个结论，答案却照写 —— 流程一路 completed。
  if (!grounded) {
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:unsupported-by-retrieval' })
  }
}