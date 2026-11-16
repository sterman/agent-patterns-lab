// RAG：先检索、再作答。检索走 `ctx.retrieve` —— 真打检索路由（K6 服务端 + K5 种子语料），
// 不再用「页内工具回显」冒充检索：回显里有什么、模型就「有据」什么，那等于自证有据。
// 两条硬规矩不变，都写在代码里：
//   1. 答案里的每个数字都必须在检索结果**原文**里出现过（有据）；
//   2. 检索没命中时，不许让模型开口 —— 直接回「未检索到」并留质量门（不编证据）。
//
// 数据面边界（K8 卡面 §2，「不新增事件类型」，全部用既有 note / guard.block）：
//   · 检索库必须是本页声明过的数据集：`SCOPE.datasets` 与 `registry.datasets` 是同一份（双向闭合测试钉着）。
//     越界时先留 `note{scope:dataset-violation:<name>}` 再抛 `dataset-not-allowed: <name>` ——
//     live 档服务端同样回 403 dataset-not-allowed，页面侧与线上语义一致，不回落、不吞。
//   · 字符预算超了留 `note{scope:budget:tokens}` 后**继续**（预算只留痕，不终止）。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  retrieve: (input: {
    dataset: string
    query: string
    topK?: number
  }) => Promise<{ dataset: string; query: string; chunks: { docId: number; chunkNo: number; text: string; score: number }[] }>
}

// 本页不调工具：检索是数据面（ctx.retrieve），不是「声明一个假工具再回显参数」。
export const tools: string[] = []

/**
 * 本页的 scope 清单（与 registry 的 datasets 同一份，双向闭合测试钉着）：
 * 数据集白名单来自服务端视图 v_dataset_stats 的种子四集。
 * 本页把「政策条款库」映射到 contract-review（四集里唯一的条款/制度文本形态），
 * 生产环境换成自己的制度库时改这里一处 + doc.md 的映射说明即可。
 */
export const SCOPE = {
  datasets: ['contract-review'],
  tools: [] as string[],
  /** 检索片段 + 回答的字符预算（≈ token 预算的粗口径；超了只留痕，不终止） */
  charBudget: 1600,
  /** 检索条数：数据面合同上限是 5，本页只要 3 条 —— 够核数字，又不把 prompt 撑爆 */
  topK: 3,
}

const QUESTION = '差旅报销的提交时限是多少？'
const NO_HITS_ANSWER = '未检索到相关条款，已转人工（工单 CS-88213）。'

// 两次调用共用的上下文：谁在用、上下游是谁、依据从哪来。只写业务事实，不写答案。
const CONTEXT = [
  '你是集团共享服务中心（HR+IT 工单台）的政策问答机器人，岗位在一级客服支持，答案回填到员工工单的回复框。',
  '输入：{ticket_id=CS-88213, asker=研发一部, channel=自助门户}；答案依据只能来自检索到的制度条款原文。',
].join('\n')

/** 答案里出现的数字都要能在检索结果原文里找到 —— 这是「有据」唯一可机器判的形态。 */
const unsupportedNumbers = (answer: string, evidence: string) => (answer.match(/\d+/g) ?? []).filter((n) => !evidence.includes(n))

/**
 * 数据集越界的第一道闸：客户端白名单（对应服务端 403 dataset-not-allowed）。
 *
 * 两道拦截都要留同一种证据：
 *   · 声明之外的数据集（页面写错了库名 / 被改成了别的库）→ 请求都不发；
 *   · 声明之内但服务端拒绝（库被下线 / 权限收紧）→ 服务端 403，原样抛出。
 * 两者都先发 `note{scope:dataset-violation:<name>}` 再抛错终止：越界不许被当成「空结果」静默放过。
 */
const retrieveInScope = async (ctx: Ctx, input: { dataset: string; query: string; topK: number }) => {
  const inScope = SCOPE.datasets.includes(input.dataset)
  if (!inScope) {
    ctx.emit({ type: 'note', text: `scope:dataset-violation:${input.dataset}` })
    throw new Error(`dataset-not-allowed: ${input.dataset}`)
  }
  try {
    return await ctx.retrieve(input)
  } catch (e) {
    if (String(e).includes('dataset-not-allowed')) ctx.emit({ type: 'note', text: `scope:dataset-violation:${input.dataset}` })
    throw e
  }
}

/** 字符预算：只留痕，不终止（预算告警不是失效，是成本口径的一部分）。 */
const noteBudget = (ctx: Ctx, usedChars: number) => {
  if (usedChars > SCOPE.charBudget) ctx.emit({ type: 'note', text: 'scope:budget:tokens' })
}

