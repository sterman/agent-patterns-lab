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

  const drifted: string[] = []
  for (const p of points) {
    const body = await ctx.llm(`扩写：${p}`)
    // 校验点：这一段还在说这个要点吗？
    // 删掉这段 if，本页的 fail 就会「跑通」并输出错误内容 —— 这正是链式调用的真实失效。
    if (!body.includes(p)) drifted.push(p)
    ctx.emit({ type: 'note', text: `${body} [marker:扩写完成]` })
  }

  if (drifted.length > 0) {
    ctx.emit({ type: 'guard.block', rule: 'checkpoint-failed' })
    throw new Error(`checkpoint-failed: ${drifted.length}/${points.length} 段跑偏`)
  }
}
