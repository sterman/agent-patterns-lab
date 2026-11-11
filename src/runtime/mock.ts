// 默认 provider：确定性、零成本、离线。
// 关键词分支只是兜底——每页必须自带 fixture 表（见 scenarios/*/fixtures.ts），
// 否则 20 页的绿会全来自同一个 fallback，跟页面代码无关。
import type { Ev } from './schema'
import { promptHash } from './hash'

export interface Fixture {
  // 该页专属的模型桩：prompt → 输出。缺省才落到全局兜底。
  llm?: (prompt: string) => string
  // HITL 页的「人工通道」桩：mock 档没有真人，审批决定由 fixture 给出。
  // 它不走 llm.call —— 审批花的是人时，不是模型调用（成本口径不能混装）。
  human?: (question: string) => boolean
  // 教学用的「模拟延迟」标注（ms）：只进事件流，不真的 sleep —— 保持确定性。
  // 字段名就叫 simulated，别让页面把它读成实测值。
  simulatedLatencyMs?: number
  // 同任务单次直调的字符基线（catalog §7.6）：有它才有 premiumRatio（该不该用这个模式）。
  // 由 fixture 声明、确定性可快照，不来自实时测量 —— 没有这一项时页面只能显示 stepRatio。
  oneshot?: { promptChars: number; outputChars: number }
}

// 兜底被用到 = 该页 fixture 没命中。以事件形式暴露，测试断言事件而不是猜文案。
export const FALLBACK_MARKER = 'fallback:used'

export function mockLlm(prompt: string): string {
  if (prompt.includes('列出')) return '导入\n方法\n结论'
  const m = prompt.match(/^扩写：(.+)$/)
  if (m) return `${m[1]}——要点说明`
  return `回应：${prompt.slice(0, 20)}`
}

export function mockTool(name: string, args: Record<string, unknown>): string {
  return `[${name}] ${JSON.stringify(args)}`
}

/**
 * mock 档的「答案」：fixture 命中就用它，没命中才落兜底，并留下 FALLBACK_MARKER。
 * 单独导出是因为 live 档回落时要用**同一份**兜底口径（fixture 优先、缺档才落关键词桩）：
 * 回落的答案与 mock 档不一致，页面就会在 live/mock 之间给出两份语义不同的输出。
 */
export function mockAnswer(emit: (e: Ev) => void, fixture: Fixture, prompt: string): string {
  const call = fixture.llm
  if (call) return call(prompt)
  emit({ type: 'note', text: FALLBACK_MARKER })
  return mockLlm(prompt)
}

/**
 * mock 档的 llm 实现。provider 的 mock 分支与 live 回落都复用它 ——
 * 三处各写一份事件流就会漂移（快照门只钉得住其中一条）。
 */
export function createMockLlm(emit: (e: Ev) => void, fixture: Fixture = {}) {
  return async (prompt: string) => {
    // U11：promptChars 只到「等长」，等长异文/同长重排都会被当成同一次调用；
    // promptHash 是输入内容的标识，proxy 复放时按它对齐（形态见 src/runtime/hash.ts）。
    emit({ type: 'llm.call', model: 'mock', promptChars: prompt.length, promptHash: promptHash(prompt) })
    const out = mockAnswer(emit, fixture, prompt)
    // cost_measured: mock 阶段一律 false —— 页面不许出现具体倍数（PM 的条件）
    emit({ type: 'llm.result', model: 'mock', outputChars: out.length, cost_measured: false })
    if (fixture.simulatedLatencyMs) emit({ type: 'note', text: `simulated-latency=${fixture.simulatedLatencyMs}ms` })
    return out
  }
}

export function createMockContext(
  emit: (e: Ev) => void,
  fixture: Fixture = {},
): Record<string, unknown> {
  return {
    emit,
    llm: createMockLlm(emit, fixture),
    tool: async (name: string, args: Record<string, unknown>) => {
      emit({ type: 'tool.call', tool: name, argsShape: Object.keys(args).sort().join(',') })
      emit({ type: 'tool.result', tool: name, ok: true })
      return mockTool(name, args)
    },
    // 人工通道：ask/answer 成对发出；决定来自 fixture.human（没有档就落兜底并留 fallback 标记）。
    human: async (question: string) => {
      emit({ type: 'hitl.ask', question })
      const decide = fixture.human
      if (!decide) emit({ type: 'note', text: FALLBACK_MARKER })
      const approved = decide ? Boolean(decide(question)) : true
      emit({ type: 'hitl.answer', approved })
      return approved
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
