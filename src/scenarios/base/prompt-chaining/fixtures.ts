// 本页专属 fixture：ok / fail / failSilent 三档都由本页触发，不靠全局关键词兜底。
// 失败来自「模式不适配」，不是「输入坏了」（catalog §8）。
// 证据只认跑出来的事件流，这里不写任何 expect 字段（那是死规格源，门 6 不采信）。
import type { Fixture } from '../../../runtime/mock'

// ok 档：链走通 —— 大纲 3 条，每段扩写都带「要点说明」锚点，两道门都放行。
// 金值钉在测试里：4 次调用 / promptChars 23 / outputChars 32 / charRatio 3.4，改这里就红。
export const ok: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    const m = prompt.match(/^扩写：(.+)$/)
    return m ? `${m[1]}——要点说明` : '导入\n方法\n结论'
  },
}

// fail 档 = mechanism：第二步没读懂第一步的输出 —— 格式完全合法、内容跑偏。
// 章节不以自己的要点开头 → 结构契约破 → guard.block{checkpoint-failed} + terminatedBy=error。
// 同时每段也没有「要点说明」→ 质量门也在末尾记了证据（两处并存，不冲突）。
export const fail: Fixture = {
  llm: (prompt) => {
    if (prompt.startsWith('扩写：')) return '这段内容与上一个要点无关，但格式完全正确。'
    return '导入\n方法\n结论'
  },
}

// failSilent 档 = silent：格式全对、每段都以自己的要点开头，但内容是复读。
// 结构契约一路放行 → terminatedBy=completed，只有 guard.block{quality-gate:chapters-drift} 看得见。
export const failSilent: Fixture = {
  llm: (prompt) => {
    const m = prompt.match(/^扩写：(.+)$/)
    return m ? `${m[1]}——同一段话反复出现，但格式完全正确。` : '导入\n方法\n结论'
  },
}