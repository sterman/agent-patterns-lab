// 路由（routing）：先一次分类，再把请求交给对应处理器 —— 分类错，后面全错，且不会报错。
// 本页唯一的失效形态是 silent：流程 completed，但类分错了，只有结果形状质量门看得见。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

const TASK = '同一笔订单被重复扣款两次，怎么退？'

export default async function run(ctx: Ctx) {
  // 第一次调用只做分类：产出一个标签，没有置信度、也没有第二意见。
  // 边界模糊的账单请求会被判成客服类 —— 这里没有任何东西会因此报错。
  const cls = (await ctx.llm(`分类：${TASK}`)).trim()
  const route = cls === 'billing' ? 'billing' : 'support'
  ctx.emit({ type: 'step', name: `路由：${route}` })

  const answer = route === 'billing' ? await ctx.llm('账单：开退款工单') : await ctx.llm('客服：回常见问题')
  ctx.emit({ type: 'note', text: `${answer} [marker:路由完成]` })

  // 质量门检查的是结果形状（账单类请求的答复必须带工单号），不是分类器自己说它几分：
  // 措辞再像真的，没有 ticket= 也不算答对。走错类时这条会响，但流程已经 completed。
  if (!answer.includes('ticket=')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:misrouted' })
}