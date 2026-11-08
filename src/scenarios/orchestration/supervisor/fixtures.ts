import type { Fixture } from '../../../runtime/mock'
import type { TerminatedBy } from '../../../runtime/schema'

export const ok: Fixture = {
  // 第一轮就表明「信息够了」→ 交棒 writer → 收尾
  llm: (p) => (p.startsWith('扩写：') ? '成稿' : '导入\n方法\n结论 · 足够'),
}

export const fail: Fixture & { expect: { terminatedBy: TerminatedBy; marker: string } } = {
  // 任务不适配 supervisor：投喂的模型永远不说「足够」→ 无限分派。
  // 这是机制失效（没有终止条件），不是模型抽风。
  llm: () => '导入\n方法\n结论',
  expect: { terminatedBy: 'error', marker: 'steps-over-max:40' },
}

export const expectOk = { terminatedBy: 'completed' as const, marker: 'marker:终稿 turns=2' }
