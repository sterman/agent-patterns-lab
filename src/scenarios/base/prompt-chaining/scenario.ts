// 提示链（prompt chaining）：供应商合同审阅拆成有序的两次调用（条款盘点 → 逐条审阅意见），步间一道结构校验、末尾一道内容质量门。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  expect: (cond: boolean, code: string, detail?: string) => boolean // 教学断言：mock 抛错 / live 降级成 live-drift（见 src/runtime/mock.ts）
}
export default async function run(ctx: Ctx) {
  const outline = await ctx.llm(CLAUSE_SCAN)
  const points = outline.split('\n').filter(Boolean)
  ctx.emit({ type: 'step', name: `大纲：${points.length} 条` })
  const chapters: string[] = []
  for (const p of points) {
    const chapter = await ctx.llm(reviewPrompt(p))
    chapters.push(chapter)
    ctx.emit({ type: 'note', text: `${chapter} [marker:扩写完成]` })
  }
  const body = chapters.join('\n')
  if (!body.includes('要点说明')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:chapters-drift' })

  // ⚠ 上面那行必须留在**第 18 行**：doc.md:61 与 tests/batch1-pages.test.ts 都按行号定位这条内容质量门
  //   （删掉它就是该页 silent 档的那个变异）。改本文件时不要动它上面的行数。
  //
  // 结构契约（mechanism 档）：每条审阅意见必须以自己的条款名开头；破了就是链断（下游没读懂上游的输出）。
  // 「链断」两档都记同一条证据（guard.block）；差别只在终止：mock 档抛错终止，
  // live 档真实模型会改写措辞，「不以条款名开头」是输出差异不是运行故障 → 降级成 live-drift。
  const broken = points.filter((p, i) => !chapters[i].startsWith(p))
  if (broken.length > 0) ctx.emit({ type: 'guard.block', rule: 'checkpoint-failed' })
  ctx.expect(broken.length === 0, 'checkpoint-failed', `${broken.length}/${points.length} 段跑偏`)
}

// 业务输入放在函数之后：第 18 行是行号锚点（doc.md:61 + tests/batch1-pages.test.ts），
// 常量写在它上面会把质量门整体下移。模块级 const 在 run 被调用前已初始化，先引用后声明是安全的。
//
// 真实输入形态：采购部在合同管理系统里审一份供应商框架合同，节选是系统导出的条款片段
// （条号 + 正文），审阅意见要回填成「条款名｜条号 —— 意见」的批注行。
export const CLAUSE_SCAN = [
  '你是采购部合同审阅助理，在合同管理系统里处理供应商框架合同 CT-2026-118',
  '（供应商：宁波精工注塑有限公司｜标的：外壳注塑件｜年额 480 万元｜账期 60 天）。',
  '本步只做条款盘点：从合同节选里挑出最需要法务复核的 3 条，一行一条，格式「条款名｜条号」。',
  '硬约束：只输出 3 行；条款名 ≤10 字；条号必须原样引用节选；不加编号、不写理由。',
  '禁止项：不许补节选之外的条款，不许改写金额与百分比。',
  '',
  '合同节选：',
  '第 3.1 条：原材料涨跌幅超过 8% 时，供方可在 30 天内提出调价，需附第三方行情截图。',
  '第 5.4 条：下单后 15 个自然日内到货，逾期按合同总额 0.3%/日计违约金。',
  '第 7.2 条：批次不良率上限 1.5%，超限需 3 个工作日内换货，运费由供方承担。',
  '第 9.3 条：连续两个季度交付及时率低于 90%，需方有权单方终止且不承担赔偿。',
].join('\n')

// 第二步只认第一步的原文：批注要以条款名开头，才能回填到对应条号下。
export const reviewPrompt = (clause: string) => [
  `条款：${clause}`,
  '你是采购部合同审阅助理，这一步写审阅意见，回填到合同批注系统。',
  '格式硬约束：必须以上面这条条款名原样开头（「条款名｜条号」，一字不改），紧接着写「——要点说明：」，',
  '再写风险判断与一条可执行的修改建议，合计 ≤80 字、不分行。',
  '禁止项：不许改条号、不许编造节选之外的数字、不许写「建议双方协商」这类空话。',
].join('\n')