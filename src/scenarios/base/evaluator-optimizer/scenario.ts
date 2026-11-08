// 评测-优化（evaluator-optimizer）：生成器出稿，裁判打分，不达标就改 —— 循环的全部信号来自裁判。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export default async function run(ctx: Ctx) {
  let draft = await ctx.llm('写草稿')
  let score = 0
  // 终止条件挂在裁判身上：它说到 10 分才停。裁判不独立，这里就没有刹车。
  while (score < 10) {
    const critique = await ctx.llm(`评审：${draft}`)
    const m = critique.match(/score=(\d+)/)
    score = m ? Number(m[1]) : 0
    ctx.emit({ type: 'note', text: `评审 score=${score}` })
    if (score >= 10) break
    draft = await ctx.llm(`改写：${draft}`)
  }
  ctx.emit({ type: 'note', text: `${draft} [marker:终稿 score=${score}]` })
  // 质量门（silent）：分数从没降过，稿子却把要点丢了 —— 同源裁判给的是噪音
  if (!draft.includes('要点')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:revision-degraded' })
}