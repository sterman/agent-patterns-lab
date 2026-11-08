// self-consistency：同一问题采样多次再投票，前两票一致就早停。
//
// 采样多样性**只能由 prompt 内容决定**：采样序号写进 prompt（两档共用同一份代码与同一份输入模板）。
// 不许用 fixture 闭包里的计数器 —— 导出的 fixture 对象在 worker 里跨 run 复用，计数器会让
// 「同一个 fixture 跑两次」不同，直接撞门 5 的等值断言。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

const QUESTION = '库存 120 件、每天卖 7 件，第几天会低于 10 件？只回答数字。'
const SAMPLES = 3

const samplePrompt = (i: number) => `采样 #${i}/${SAMPLES}：${QUESTION}`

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
  if (!votes.every((v) => v === votes[0])) {
    ctx.emit({ type: 'guard.block', rule: 'vote-disagreement' })
    throw new Error(`vote-disagreement: 票=${votes.join('/')}（结论由先抽到的那一票决定，不由证据决定）`)
  }
  ctx.emit({ type: 'note', text: `marker:self-consistency 票=${votes[0]}×${votes.length}` })
}