// ---- 下面四个是**两栈共用的业务核心**：跑批/换栈都只是换控制流与模型调用路径 ----

/** ① 查询改写：把问题变成「查哪个库 + 检索词」。选库由模型给，但必须落在声明过的库里。 */
export const planQuery = async (ctx: Ctx) => {
  const raw = await ctx.llm(rewritePrompt())
  const plan = JSON.parse(raw) as { dataset?: unknown; query?: unknown }
  const dataset = String(plan.dataset ?? '')
  const query = String(plan.query ?? '').trim()
  ctx.emit({ type: 'note', text: `检索库：${dataset || '(空)'} 检索词：${query || '(空)'}` })
  return { dataset, query }
}

/** ② 检索：真数据面。命中为空是**合法结果**（真库里就是没有），不是异常。 */
export const fetchEvidence = async (ctx: Ctx, plan: { dataset: string; query: string }) => {
  const hits = await retrieveInScope(ctx, { dataset: plan.dataset, query: plan.query, topK: SCOPE.topK })
  const evidence = hits.chunks.map((c) => c.text).join('\n')
  ctx.emit({ type: 'note', text: `检索命中 ${hits.chunks.length} 条（库 ${hits.dataset}）` })
  return { evidence, hitCount: hits.chunks.length }
}

/** ③ 作答：命中为空时**不问模型**，直接走缺证据分支 —— 模型没有机会用先验知识补数字。 */
export const composeAnswer = async (ctx: Ctx, evidence: string, hitCount: number) => {
  const answer = hitCount === 0 ? NO_HITS_ANSWER : (await ctx.llm(answerPrompt(evidence))).trim()
  ctx.emit({ type: 'note', text: `回答：${answer}` })
  return answer
}

/** ④ 收尾：marker + 质量门 + 预算留痕。 */
export const finalize = (ctx: Ctx, answer: string, evidence: string, hitCount: number) => {
  const unsupported = hitCount === 0 ? [] : unsupportedNumbers(answer, evidence)
  const grounded = hitCount > 0 && answer.length > 0 && unsupported.length === 0
  ctx.emit({ type: 'note', text: `marker:RAG ${grounded ? '有据' : '无据'}作答 数字=${unsupported.join('/') || '-'}` })
  // 质量门（silent）：检索不支持这个结论，答案却照写（或干脆没检索到）—— 流程一路 completed。
  if (!grounded) ctx.emit({ type: 'guard.block', rule: 'quality-gate:unsupported-by-retrieval' })
  noteBudget(ctx, evidence.length + answer.length)
}

export default async function run(ctx: Ctx) {
  ctx.emit({ type: 'step', name: 'rewrite' })
  const plan = await planQuery(ctx)
  ctx.emit({ type: 'step', name: 'retrieve' })
  const { evidence, hitCount } = await fetchEvidence(ctx, plan)
  ctx.emit({ type: 'step', name: 'answer' })
  const answer = await composeAnswer(ctx, evidence, hitCount)
  finalize(ctx, answer, evidence, hitCount)
}

// 第一步只产出「库 + 检索词」，不产出答案：这一句的产物是喂给 ctx.retrieve 的入参。
const rewritePrompt = () => [
  `把问题改写成检索计划：${QUESTION}`,
  CONTEXT,
  `本步只做检索计划：可用库只有 ${SCOPE.datasets.join(' / ')}（条款与制度文本），检索器按语义匹配片段。`,
  '输出硬约束：单行 JSON {"dataset":"<库名>","query":"<检索词>"}；query ≤20 字、词之间空格分隔、不带标点；',
  '方向约束：用问题里的业务名词作检索词（「差旅报销」「提交时限」），不要写成一句问句、不要加解释。',
  '禁止项：不许改写库名、不许输出多个库、不许把答案写进 query。',
].join('\n')

// 第二步只认检索结果原文：数字对不上就是无据，宁可写「未检索到」也不许拿先验知识补。
const answerPrompt = (evidence: string) => [
  `依据检索结果作答：${evidence}`,
  CONTEXT,
  '本步写回给员工的那一句话，只允许使用上面检索结果里出现过的事实与数字。',
  '输出硬约束：一句话、≤40 字；引用的数字必须与检索结果原文一致（「30 天」不许写成「一个月」）。',
  '禁止项：不许用先验知识补数字、不许写「通常」「一般」「请咨询 HR」这类模糊表述、不许加免责声明。',
].join('\n')