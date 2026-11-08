// 默认 provider：确定性、零成本、离线。注入 clock/seed 的机制留在这里，
// 但本文件不允许出现 Date.now / Math.random / setTimeout（见 determinism 门）。
import type { Ev } from './schema'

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
): Record<string, unknown> {
  return {
    emit,
    llm: async (prompt: string) => {
      emit({ type: 'llm.call', model: 'mock', promptChars: prompt.length })
      return mockLlm(prompt)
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
