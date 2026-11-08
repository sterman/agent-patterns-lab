// 本页专属 fixture：ok / fail 两态都必须由本页触发，不靠全局关键词兜底。
import type { Fixture } from '../../../runtime/mock'
import type { TerminatedBy } from '../../../runtime/schema'

export const ok: Fixture = {
  latencyMs: 120,
  llm: (prompt) => {
    const m = prompt.match(/^扩写：(.+)$/)
    if (m) return `${m[1]}——要点说明`
    return '导入\n方法\n结论'
  },
}

export const expectOk = { terminatedBy: 'completed' as const, marker: '大纲：3 条' }

export const fail: Fixture & { expect: { terminatedBy: TerminatedBy; marker: string } } = {
  // 第一步就返回空大纲：链断在第一个链接上，这是这个模式最真实的失效方式
  llm: () => '',
  expect: { terminatedBy: 'error', marker: 'empty-outline' },
}
