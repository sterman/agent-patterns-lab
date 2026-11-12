// 提示链（prompt chaining）：把一次大任务拆成有顺序的多次模型调用，上一次的输出是下一次的输入 —— 末尾补一道内容质量门。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean // 教学断言：mock 抛错 / live 降级成 live-drift（见 src/runtime/mock.ts）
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

  // ⚠ 上面那行必须留在**第 18 行**：doc.md:61 与 tests/batch1-pages.test.ts 都按行号定位这条内容质量门
  //   （删掉它就是该页 silent 档的那个变异）。改本文件时不要动它上面的行数。
  //
  // 结构契约（mechanism 档）：每章必须以自己的要点开头；破了就是链断。
  // 「链断」两档都记同一条证据（guard.block）；差别只在终止：mock 档抛错终止，
  // live 档真实模型会扩写（实测 324 字符），「不以要点开头」是输出差异不是运行故障 → 降级成 live-drift。
  const broken = points.filter((p, i) => !chapters[i].startsWith(p))
  if (broken.length > 0) ctx.emit({ type: 'guard.block', rule: 'checkpoint-failed' })
  ctx.expect(broken.length === 0, 'checkpoint-failed', `${broken.length}/${points.length} 段跑偏`)
}