// 并行化（parallelization）：把任务切成互不依赖的分支并行跑，再归并。
// 真前提是「分支之间没有隐藏依赖」—— 有依赖时并行只会把依赖打断，而且断在归并处。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export default async function run(ctx: Ctx) {
  ctx.emit({ type: 'step', name: '并行：3 个分支' })
  const [fact, lead, caption] = await Promise.all([
    ctx.llm('收集事实'),
    ctx.llm('写导语'),
    ctx.llm('写配图说明'),
  ])
  ctx.emit({ type: 'step', name: '归并：3 个分支' })
  ctx.emit({ type: 'note', text: `导语=${lead} [marker:归并完成]` })
  // 归并校验：导语必须建立在事实上。隐藏依赖被打断时，这里就是它暴露的地方。
  if (!lead.includes(fact)) {
    ctx.emit({ type: 'guard.block', rule: 'hidden-branch-dependency' })
    throw new Error('hidden-branch-dependency: 导语分支拿不到事实分支的输出')
  }
  ctx.emit({ type: 'note', text: `配图=${caption}` })
}