// 提示链（prompt chaining）：把一次大任务拆成有顺序的多次模型调用，
// 上一次的输出是下一次的输入 —— 每步可检查、可中断。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export default async function run(ctx: Ctx) {
  const outline = await ctx.llm('列出 3 个要点')
  const points = outline.split('\n').filter(Boolean)
  ctx.emit({ type: 'step', name: `大纲：${points.length} 条` })

  for (const p of points) {
    const body = await ctx.llm(`扩写：${p}`)
    ctx.emit({ type: 'note', text: body })
  }
}
