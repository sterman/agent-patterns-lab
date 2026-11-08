// 提示链（prompt chaining）：把一次大任务拆成有顺序的多次模型调用，
// 上一次的输出是下一次的输入 —— 每步可检查、可中断。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export default async function run(ctx: Ctx) {
  const outline = await ctx.llm('列出 3 个要点')
  const points = outline.split('\n').filter(Boolean)

  // 链式调用的第一个失效点：上一环产出空，后面所有环节都在拿空气干活。
  if (points.length === 0) {
    ctx.emit({ type: 'guard.block', rule: 'empty-outline' })
    throw new Error('empty-outline')
  }

  ctx.emit({ type: 'step', name: `大纲：${points.length} 条` })

  for (const p of points) {
    const body = await ctx.llm(`扩写：${p}`)
    ctx.emit({ type: 'note', text: `${body} [marker:扩写完成]` })
  }
}
