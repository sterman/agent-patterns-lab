// 默认 provider：确定性、零成本、离线。
// 关键词分支只是兜底——每页必须自带 fixture 表（见 scenarios/*/fixtures.ts），
// 否则 20 页的绿会全来自同一个 fallback，跟页面代码无关。
import type { Emit } from './schema'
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

/**
 * 教学断言（`ctx.expect`）失败时的处理方式（v6 C4-fix）。
 *
 *   strict: true（mock 档，默认）= 断言失败即抛错终止整页。
 *     这是改动前的行为，必须逐字节保留：快照、门 2b（ok/fail 精确金值）、
 *     fail-fixtures 的 mechanism 证据全都建立在「坏档真的 error」上。
 *   strict: false（live 档）= 断言失败降级成 `note{text:'live-drift: …'}`，流程继续收尾。
 *     真实模型的输出本来就不会与 fixture 的固定输出逐字相同（实测扩写 324 字符，
 *     固定 fixture 是 8 字符），拿固定输出当判据就会把**正常的 live 运行**判成 error。
 */
export interface ContextOptions {
  strict?: boolean
}

/** live 档降级事件的文本前缀：页面按它一眼认出「哪里与 fixture 的预期不同」。 */
export const LIVE_DRIFT_PREFIX = 'live-drift: '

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
export function mockAnswer(emit: Emit, fixture: Fixture, prompt: string): string {
  const call = fixture.llm
  if (call) return call(prompt)
  emit({ type: 'note', text: FALLBACK_MARKER })
  return mockLlm(prompt)
}

/**
 * mock 档的 llm 实现。provider 的 mock 分支与 live 回落都复用它 ——
 * 三处各写一份事件流就会漂移（快照门只钉得住其中一条）。
 *
 * 消息域（v6 C2a）：provider 是唯一知道「请求文本 / 回复文本」的一方，所以由它把消息
 * 交给 runtime 的 record 通道（`emit.record`）落库。这条通道不占用户步数；
 * 直接拿裸 emit 调本函数的测试（例如只验注入物的探针页）没有 record，消息就不落库 ——
 * 这是有意的：消息域只属于真跑过的 provider 路径，不靠页面自述。
 *
 * 单次 llm 调用 = 一次单轮请求：先落 user（请求文本），再落 assistant（回复文本），
 * 这样「assistant 消息 ⇔ llm.call」双向都是一对一（抛异常的调用没有回复，也就没有 assistant 消息）。
 */
export function createMockLlm(emit: Emit, fixture: Fixture = {}) {
  const record = emit.record ?? (() => {})
  return async (prompt: string) => {
    // U11：promptChars 只到「等长」，等长异文/同长重排都会被当成同一次调用；
    // promptHash 是输入内容的标识，proxy 复放时按它对齐（形态见 src/runtime/hash.ts）。
    emit({ type: 'llm.call', model: 'mock', promptChars: prompt.length, promptHash: promptHash(prompt) })
    record({ role: 'user', content: prompt })
    const out = mockAnswer(emit, fixture, prompt)
    record({ role: 'assistant', content: out })
    // cost_measured: mock 阶段一律 false —— 页面不许出现具体倍数（PM 的条件）
    emit({ type: 'llm.result', model: 'mock', outputChars: out.length, cost_measured: false })
    if (fixture.simulatedLatencyMs) emit({ type: 'note', text: `simulated-latency=${fixture.simulatedLatencyMs}ms` })
    return out
  }
}

/**
 * mock provider 的 ctx。`emit` 上可能挂着 runtime 的 record 通道（见我上面那段）；
 * 露给页面的 emit 必须是**不带 record** 的薄包装 —— record 走的是「不占步数」的通道，
 * 露给页面就等于给了一条绕开 maxSteps 的后门（ctx.emit.record 无限落消息）。
 *
 * 第二个参数之后是 provider 派生的行为开关（`strict`）：mock 档缺省就够用，
 * live 档由 provider.ts 传 `{ strict: false }`（见 ContextOptions 的注释）。
 */
export function createMockContext(
  emit: Emit,
  fixture: Fixture = {},
  opts: ContextOptions = {},
): Record<string, unknown> {
  const strict = opts.strict ?? true
  const record = emit.record ?? (() => {})
  const pageEmit = (e: Parameters<Emit>[0]) => emit(e)
  // 记忆是 provider 侧的真实存储：写进去的读得回来（旧实现永远 hit:false，与页 8 的事件语义打架）。
  const store = new Map<string, unknown>()
  let toolCalls = 0
  return {
    emit: pageEmit,
    llm: createMockLlm(emit, fixture),
    /**
     * 教学断言的唯一入口：`cond` 不成立时
     *   strict（mock）→ 抛 `Error('<code>: <detail>')`，与旧代码里手写的 throw 逐字节同形；
     *   live        → 发 `note{text:'live-drift: <code>: <detail>'}` 并返回 false，让页面自己决定怎么收尾。
     * 返回布尔值是为了让调用点能写成 `if (!ctx.expect(...)) return`（不谎称「检查通过」）。
     *
     * 只有**页面自己声明的教学断言**能走这里。语法错误 / 网络错误 / 未捕获的 TypeError
     * 根本不经过 ctx.expect，所以 live 档也照样是 error —— 降级不是「吞异常」。
     */
    expect(cond: boolean, code: string, detail?: string): boolean {
      if (cond) return true
      const message = detail ? `${code}: ${detail}` : code
      if (strict) throw new Error(message)
      emit({ type: 'note', text: `${LIVE_DRIFT_PREFIX}${message}` })
      return false
    },
    tool: async (name: string, args: Record<string, unknown>) => {
      emit({ type: 'tool.call', tool: name, argsShape: Object.keys(args).sort().join(',') })
      const out = mockTool(name, args)
      // tool 消息靠 tool_call_id 指回调用；mock 里没有模型侧 tool_calls，id 只需在本次 run 内唯一。
      toolCalls += 1
      record({ role: 'tool', name, tool_call_id: `tool-${toolCalls}`, content: out })
      emit({ type: 'tool.result', tool: name, ok: true })
      return out
    },
    // 人工通道：ask/answer 成对发出；决定来自 fixture.human（没有档就落兜底并留 fallback 标记）。
    // 消息域用 system 记「问到人的那句话」（它不是模型输出，assistant 角色留给 llm），user 记人的决定。
    human: async (question: string) => {
      emit({ type: 'hitl.ask', question })
      record({ role: 'system', name: 'human-gate', content: question })
      const decide = fixture.human
      if (!decide) emit({ type: 'note', text: FALLBACK_MARKER })
      const approved = decide ? Boolean(decide(question)) : true
      record({ role: 'user', name: 'human', content: approved ? '批准' : '拒绝' })
      emit({ type: 'hitl.answer', approved })
      return approved
    },
    memory: {
      write: async (key: string, value: unknown = true) => {
        store.set(key, value)
        emit({ type: 'memory.write', key })
        return true
      },
      read: async (key: string) => {
        const hit = store.has(key)
        emit({ type: 'memory.read', key, hit })
        return hit ? store.get(key) : null
      },
    },
  }
}