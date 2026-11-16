// 成本预算：先量，再停。这一页把「量什么」写成代码 —— 记账口径漏掉一半，
// 预算就永远不会被触发：输入字符一路记着，`llm.result.outputChars` 那半边没人看。
// 末尾的审计按真值（输入 + 输出）校对，它看得见超支，但它不是循环的刹车 —— 那时已经跑完了。
//
// 业务形态：发布管理系统（Release Portal）里给版本 REL-2026.11.3 写五节发布说明，
// 每节一次模型调用；页面按字符给这次生成设一个预算，撞线就该停手等人工接手。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

const TASK = '为版本 REL-2026.11.3 写发布说明的一节'
export const PLAN = ['背景', '改动', '风险', '回滚', '时间线']
// 本次运行的成本预算（字符）：输入 + 输出合计。口径见 doc.md 的「成本口径」。
export const BUDGET_CHARS = 1500

// 每节的写法要求：发布说明的五节模板，读者是研发、客服、销售三方。
const SECTION_SPEC: Record<string, string> = {
  背景: '≤120 字、一段话；点名 RFC-4412/RFC-4417/RFC-4420 三张变更单；说明影响哪 3 条业务线。',
  改动: '≤160 字、逐条列 3 项用户可见变化；每条以动词开头；不许写内部实现细节。',
  风险: '≤120 字；必须保留风险等级（低/中/高）与触发告警的阈值。',
  回滚: '≤140 字；写出回滚触发条件、回滚动作与责任岗位；不许只写「按流程回滚」。',
  时间线: '≤100 字；只写发布窗口与观察期，日期照抄 2026-11-14 22:00，不许改。',
}

// 每节都带同一段业务上下文：谁在写、写给谁、输入字段是什么。
export const sectionPrompt = (section: string) =>
  [
    `写「${section}」：${TASK}`,
    '你是发布管理系统（Release Portal）里的发布说明撰写人，读者是研发值班、客服一线与销售支持。',
    '输入：version=REL-2026.11.3｜窗口 2026-11-14 22:00｜变更单 RFC-4412/RFC-4417/RFC-4420｜业务线 3 条。',
    `本节要求：${SECTION_SPEC[section]}`,
    '禁止项：不许编造变更单号、不许出现「详见」「如上」这类指代、不许改金额与百分比。',
  ].join('\n')

export default async function run(ctx: Ctx) {
  let promptChars = 0 // 记账口径：只有输入
  let outputChars = 0 // 只出现在末尾审计里，不参与循环的刹车
  let sections = 0

  for (const section of PLAN) {
    const prompt = sectionPrompt(section)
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