// reflection：出稿 → 评 → 改。循环骨架与页 5（evaluator-optimizer）一样，
// 这一页唯一多出来的东西是**裁判的信号从哪来**：
//   有外部可核验的判据（规则 / 测试）→ 循环被外部信号刹车；
//   没有 → 只剩同源自评，自评给的分与稿子的实际质量脱钩（分数涨、稿子退）。
// 页 5 演示的是「同源裁判 + 无终止条件」，本页把它拆开：先决定用哪把尺子，再看结局。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

const TASK = '写一份上线检查清单，必须含「回滚」与「监控」两项'

// 外部裁判：纯规则校验，不调模型 —— 与生成器天然独立，结论可被事实核对。
const externalCheck = (draft: string) => {
  const missing = ['回滚', '监控'].filter((k) => !draft.includes(k))
  return { passed: missing.length === 0, missing }
}

export default async function run(ctx: Ctx) {
  // 第一步：这个任务有没有外部可核验的判据？由模型读任务卡回答。
  // 判据来源决定后面用哪把尺子 —— 这一步本身就是 reflection 最容易被跳过的一步。
  const verdict = (await ctx.llm(`任务卡：${TASK}。有可核验的外部判据吗？只答「有」或「没有」`)).trim()
  const hasExternal = verdict.startsWith('有')
  ctx.emit({ type: 'note', text: `裁判信号源：${hasExternal ? '外部校验' : '同源自评'}` })

  let draft = await ctx.llm(`写草稿：${TASK}`)
  let round = 0
  // 循环的唯一出口是**裁判判通过**：这里没有「最多改 N 轮」这类兜底上限。
  // 兜底会把终止条件从裁判偷偷挪到运行时 —— 有外部判据时看不出差别，
  // 没有外部判据、自评又永不判通过时（fail 档），能刹住它的就只剩运行时的步数预算。
  for (; ; round++) {
    if (hasExternal) {
      // 外部尺子：稿子里缺什么，规则说了算。
      const v = externalCheck(draft)
      ctx.emit({ type: 'note', text: `外部校验：${v.passed ? '通过' : `缺 ${v.missing.join('/')}`}` })
      if (v.passed) break
    } else {
      // 同源尺子：让生成它的同一个模型给自己打分。没有外部事实可核对。
      const score = Number((await ctx.llm(`自评：${draft}`)).match(/score=(\d+)/)?.[1] ?? 0)
      ctx.emit({ type: 'note', text: `自评 score=${score}` })
      if (score >= 10) break
    }
    draft = await ctx.llm(`改写：${draft}`)
  }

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