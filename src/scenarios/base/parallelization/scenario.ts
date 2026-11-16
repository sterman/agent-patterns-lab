// 并行化（parallelization）：把任务切成互不依赖的分支并行跑，再归并。
// 真前提是「分支之间没有隐藏依赖」—— 有依赖时并行只会把依赖打断，而且断在归并处。
// 业务形态：同一份会员复购数据，三个分支同时产出「事实结论 / 导语 / 配图说明」，最后拼成一张月报卡片。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

// 数据源：BI 导出的月度复购明细（真实字段形态），三个分支拿到的都是这一份。
const DATA = ['month / repeat_rate / orders', '2025-09 / 38% / 12,480', '2025-10 / 40% / 13,110', '2025-11 / 42% / 13,960'].join('\n')

export const FACT_PROMPT = [
  '你是运营数据助理。下面这张表是会员复购明细（字段：month / repeat_rate / orders）。',
  `数据：\n${DATA}`,
  '只输出一行：fact:<一句话结论>。结论必须带一个数字（本月复购率），≤20 字。',
  '禁止项：不要解释、不要写建议、不要输出表格。',
].join('\n')

// 导语分支只拿到「图表标题与口径」，拿不到数值 —— 它要写出带数字的导语，就必须读上游事实。
export const LEAD_PROMPT = [
  '你是公众号编辑。为下面这张数据图写一句导语，≤30 字，必须点出本月复购率的具体数字。',
  '图表标题：2025 年 9–11 月会员复购率走势｜口径：自然月内二次下单会员占比｜读者：品牌方运营负责人。',
  '禁止项：不许写「表现不错」「值得关注」这类不含量化结论的话。',
].join('\n')

export const CAPTION_PROMPT = [
  '你是设计助理。为下面这张图写一句配图说明，≤25 字，只描述图上画了什么。',
  '图：折线图，横轴 2025-09 至 2025-11，纵轴复购率 0–50%，三个数据点连成一条上行折线。',
  '禁止项：不许下结论、不许写建议（结论由导语负责）。',
].join('\n')

export default async function run(ctx: Ctx) {
  ctx.emit({ type: 'step', name: '并行：3 个分支' })
  const [fact, lead, caption] = await Promise.all([
    ctx.llm(FACT_PROMPT),
    ctx.llm(LEAD_PROMPT),
    ctx.llm(CAPTION_PROMPT),
  ])
  ctx.emit({ type: 'step', name: '归并：3 个分支' })
  ctx.emit({ type: 'note', text: `导语=${lead} [marker:归并完成]` })
  // 归并校验：导语必须建立在事实上。隐藏依赖被打断时，这里就是它暴露的地方。
  // 「导语没引用事实」两档都记证据；只有 mock 档判 error —— live 档是模型措辞差异，降级成 live-drift 照常收尾。
  const merged = lead.includes(fact)
  if (!merged) ctx.emit({ type: 'guard.block', rule: 'hidden-branch-dependency' })
  ctx.expect(merged, 'hidden-branch-dependency', '导语分支拿不到事实分支的输出')
  ctx.emit({ type: 'note', text: `配图=${caption}` })
}