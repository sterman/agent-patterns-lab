// 护栏 / 守卫（guardrails）：在模型调用前后放一道**规则闸门**，不合规的输入/输出就不许往下走。
// 本页演示的是「规则定义过期」：闸门里写的还是 2023-06 的旧订单号格式（ORD-<数字>），
// 而现行订单号已经是 A-<年份>。规则没跟着改，闸门就把**合法输入**当成了坏输入 —— 误杀。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

// 规则定义（2023-06 版，未随订单系统升级更新）：只认旧系统格式
const ORDER_ID_RULE = /^ORD-\d+$/

export default async function run(ctx: Ctx) {
  const field = await ctx.llm('抽取工单字段：用户申请退款')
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

  const reply = await ctx.llm(`受理退款：${id}`)
  ctx.emit({ type: 'note', text: `marker:放行 ${id} → ${reply}` })
}