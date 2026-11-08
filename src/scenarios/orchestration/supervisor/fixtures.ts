import type { Fixture } from '../../../runtime/mock'

export const ok: Fixture = {
  // 第一轮就表明「信息够了」→ 交棒 writer → 收尾
  llm: (p) => (p.startsWith('扩写：') ? '成稿' : '导入\n方法\n结论 · 足够'),
}

export const fail: Fixture = {
  // 任务不适配 supervisor：投喂的模型永远不说「足够」→ 无限分派。
  // 这是机制失效（没有终止条件），不是模型抽风。
  // 证据只认跑出来的事件流：这里不写 expect 字段（那是死规格源，门 6 不采信）。
  llm: () => '导入\n方法\n结论',
}