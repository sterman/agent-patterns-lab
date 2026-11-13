// 本页专属 fixture：ok / failSilent / fail 三档都由本页触发，不靠全局关键词兜底。
// 三档的输入与任务一律合法 —— 失败来自「裁判与生成同源、没有独立信号」或「裁判本身不终止」，
// 不是「输入坏了 / 模型返回空串」（catalog §8）。
import type { Fixture } from '../../../runtime/mock'

// 生成器第一稿：卖点还在，但语气偏硬（第一轮评审据此给 9 分）。
const DRAFT = '初稿：三个卖点都在，语气偏硬'

// ok：第一轮 9 分 → 改写补例子 → 第二轮 10 分 → 停。要点一直在稿子里。
export const ok: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('写草稿')) return DRAFT
    if (prompt.startsWith('评审：')) return prompt.includes('初稿') ? 'score=9' : 'score=10'
    return '定稿：三个要点都在，补了例子'
  },
}

// failSilent：分数照样 9 → 10 单调上升，可稿子把「要点」改没了。
// 同源裁判评的是「读起来顺不顺」，不是「要点还在不在」—— 分数和内容质量脱钩。
export const failSilent: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('写草稿')) return DRAFT
    if (prompt.startsWith('评审：')) return prompt.includes('初稿') ? 'score=9' : 'score=10'
    return '定稿：写得更顺了'
  },
}

// fail：裁判永远只给 4 分（它自己不知道什么叫「够了」）→ 终止条件无从满足 → 改写没有终点。
export const fail: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('写草稿')) return DRAFT
    if (prompt.startsWith('评审：')) return 'score=4'
    return '定稿：换了个说法'
  },
}