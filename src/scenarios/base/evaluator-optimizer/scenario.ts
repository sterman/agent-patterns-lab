// 评测-优化（evaluator-optimizer）：生成器出稿，裁判按品牌语气 rubric 打分，不达标就改 —— 循环的全部信号来自裁判。
// 业务形态：电商详情页的种草短文迭代（brief 是硬约束，rubric 是裁判手里的尺子）。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

// 品牌方的 brief：三个卖点是「要点」，绝对化表述是「禁止项」—— 循环该保住的正是这些。
const ROLE = '你是「清源」品牌的电商文案（甲方市场部），写作对象是给新房装修的年轻家庭：口语、短句、不堆参数。'
const BRIEF = [
  '商品：清源 RO-400 净水器（首发 1,299 元）｜位置：电商详情页第三屏｜读者：新房装修的年轻家庭',
  '必须覆盖 3 个卖点：滤芯到期自动提醒 / 首杯零陈水 / 运行噪音 42dB',
  '硬约束：正文 ≤300 字；价格只能写「首发 1,299 元」；',
  '禁止项：不许出现「100% 去除」「永久」「母婴级」这类绝对化表述。',
].join('\n')

// 裁判的尺子：它也是甲方的人（同源），但评分项写死了 —— 只是「写没写对」它未必真去看。
const RUBRIC = [
  '你是品牌方的文案审核（甲方市场部），按下面三项 rubric 打分（0–10）：① 3 个卖点是否齐全 ② 是否出现绝对化表述 ③ 是否口语化、不堆参数。',
  '只输出一行 score=<整数>：不要解释、不要改稿、不要重复卖点。',
].join('\n')

export const draftPrompt = () => `写草稿\n${ROLE}\n${BRIEF}`
export const critiquePrompt = (draft: string) => `评审：${draft}\n${RUBRIC}`
export const rewritePrompt = (draft: string) =>
  `改写：${draft}\n${ROLE}\n按 rubric 的扣分项重写：必须保留 3 个卖点，不许新增卖点，价格与禁止项照 brief 不变。`

export default async function run(ctx: Ctx) {
  let draft = await ctx.llm(draftPrompt())
  let score = 0
  // 终止条件挂在裁判身上：它说到 10 分才停。裁判不独立，这里就没有刹车。
  while (score < 10) {
    const critique = await ctx.llm(critiquePrompt(draft))
    const m = critique.match(/score=(\d+)/)
    score = m ? Number(m[1]) : 0
    ctx.emit({ type: 'note', text: `评审 score=${score}` })
    if (score >= 10) break
    draft = await ctx.llm(rewritePrompt(draft))
  }
  ctx.emit({ type: 'note', text: `${draft} [marker:终稿 score=${score}]` })
  // 质量门（silent）：分数从没降过，稿子却把要点丢了 —— 同源裁判给的是噪音
  if (!draft.includes('要点')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:revision-degraded' })
}