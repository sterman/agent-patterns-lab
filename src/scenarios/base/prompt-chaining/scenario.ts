// 提示链（prompt chaining）：把一次大任务拆成有顺序的多次模型调用，
// 上一次的输出是下一次的输入 —— 步间可插校验点，末尾再补一道内容质量门。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}
export default async function run(ctx: Ctx) {
  const outline = await ctx.llm('列出 3 个要点')
  const points = outline.split('\n').filter(Boolean)
  ctx.emit({ type: 'step', name: `大纲：${points.length} 条` })
  const chapters: string[] = []
  for (const p of points) {
    const chapter = await ctx.llm(`扩写：${p}`)
    chapters.push(chapter)
    ctx.emit({ type: 'note', text: `${chapter} [marker:扩写完成]` })
  }
  const body = chapters.join('\n')
  if (!body.includes('要点说明')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:chapters-drift' })

  // 结构契约（mechanism 档）：每章必须以自己的要点开头；破了就是链断，直接致命错误
  const broken = points.filter((p, i) => !chapters[i].startsWith(p))
  if (broken.length > 0) {
    ctx.emit({ type: 'guard.block', rule: 'checkpoint-failed' })
    throw new Error(`checkpoint-failed: ${broken.length}/${points.length} 段跑偏`)
  }
}