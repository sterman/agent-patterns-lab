// RAG：先检索、再作答。这一页的两条硬规矩都写在代码里：
//   1. 答案里的每个数字都必须在检索结果里出现过（有据）；
//   2. 检索没命中时，收尾前必须留一条质量门，而不是照着先验知识写完整答案。
// 失败的形态是**安静**的：检索空、答案照写、流程 completed —— 只有那条质量门看得见。
//
// 业务形态：集团共享服务中心（HR+IT 工单台）的政策问答机器人 —— 员工在自助门户提问，
// 答案直接回填进工单回复框，依据只能来自知识库里的制度条款，不许拿「常识」当依据。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
}

export const tools = ['search_kb']

const QUESTION = '差旅报销的提交时限是多少？'

// 两次调用共用的上下文：谁在用、上下游是谁、依据从哪来。只写业务事实，不写答案。
const CONTEXT = [
  '你是集团共享服务中心（HR+IT 工单台）的政策问答机器人，岗位在一级客服支持，答案回填到员工工单的回复框。',
  '输入：{ticket_id=CS-88213, asker=研发一部, channel=自助门户}；知识库只收《员工手册》与《差旅管理办法》两份文档。',
].join('\n')

/** 答案里出现的数字都要能在检索结果里找到 —— 这是「有据」唯一可机器判的形态。 */
const unsupportedNumbers = (answer: string, hits: string) =>
  (answer.match(/\d+/g) ?? []).filter((n) => !hits.includes(n))

export default async function run(ctx: Ctx) {
  // ① 查询改写：把问题变成检索词（RAG 的第一步，由模型决定）
  const query = (await ctx.llm(rewritePrompt())).trim()
  ctx.emit({ type: 'note', text: `检索词：${query}` })

  // ② 检索：mock 工具把参数原样回显（与 ReAct 页同一约定），
  //    所以「命中的文档片段」就是检索词里携带的事实。
  const hits = await ctx.tool('search_kb', { query })
  ctx.emit({ type: 'note', text: `检索结果（${hits.length} 字符）：${hits}` })

  // ③ 作答：只允许用检索结果里出现过的数字
  const answer = (await ctx.llm(answerPrompt(hits))).trim()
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

// 第一步只产出检索词，不产出答案：这一句的产物是喂给 search_kb 的关键词串。
const rewritePrompt = () => [
  `把问题改写成检索词：${QUESTION}`,
  CONTEXT,
  '本步只做检索词改写：检索工具 search_kb 按关键词整串匹配，改写得准不准直接决定能不能命中条款。',
  '输出硬约束：一行、≤20 字、词之间空格分隔、不带标点；业务名词必须原样保留（「差旅报销」「提交时限」）。',
  '禁止项：不许回答问题、不许把它改写成一句话、不许加同义词或英文缩写、不许写「检索词：」前缀。',
].join('\n')

// 第二步只认检索结果：数字对不上就是无据，宁可写「未检索到」也不许拿先验知识补。
const answerPrompt = (hits: string) => [
  `依据检索结果作答：${hits}`,
  CONTEXT,
  '本步写回给员工的那一句话，只允许使用上面检索结果里出现过的事实与数字。',
  '输出硬约束：一句话、≤40 字；引用的数字必须与检索结果原文一致（「30 天」不许写成「一个月」）。',
  '禁止项：不许用先验知识补数字、不许写「通常」「一般」「请咨询 HR」这类模糊表述、不许加免责声明。',
].join('\n')