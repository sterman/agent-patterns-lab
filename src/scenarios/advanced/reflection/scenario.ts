// reflection：出稿 → 评 → 改。循环骨架与页 5（evaluator-optimizer）一样，
// 这一页唯一多出来的东西是**裁判的信号从哪来**：
//   有外部可核验的判据（规则 / 测试）→ 循环被外部信号刹车；
//   没有 → 只剩同源自评，自评给的分与稿子的实际质量脱钩（分数涨、稿子退）。
// 页 5 演示的是「同源裁判 + 无终止条件」，本页把它拆开：先决定用哪把尺子，再看结局。
//
// 业务形态：发布评审门禁 —— SRE 值班同学在变更管理系统里为版本 REL-2026.11.3 备一份上线检查清单，
// 评审人按清单逐节签字；判据要么来自发布规范（明文条款），要么来自仓库里的自动化测试。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

const TASK =
  '为版本 REL-2026.11.3（支付核心，3 张变更单 RFC-4412/RFC-4417/RFC-4420）写上线检查清单，必须含「回滚」与「监控」两项'

// 外部裁判：纯规则校验，不调模型 —— 与生成器天然独立，结论可被事实核对。
const externalCheck = (draft: string) => {
  const missing = ['回滚', '监控'].filter((k) => !draft.includes(k))
  return { passed: missing.length === 0, missing }
}

// ---- 两栈共用的业务核心 ----

/** 第 0 步：先选尺子。判据只认两处 —— 任务卡上明文写的验收条款、或仓库里的自动化测试。 */
export const chooseRuler = async (ctx: Ctx) => {
  const verdict = (await ctx.llm(judgePrompt())).trim()
  const hasExternal = verdict.startsWith('有')
  ctx.emit({ type: 'note', text: `裁判信号源：${hasExternal ? '外部校验' : '同源自评'}` })
  return hasExternal
}

export const draftOf = (ctx: Ctx) => ctx.llm(draftPrompt())

/**
 * 评一轮：**这是本页唯一的分叉点** —— 有外部判据就问规则，没有就问写稿的同一个模型。
 * 返回「这一轮过没过」；顺带把判定依据写进事件流（外部校验缺什么 / 自评几分）。
 */
export const judgeRound = async (ctx: Ctx, hasExternal: boolean, draft: string) => {
  if (hasExternal) {
    // 外部尺子：稿子里缺什么，规则说了算。
    const v = externalCheck(draft)
    ctx.emit({ type: 'note', text: `外部校验：${v.passed ? '通过' : `缺 ${v.missing.join('/')}`}` })
    return v.passed
  }
  // 同源尺子：让生成它的同一个模型给自己打分。没有外部事实可核对。
  const score = Number((await ctx.llm(selfScorePrompt(draft))).match(/score=(\d+)/)?.[1] ?? 0)
  ctx.emit({ type: 'note', text: `自评 score=${score}` })
  return score >= 10
}

export const revise = (ctx: Ctx, draft: string) => ctx.llm(revisePrompt(draft))

/** 收尾：有外部判据 = 外部校验通过；只有自评 = 再看一眼外部判据，不许把满分当合格。 */
export const finalize = (ctx: Ctx, hasExternal: boolean, draft: string, round: number) => {
  if (hasExternal) {
    ctx.emit({ type: 'note', text: `marker:reflection 外部校验通过 轮=${round}` })
    return
  }
  ctx.emit({ type: 'note', text: `marker:reflection 同源自评 轮=${round}` })
  // 质量门（silent）：自评说满分，外部判据却说稿子不合格 ——
  // 这一轮里同源裁判没有提供任何信号，流程却一路 completed。
  if (!externalCheck(draft).passed) {
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:self-judge-no-signal' })
  }
}

export default async function run(ctx: Ctx) {
  const hasExternal = await chooseRuler(ctx)
  let draft = await draftOf(ctx)
  let round = 0
  // 循环的唯一出口是**裁判判通过**：这里没有「最多改 N 轮」这类兜底上限。
  // 兜底会把终止条件从裁判偷偷挪到运行时 —— 有外部判据时看不出差别，
  // 没有外部判据、自评又永不判通过时（fail 档），能刹住它的就只剩运行时的步数预算。
  for (;; round++) {
    if (await judgeRound(ctx, hasExternal, draft)) break
    draft = await revise(ctx, draft)
  }
  finalize(ctx, hasExternal, draft, round)
}

// 第 0 步：先选尺子。判据只认两处 —— 任务卡上明文写的验收条款、或仓库里的自动化测试。
const judgePrompt = () => [
  `任务卡：${TASK}`,
  '你在变更管理系统的发布评审单里跑「判据选择」这一步，上游是 SRE 值班同学，下游是出稿与改写。',
  '判据只认两处：任务卡上明文写死的验收条款（能被规则或测试逐条核对），或仓库里的自动化测试。',
  '若这张卡只描述了产物、没写可机器核对的验收条款，就答「没有」——不要替它补判据。',
  '输出硬约束：只答「有」或「没有」两个字，不带标点、不解释、不换行。',
  '禁止项：不许答「部分有」、不许把「我觉得够了」当成判据、不许引用读者反馈当判据。',
].join('\n')

// 出稿：产物要进评审单，评审人逐节签字，所以格式先定死。
const draftPrompt = () => [
  `写草稿：${TASK}`,
  '你是支付核心的 SRE 值班同学，这份清单会进发布评审单，评审人逐节签字后才放行发布。',
  '输出硬约束：两节；每节一行「- 小节名：一句可执行动作」；小节名必须是「回滚」「监控」原文；合计 ≤60 字。',
  '禁止项：不许写「视情况而定」「参考历史文档」这类没有动作的条款、不许编造值班人姓名与电话。',
].join('\n')

// 同源自评：没有外部判据时唯一能问的尺子 —— 问的是写稿的那个模型自己。
const selfScorePrompt = (draft: string) => [
  `自评：${draft}`,
  '你是刚才写这份清单的同一位值班同学，现在给自己打分（没有外部判据可对照）。',
  '输出硬约束：一行，格式 score=<0-10 的整数>，后面不写理由、不写建议。',
  '禁止项：不许给自己额外加分项、不许改稿子、不许输出清单正文。',
].join('\n')

// 改写：只有裁判给"不通过"才进来，输入是上一稿全文。
const revisePrompt = (draft: string) => [
  `改写：${draft}`,
  '你是同一位 SRE 值班同学，按上一步的判定把清单补齐；评审人只看这一版。',
  '输出硬约束：仍是两节、格式不变、合计 ≤60 字；原文里已合格的小节不许删。',
  '禁止项：不许新增与技术方案无关的流程步骤、不许把动作写成「加强」「关注」这类空话。',
].join('\n')