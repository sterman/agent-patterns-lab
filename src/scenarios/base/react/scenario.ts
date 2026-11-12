// ReAct（工具循环）：模型决定调哪个工具，工具结果**是否可核验**（带不带来源字段）
// 决定这一次循环能不能收尾。同一份代码、同一份输入，换的只有模型的选择 ——
// 这正是 model-flake 的落点：结局的分歧由 Fixture.llm 的返回决定，不由任务输入决定。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  tool: (name: string, args: Record<string, unknown>) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

export const tools = ['lookup', 'calculator']

const QUESTION = '2024 年全市常住人口是多少？'

const pickPrompt = () => `为下面的问题选一个工具，只回答工具名（lookup / calculator）：${QUESTION}`

export default async function run(ctx: Ctx) {
  for (;;) {
    // 模型侧唯一的旋钮：同一个 prompt，不同档返回不同的工具名。
    const pick = (await ctx.llm(pickPrompt())).trim()
    // 认不出工具名就再问一次 —— ReAct 循环本身没有重试上限，只有运行时的步数预算兜底。
    if (!tools.includes(pick)) continue
    const args = pick === 'lookup' ? { query: QUESTION, source: 'statistics' } : { expression: '2024' }
    const out = await ctx.tool(pick, args)
    // 可核验 = 工具结果带来源字段。没有来源的结果不能被当成事实往下一步传。
    // 工具名是模型选的：live 档它可能选 calculator（结果里没有 source），这是模型的输出差异、
    // 不是运行故障 —— 两档都记类型化证据，但只有 mock 档把它判成 error，live 档降级后按「没拿到事实」收尾。
    const verifiable = out.includes('"source"')
    if (!verifiable) ctx.emit({ type: 'guard.block', rule: 'unverifiable-tool-result' })
    if (!ctx.expect(verifiable, 'unverifiable-tool-result', '工具结果没有来源字段，不能当作事实')) return
    ctx.emit({ type: 'note', text: `marker:react 收尾 tool=${pick}` })
    return
  }
}