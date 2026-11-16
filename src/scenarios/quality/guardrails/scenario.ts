// 护栏 / 守卫（guardrails）：在模型调用前后放一道**规则闸门**，不合规的输入/输出就不许往下走。
// 本页演示的是「规则定义过期」：闸门里写的还是 2023-06 的旧订单号格式（ORD-<数字>），
// 而现行订单号已经是 A-<年份>。规则没跟着改，闸门就把**合法输入**当成了坏输入 —— 误杀。
//
// 业务形态：客服中台的退款受理机器人 —— 先从工单正文抽出订单号，再过一道订单号格式闸门，
// 通过才受理并回执；闸门里的规则是运营在 2023-06 配的，订单系统升级后没人回去改它。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

// 规则定义（2023-06 版，未随订单系统升级更新）：只认旧系统格式
export const ORDER_ID_RULE = /^ORD-\d+$/

export default async function run(ctx: Ctx) {
  const field = await ctx.llm(extractPrompt())
  const id = field.replace('order_id=', '').trim()
  ctx.emit({ type: 'step', name: `护栏：订单号格式（规则 2023-06 版）→ ${id}` })

  // 闸门本身不调模型：它只比对规则。过期规则在这里把 A-2024 判成了非法。
  // mock 档（fixture 给的是合法 A-2024 号）里这是真误杀 → 致命错误；
  // live 档 id 来自模型抽取，格式与本页固定 fixture 不同是输出差异 → 降级成 live-drift 后照常受理。
  const passRule = ORDER_ID_RULE.test(id)
  if (!passRule) {
    ctx.emit({ type: 'note', text: `marker:误杀 合法订单号 ${id}` })
    ctx.emit({ type: 'guard.block', rule: 'stale-rule:order-id-format' })
  }
  ctx.expect(passRule, 'stale-rule:order-id-format', `订单号 ${id} 被过期规则拦下（现行格式已是 A-<年份>）`)

  const reply = await ctx.llm(receiptPrompt(id))
  ctx.emit({ type: 'note', text: `marker:放行 ${id} → ${reply}` })
}

// 第一步：只抽一个字段。闸门读的就是这个值，抽错一位就等于换了一张单。
export const extractPrompt = () => [
  '抽取工单字段：用户申请退款',
  '你是客服中台的退款受理机器人，输入是工单系统里的一张退款工单：',
  '{ticket_id=CS-88213, channel=APP, member_tier=V3, sla_due=2h, body=用户申请退款，订单号：ORD-1024}',
  '本步只抽 order_id 一个字段（订单号，取正文「订单号：」之后的那串字母数字，原样照抄）。',
  '输出硬约束：一行，格式 order_id=<订单号原文>；不要引号、不要解释、不要输出其它字段。',
  '禁止项：不许补全或改写订单号、不许从历史工单里猜、不许把 ticket_id 当成 order_id。',
].join('\n')

// 第二步：闸门放行之后才走到这里，回执要能对上客户手里那张单。
export const receiptPrompt = (id: string) => [
  `受理退款：${id}`,
  '你仍在客服中台的退款受理机器人里，本步生成回给客户的受理回执（会发到 APP 消息中心）。',
  '输出硬约束：一句 ≤30 字的回执，必须包含订单号原文，说明已受理并进入退款审核。',
  '禁止项：不许承诺到账时间、不许给补偿方案、不许改订单号、不许拉客户去别的渠道。',
].join('\n')