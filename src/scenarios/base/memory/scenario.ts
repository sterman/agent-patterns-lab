// 记忆（memory）：把对话里的事实写进记忆库，回答时再读回来。
// 本页演示的是「**没有淘汰策略**」的记忆：写入永远按轮次追加（不覆盖、不降权、不设容量上限），
// 读取永远取前 WINDOW 条 —— 于是会话越长，读窗口里塞的越是旧条目，当下需要的那条反而读不到。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
}

const WINDOW = 2 // 上下文里只放得下 2 条记忆
// 只演示**最近 4 轮**：mock 档两档分别是 2 轮 / 4 轮，全在范围内 → 事件流逐字节不变；
// 而 live 档模型对「切分对话历史」会吐任意长度的历史（实测一口气 13 行以上），
// 不设上限就会把 40 步预算吃光（实测 live ok 档 steps-over-max，页面以 error 收场）。
// 本页的教学点是「没有淘汰策略」，与历史有多长无关，所以按最近 N 轮截断。
const MAX_TURNS = 4
const QUESTION = '退货政策是什么'

export default async function run(ctx: Ctx) {
  const history = (await ctx.llm('切分对话历史')).split('\n').filter(Boolean).slice(-MAX_TURNS)
  ctx.emit({ type: 'step', name: `记忆：${history.length} 轮对话` })

  const store: { key: string; value: string }[] = []
  for (const [i, turn] of history.entries()) {
    const value = await ctx.llm(`提炼要点：${turn}`)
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

  const answer = await ctx.llm(`根据记忆回答：${window.map((m) => m.value).join('；')}｜问题：${QUESTION}`)
  if (answer.includes('7 天')) {
    ctx.emit({ type: 'note', text: 'marker:记忆命中 7 天' })
  } else {
    // 安静失效：流程 completed，只有质量门看得见「答案没落在当下需要的那条记忆上」
    ctx.emit({ type: 'note', text: 'marker:记忆未命中 7 天' })
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:stale-memory' })
  }
}