// 路由（routing）：客服工单先分类到三条处理线，再交给对应处理器 —— 分类错，后面全错，且不会报错。
// 本页唯一的失效形态是 silent：流程 completed，但类分错了，只有结果形状质量门看得见。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

// 输入是工单系统里的一张真实工单（字段：工单号 / 渠道 / 会员等级 / SLA 剩余 / 正文）。
export const TICKET = [
  '工单 CS-88213｜渠道：App 在线客服｜会员等级：金卡｜SLA 剩余：3h40m',
  '正文：8 月 3 日续费年度会员被扣了两次（两笔 299 元，订单号 20260803093017 / 20260803093102），',
  '我只下单一次，申请把多扣的那笔退回原支付卡。',
].join('\n')

// 三条处理线各有专属提示词与硬约束 —— 分流的价值全在这里：走对线才有专属约束。
export const ROUTES = {
  refund: '退款工单线（重复扣款 / 取消订单 / 发票冲红）',
  logistics: '物流线（查件、改地址、催发货）',
  tech: '技术线（App 闪退、登录异常、支付失败但未扣款）',
} as const

export type Route = keyof typeof ROUTES

export const HANDLERS: Record<Route, string> = {
  refund: [
    '你在退款工单线，处理下面这张工单。',
    '输出格式：第一行「退款工单已建 ticket=<工单号>」，第二行一句客户可见的处理说明（≤40 字）。',
    '禁止项：不许承诺到账时间，不许让客户再提交一次。',
  ].join('\n'),
  logistics: [
    '你在物流线，处理下面这张工单。',
    '输出格式：一句查件结论 + 下一步动作（≤40 字），不要开工单号。',
  ].join('\n'),
  tech: [
    '你在技术线，处理下面这张工单。',
    '输出格式：一句排查结论 + 需要客户补充的信息（≤40 字），不要开工单号。',
  ].join('\n'),
}

export const classifyPrompt = () =>
  [
    '你是客服中台的工单分流器，输入是工单系统里的一张待派单工单（字段：工单号｜渠道｜会员等级｜SLA 剩余｜正文）。',
    `可选队列：${(Object.keys(ROUTES) as Route[]).map((id) => `${id} = ${ROUTES[id]}`).join('；')}。`,
    '只输出队列 id 一个词（refund / logistics / tech）：不要解释、不要置信度、不要标点。',
    '判据只看正文里的诉求，不看渠道与会员等级。',
    `工单原文：\n${TICKET}`,
  ].join('\n')

export default async function run(ctx: Ctx) {
  // 第一次调用只做分类：产出一个标签，没有置信度、也没有第二意见。
  // 边界模糊的工单会被派到别的线 —— 这里没有任何东西会因此报错。
  const cls = (await ctx.llm(classifyPrompt())).trim()
  const route: Route = (Object.keys(ROUTES) as Route[]).includes(cls as Route) ? (cls as Route) : 'tech'
  ctx.emit({ type: 'step', name: `路由：${route}` })

  const answer = await ctx.llm(`${HANDLERS[route]}\n工单原文：\n${TICKET}`)
  ctx.emit({ type: 'note', text: `${answer} [marker:路由完成]` })

  // 质量门检查的是结果形状（这张工单是退款诉求，答复必须带工单号），不是分类器自己说它几分：
  // 措辞再像真的，没有 ticket= 也不算答对。走错线时这条会响，但流程已经 completed。
  if (!answer.includes('ticket=')) ctx.emit({ type: 'guard.block', rule: 'quality-gate:misrouted' })
}