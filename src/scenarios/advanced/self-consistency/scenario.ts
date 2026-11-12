// self-consistency：同一问题采样多次再投票，前两票一致就早停。
//
// 采样多样性**只能由 prompt 内容决定**：采样序号写进 prompt（各档共用同一份代码与同一份输入模板）。
// 不许用 fixture 闭包里的计数器 —— 导出的 fixture 对象在 worker 里跨 run 复用，计数器会让
// 「同一个 fixture 跑两次」不同，直接撞门 5 的等值断言。
//
// 业务形态：区域补货看板的「库存告警日」估算 —— 计划员按这个数字排补货工单，
// 所以同一个问题要独立采样几次投票，票一分裂就转人工，不许拿先到的那一票当结论。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

const QUESTION = '库存 120 件、每天卖 7 件，第几天会低于 10 件？只回答数字。'
const SAMPLES = 3
const STOCK = 120
const PER_DAY = 7
const THRESHOLD = 10

/** 独立算式复核：第几天是第一个「库存低于 10 件」的那天（不投票、不问模型）。 */
function firstDayBelow(): number {
  for (let d = 1; d <= STOCK; d++) if (STOCK - PER_DAY * d < THRESHOLD) return d
  return -1
}

// 每次采样共用的业务上下文：字段与取值范围写死，避免模型自己换数。
const BRIEF = [
  '你是区域补货看板的库存推算助手（岗位：需求计划员），产物直接进补货工单（计划员照这个数字排单）。',
  '输入：{sku=10086, warehouse=华东-2 号仓, available=120 件, avg_daily_sales=7 件/天, threshold=10 件}。',
  '输出硬约束：只写一个阿拉伯数字（第几天），不带单位、不带算式、不带解释。',
  '禁止项：不许改 120 / 7 / 10 这三个数、不许把结果写成「约两周」这类估算、不许输出 JSON。',
].join('\n')

const samplePrompt = (i: number) => [`采样 #${i}/${SAMPLES}：${QUESTION}`, BRIEF].join('\n')

export default async function run(ctx: Ctx) {
  const votes: string[] = []
  for (let i = 1; i <= SAMPLES; i++) {
    const ans = (await ctx.llm(samplePrompt(i))).trim()
    votes.push(ans)
    ctx.emit({ type: 'step', name: `采样 ${i}：${ans}` })
    // 前两票一致就早停 —— 采样次数本身就是这页最该被看见的数字。
    if (votes.length === 2 && votes[0] === votes[1]) break
  }
  // 这页的判据是「全票一致才收」：2:1 也算分裂，结论会取决于先抽到哪一票。
  // mock 档（固定 fixture）分票就是致命错误；live 档分票是模型的采样差异 → 记证据后降级成 live-drift。
  const agreed = votes.every((v) => v === votes[0])
  if (!agreed) ctx.emit({ type: 'guard.block', rule: 'vote-disagreement' })
  ctx.expect(agreed, 'vote-disagreement', `票=${votes.join('/')}（结论由先抽到的那一票决定，不由证据决定）`)

  // 全票一致 ≠ 答案正确：样本相关时，同一个错答案会被原样复述几遍（silent 侧）。
  // 投票器手里没有独立信号，只能靠一道**不依赖模型**的质量门兜底 ——
  // 用算式复算「第几天低于 10 件」，对不上就留类型化证据，然后照常收尾（completed）。
  const consensus = Number(votes[0])
  const expected = firstDayBelow()
  if (!Number.isFinite(consensus) || consensus !== expected) {
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:unverified-consensus' })
    ctx.emit({ type: 'note', text: `marker:自一致但算错 票=${votes[0]}×${votes.length} 正确=${expected}` })
    return
  }
  ctx.emit({ type: 'note', text: `marker:self-consistency 票=${votes[0]}×${votes.length}` })
}