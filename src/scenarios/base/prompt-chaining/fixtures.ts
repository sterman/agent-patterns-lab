// 本页专属 fixture：ok / fail 两态都由本页触发，不靠全局关键词兜底。
// fail 的输入与任务都合法 —— 失败来自「模式不适配」，不是「输入坏了」（catalog §8）。
import type { Fixture } from '../../../runtime/mock'
import type { TerminatedBy } from '../../../runtime/schema'

export const ok: Fixture = {
  simulatedLatencyMs: 120,
  llm: (prompt) => {
    const m = prompt.match(/^扩写：(.+)$/)
    return m ? `${m[1]}——要点说明` : '导入\n方法\n结论'
  },
}

export const fail: Fixture & { expect: { terminatedBy: TerminatedBy; marker: string } } = {
  // 第二步没读懂第一步的输出：格式完全合法、内容跑偏。
  // 链式调用的真实失效是「步间没有校验点，错误被放大」，不是「模型返回空字符串」。
  llm: (prompt) => {
    if (prompt.startsWith('扩写：')) return '这段内容与上一个要点无关，但格式完全正确。'
    return '导入\n方法\n结论'
  },
  expect: { terminatedBy: 'error', marker: 'checkpoint-failed' },
}

export const expectOk = { terminatedBy: 'completed' as const, marker: '大纲：3 条' }
