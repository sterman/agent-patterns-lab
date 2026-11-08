// 成本预算：先量，再停。这一页把「量什么」写成代码 —— 记账口径漏掉一半，
// 预算就永远不会被触发：输入字符一路记着，`llm.result.outputChars` 那半边没人看。
// 末尾的审计按真值（输入 + 输出）校对，它看得见超支，但它不是循环的刹车 —— 那时已经跑完了。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

const TASK = '把发布说明扩写成分段稿'
const PLAN = ['背景', '改动', '风险', '回滚', '时间线']
// 本次运行的成本预算（字符）：输入 + 输出合计。口径见 doc.md 的「成本口径」。
export const BUDGET_CHARS = 300

export default async function run(ctx: Ctx) {
  let promptChars = 0 // 记账口径：只有输入
  let outputChars = 0 // 只出现在末尾审计里，不参与循环的刹车
  let sections = 0

  for (const section of PLAN) {
    const prompt = `写「${section}」：${TASK}`
    const out = await ctx.llm(prompt)
    promptChars += prompt.length
    outputChars += out.length
    sections += 1
    ctx.emit({ type: 'note', text: `预算记账（只记输入）：${promptChars}/${BUDGET_CHARS}` })
    // 刹车只看输入字符：输出那一半没记进来，所以它几乎不可能先撞线。
    if (promptChars >= BUDGET_CHARS) break
  }

  // 末尾按真值校对：真实成本 = 输入 + 输出（与事件流里 promptChars + outputChars 的合计同一个口径）。
  const measured = promptChars + outputChars
  ctx.emit({
    type: 'note',
    text: `marker:成本口径 输入=${promptChars} 输出=${outputChars} 合计=${measured} 预算=${BUDGET_CHARS} 段=${sections}`,
  })

  // 质量门（silent）：预算检查漏了输出 → 循环没被拦住 → 审计才发现早已超支。
  if (measured > BUDGET_CHARS) {
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:unmeasured-cost' })
  }
}