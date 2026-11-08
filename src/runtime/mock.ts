// 默认 provider：确定性、零成本、离线。
// 关键词分支只是兜底——每页必须自带 fixture 表（见 scenarios/*/fixtures.ts），
// 否则 20 页的绿会全来自同一个 fallback，跟页面代码无关。
import type { Ev } from './schema'

export interface Fixture {
  // 该页专属的模型桩：prompt → 输出。缺省才落到全局兜底。
  llm?: (prompt: string) => string
  // 教学用的显式延迟标注（ms），只进事件流，不真的 sleep —— 保证确定性。
  latencyMs?: number
}

export function mockLlm(prompt: string): string {
  if (prompt.includes('列出')) return '导入\n方法\n结论'
  const m = prompt.match(/^扩写：(.+)$/)
  if (m) return `${m[1]}——要点说明`
  return `回应：${prompt.slice(0, 20)}`
}

export function mockTool(name: string, args: Record<string, unknown>): string {
  return `[${name}] ${JSON.stringify(args)}`
}

export function createMockContext(
  emit: (e: Ev) => void,
  fixture: Fixture = {},
): Record<string, unknown> {
  const call = fixture.llm ?? mockLlm
  return {
    emit,
    llm: async (prompt: string) => {
      emit({ type: 'llm.call', model: 'mock', promptChars: prompt.length })
      const out = call(prompt)
      // cost_measured: mock 阶段一律 false —— 页面不许出现具体倍数（PM 的条件）
      emit({ type: 'llm.result', model: 'mock', outputChars: out.length, cost_measured: false })
      if (fixture.latencyMs) emit({ type: 'note', text: `latency=${fixture.latencyMs}ms` })
      return out
    },
    tool: async (name: string, args: Record<string, unknown>) => {
      emit({ type: 'tool.call', tool: name, argsShape: Object.keys(args).sort().join(',') })
      emit({ type: 'tool.result', tool: name, ok: true })
      return mockTool(name, args)
    },
    memory: {
      write: async (key: string) => {
        emit({ type: 'memory.write', key })
        return true
      },
      read: async (key: string) => {
        emit({ type: 'memory.read', key, hit: false })
        return null
      },
    },
  }
}
