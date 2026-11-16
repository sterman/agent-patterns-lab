// 记忆（memory）：把对话里的事实写进记忆库，回答时再读回来。
// 本页演示的是「**没有淘汰策略**」的记忆：写入永远按轮次追加（不覆盖、不降权、不设容量上限），
// 读取永远取前 WINDOW 条 —— 于是会话越长，读窗口里塞的越是旧条目，当下需要的那条反而读不到。
//
// 业务形态：客服记忆库 —— 客户档案 + 若干轮对话，答下一句时要命中「这一轮真正需要的」那条记忆。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

export const WINDOW = 2 // 上下文里只放得下 2 条记忆
// 只演示**最近 4 轮**：mock 档两档分别是 2 轮 / 4 轮，全在范围内 → 事件流逐字节不变；
// 而 live 档模型对「切分对话历史」会吐任意长度的历史（实测一口气 13 行以上），
// 不设上限就会把 40 步预算吃光（实测 live ok 档 steps-over-max，页面以 error 收场）。
// 本页的教学点是「没有淘汰策略」，与历史有多长无关，所以按最近 N 轮截断。
export const MAX_TURNS = 4
const QUESTION = '退货政策是什么'

// 输入：客户档案 + 客服会话原文（真实字段形态：客户说什么、客服答什么）。
const CONVERSATION = [
  '客户 W-2207（金卡，近 30 天 3 单）：以后回答我问题尽量简短，别写长篇。',
  '客服：好的，已记录您的偏好。',
  '客户 W-2207：上周买的那条降噪耳机想退，你们退货怎么处理？',
  '客服：7 天无理由退，运费我们承担。',
].join('\n')

export const splitPrompt = () => [
  '你是客服会话归档器。把下面的对话按「客户一句 + 客服一句」切成一问一答的轮次，',
  '一行一轮，格式「问：<客户原话>|答：<客服原话>」；不要总结、不要补全、不要加轮次编号。',
  `对话原文：\n${CONVERSATION}`,
].join('\n')

// 每轮只抽「客户明确说过、下次还用得上」的事实；客服的承诺不算客户偏好。
export const extractPrompt = (turn: string) => [
  `提炼要点：${turn}`,
  '你是客服记忆库的写入器：只抽客户明确说过的、下次对话还用得上的事实，一行一条，格式「类型：事实」，≤20 字。',
  '禁止项：不许推断、不许把客服的承诺写成客户偏好、不许合并两条事实。',
].join('\n')

export const answerPrompt = (memories: string) => [
  `根据记忆回答：${memories}｜问题：${QUESTION}`,
  '你是客服助理：只用记忆里的事实回答，记忆里没有就说「需要确认」；≤30 字，禁止编造条款与时效。',
].join('\n')

export default async function run(ctx: Ctx) {
  const history = (await ctx.llm(splitPrompt())).split('\n').filter(Boolean).slice(-MAX_TURNS)
  ctx.emit({ type: 'step', name: `记忆：${history.length} 轮对话` })

  const store: { key: string; value: string }[] = []
  for (const [i, turn] of history.entries()) {
    const value = await ctx.llm(extractPrompt(turn))
    const key = `turn-${i + 1}`
    // 只写不淘汰：没有任何替换 / 过期 / 容量上限 —— 这就是本页要演示的那个缺陷本身
    ctx.emit({ type: 'memory.write', key })
    store.push({ key, value })
  }

  // 读窗口取前 WINDOW 条（最旧的），再探测「本轮真正需要的那条」在不在窗口里
  const window = store.slice(0, WINDOW)
  ctx.emit({ type: 'step', name: `读取记忆：前 ${window.length} 条` })
  for (const m of window) ctx.emit({ type: 'memory.read', key: m.key, hit: true })
  const latest = store[store.length - 1]
  if (latest && !window.some((m) => m.key === latest.key)) {
    // 需要的没读到：这一条 hit=false 就是「旧记忆挤占上下文」的类型化证据
    ctx.emit({ type: 'memory.read', key: latest.key, hit: false })
  }

  const answer = await ctx.llm(answerPrompt(window.map((m) => m.value).join('；')))
  if (answer.includes('7 天')) {
    ctx.emit({ type: 'note', text: 'marker:记忆命中 7 天' })
  } else {
    // 安静失效：流程 completed，只有质量门看得见「答案没落在当下需要的那条记忆上」
    ctx.emit({ type: 'note', text: 'marker:记忆未命中 7 天' })
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:stale-memory' })
  }
}