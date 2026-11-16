// v6 C4-fix 的判据（PM 2026-11-12 真实 qwen3.8-flash 实跑发现的两条缺陷）：
//   ① 整页超时值必须按 provider 派生：mock 5s（老行为）、live = demo.config.json 的
//      `timeoutMs` × LIVE_PAGE_TIMEOUT_FACTOR（单步上限 × 页内串行步数）。旧实现把 5000 写死，
//      live 每步 2.8–4.3s 串行多次 → 必然 terminated:timeout；文案又固定写「（5s）」，
//      与真正生效的值无关。K2 把因子从 4 提到 8（最长页 6 次串行 × 30s = 180s > 120s），
//      所以本文件里 live 档的期望值随之变成 240s。
//   ② live 档里「模型输出与 fixture 固定输出不同」不得判成 error：
//      页面里的教学断言走 `ctx.expect()`，mock 档照旧抛错、live 档降级成 `note{live-drift: …}`。
//      但**真异常**（语法错误 / TypeError）不经过 ctx.expect，两档都必须是 error —— 降级不是吞错。
//
// 计时器一律用 fake timer + 假 Worker 验（不真等 120s，也不起浏览器 Web Worker）。
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG, parseConfig, type DemoConfig } from '../src/config'
import { createScenarioContext, type FetchLike } from '../src/llm/provider'
import { execute } from '../src/runtime/core'
import { LIVE_DRIFT_PREFIX } from '../src/runtime/mock'
import {
  LIVE_PAGE_TIMEOUT_FACTOR,
  MOCK_TIMEOUT_MS,
  createRunner,
  runnerTimeoutMs,
  timeoutMessage,
  type RunnerWorker,
} from '../src/runtime/runner'
import { validate } from '../src/runtime/schema'
import { scenarios } from '../src/registry'
import { coreSource, runScenario } from './helpers'

const REPO = resolve(import.meta.dirname, '..')

const page = (id: string) => {
  const found = scenarios.find((s) => s.id === id)
  if (!found) throw new Error(`registry 里没有页 ${id}`)
  return found
}

const LIVE_CONFIG: DemoConfig = { ...DEFAULT_CONFIG, provider: 'live', timeoutMs: 30_000 }

/** 假 Worker：只记投递与终止，不执行任何代码 —— 计时器判据不需要真线程。 */
function fakeWorker() {
  return {
    posted: [] as unknown[],
    terminated: 0,
    postMessage(message: unknown) {
      this.posted.push(message)
    },
    terminate() {
      this.terminated += 1
    },
    onmessage: null,
    onerror: null,
  } satisfies RunnerWorker & { posted: unknown[]; terminated: number }
}

/**
 * 用「假上游」跑一页的 live 档：`reply(prompt)` 决定模型返回什么。
 * 走的是真 provider 代码（fetchImpl 注入点），所以 llm.call / llm.result / 消息域全都是真的。
 */
function runWithLiveProvider(code: string, reply: (prompt: string) => string, config: DemoConfig = LIVE_CONFIG) {
  const fetchImpl: FetchLike = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }
    const prompt = body.messages.at(-1)?.content ?? ''
    const content = reply(prompt)
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return execute({
    code,
    createContext: (emit) => createScenarioContext(emit, undefined, config, { fetchImpl }),
  })
}

const driftNotes = (events: Array<{ type: string; [k: string]: unknown }>) =>
  events
    .filter((e) => e.type === 'note' && String(e.text).startsWith(LIVE_DRIFT_PREFIX))
    .map((e) => String(e.text))

describe('超时派生：mock 恒 5s / live = timeoutMs × 8', () => {
  it('mock 档恒 5s，与 timeoutMs 无关（老行为不变）', () => {
    expect(runnerTimeoutMs({ provider: 'mock', timeoutMs: 30_000 })).toBe(MOCK_TIMEOUT_MS)
    expect(runnerTimeoutMs({ provider: 'mock', timeoutMs: 120_000 })).toBe(5_000)
  })

  it('live 档按配置放大：timeoutMs × LIVE_PAGE_TIMEOUT_FACTOR', () => {
    expect(runnerTimeoutMs({ provider: 'live', timeoutMs: 30_000 })).toBe(240_000)
    expect(runnerTimeoutMs({ provider: 'live', timeoutMs: 1_000 })).toBe(1_000 * LIVE_PAGE_TIMEOUT_FACTOR)
  })

  it('仓库现值：demo.config.json 仍是 mock（5s），同一份配置切成 live 后是 240s', () => {
    // 卡面边界：demo.config.json 的默认值不许被本卡改掉 —— 这里顺手把它钉在测试里。
    const config = parseConfig(JSON.parse(readFileSync(join(REPO, 'demo.config.json'), 'utf8')))
    expect(config.provider).toBe('mock')
    expect(runnerTimeoutMs(config)).toBe(5_000)
    expect(runnerTimeoutMs({ ...config, provider: 'live' })).toBe(240_000)
  })

  it('计时器按 derivied 值开火：mock 4999ms 不动 / 5000ms 终止（假 Worker + fake timer）', async () => {
    vi.useFakeTimers()
    try {
      const w = fakeWorker()
      const runner = createRunner(() => runnerTimeoutMs({ provider: 'mock', timeoutMs: 30_000 }), { boot: () => w })
      let settled = false
      const p = runner.run('export default async () => {}').then((t) => {
        settled = true
        return t
      })
      await vi.advanceTimersByTimeAsync(MOCK_TIMEOUT_MS - 1)
      expect(settled, '4999ms 就开火了：mock 档的超时不再是从前的 5s').toBe(false)
      expect(w.terminated).toBe(0)
      await vi.advanceTimersByTimeAsync(1)
      const trace = await p
      expect(w.terminated, '超时必须 terminate 掉 worker（页面不许被挂死的代码卡住）').toBe(1)
      expect(trace.terminatedBy).toBe('timeout')
      // 桩里带着真正生效的上限：页面显示秒数只读它
      expect(trace.timeoutMs).toBe(MOCK_TIMEOUT_MS)
      expect(w.posted).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('live 档：5s（老上限）到点**不**开火，240s 才终止', async () => {
    vi.useFakeTimers()
    try {
      const w = fakeWorker()
      const runner = createRunner(() => runnerTimeoutMs({ provider: 'live', timeoutMs: 30_000 }), { boot: () => w })
      let settled = false
      const p = runner.run('export default async () => {}').then((t) => {
        settled = true
        return t
      })
      await vi.advanceTimersByTimeAsync(MOCK_TIMEOUT_MS)
      expect(settled, 'live 档仍在 5s 上限下：缺陷照旧（真实每步 2.8–4.3s，整页必然超时）').toBe(false)
      await vi.advanceTimersByTimeAsync(240_000 - MOCK_TIMEOUT_MS)
      const trace = await p
      expect(trace.terminatedBy).toBe('timeout')
      expect(trace.timeoutMs).toBe(240_000)
      expect(w.terminated).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('上限在每次 run 求值（配置异步到达后立刻改用 live 值）', async () => {
    vi.useFakeTimers()
    try {
      const w = fakeWorker()
      let config: Pick<DemoConfig, 'provider' | 'timeoutMs'> = { provider: 'mock', timeoutMs: 30_000 }
      const runner = createRunner(() => runnerTimeoutMs(config), { boot: () => w })
      const first = runner.run('export default async () => {}')
      await vi.advanceTimersByTimeAsync(MOCK_TIMEOUT_MS)
      expect((await first).timeoutMs, '第一次 run 仍按 setup 时的默认档（mock 5s）').toBe(5_000)

      config = { provider: 'live', timeoutMs: 30_000 }
      let secondSettled = false
      const second = runner.run('export default async () => {}').then((t) => {
        secondSettled = true
        return t
      })
      await vi.advanceTimersByTimeAsync(MOCK_TIMEOUT_MS)
      expect(secondSettled, '配置到达后仍按 5s 计时：resolver 没有在 run 时求值').toBe(false)
      await vi.advanceTimersByTimeAsync(240_000 - MOCK_TIMEOUT_MS)
      expect((await second).timeoutMs).toBe(240_000)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('超时文案带实际值', () => {
  it('整秒值不带小数点、非整秒保留一位', () => {
    expect(timeoutMessage(5_000)).toBe('执行超时（5s），worker 已终止并重建')
    expect(timeoutMessage(120_000)).toBe('执行超时（120s），worker 已终止并重建')
    expect(timeoutMessage(2_500)).toBe('执行超时（2.5s），worker 已终止并重建')
  })

  it('App.vue 读 trace.timeoutMs 而不是写死 5s（产物字节级接线断言）', () => {
    const src = readFileSync(join(REPO, 'src/App.vue'), 'utf8')
    expect(src).toContain('timeoutMessage(trace.timeoutMs')
    expect(src).toContain('runnerTimeoutMs(runtimeConfig.value)')
    // 两条回归：写死文案 / PM 的临时 60s 常量都不许回来
    expect(src).not.toContain('执行超时（5s）')
    expect(src).not.toContain('createRunner(60_000)')
  })
})

describe('live 档教学断言降级（ok 档不得被判 error）', () => {
  // 大纲两行、审阅意见完全不引用条款 → prompt-chaining 的结构契约必破（这正是 PM 现场看到的那条：
  // live 跑通 3 次真实调用、消息域完整，却以 error: checkpoint-failed 收场）。
  // ⚠ C5b1 把提示词改成合同审阅场景（盘点 → 逐条意见）后，这里的桩必须跟着认新前缀：
  //   盘点那一步以「你是采购部合同审阅助理」开头，审阅那一步以「条款：」开头。
  const driftingReply = (prompt: string) =>
    prompt.startsWith('条款：')
      ? '这份合同整体风险可控，但有几处表述需要注意。'
      : '价格调价机制｜3.1\n交期与违约金｜5.4'

  it('live 档：契约破 → completed + live-drift note（证据、消息域、契约校验都还在）', async () => {
    const trace = await runWithLiveProvider(coreSource(page('prompt-chaining')), driftingReply)

    expect(trace.terminatedBy, 'live 档把正常运行判成 error 就是本卡要修的缺陷').toBe('completed')
    expect(driftNotes(trace.events)).toEqual(['live-drift: checkpoint-failed: 2/2 段跑偏'])
    // 偏差不只降级了，还要看得见：原来那条类型化证据一条不少
    expect(trace.events.some((e) => e.type === 'guard.block' && e.rule === 'checkpoint-failed')).toBe(true)
    // 真走了 live provider（不是回落 mock），消息域照旧落库
    const models = trace.events.filter((e) => e.type === 'llm.call').map((e) => e.model)
    expect(models).toEqual(['qwen3.8-flash', 'qwen3.8-flash', 'qwen3.8-flash'])
    expect(trace.events.some((e) => String(e.text ?? '').startsWith('llm-fallback'))).toBe(false)
    expect(trace.messages).toHaveLength(6)
    expect(validate(trace, trace.declared)).toEqual([])
  })

  it('正控制：同一份代码在 mock 档（strict）仍是 error —— 降级条件不是「一刀切」', async () => {
    // fail 档 fixture：大纲 3 行、扩写全跑偏 → 与上面那条 live 用例同一条断言路径，只是档位不同。
    const trace = await runScenario(page('prompt-chaining'), 'fail')
    expect(trace.terminatedBy, 'mock 档的教学断言必须是致命错误（门 2b 的 mechanism 金值依赖它）').toBe('error')
    expect(trace.events.some((e) => e.type === 'note' && e.text === 'error: checkpoint-failed: 3/3 段跑偏')).toBe(true)
    expect(driftNotes(trace.events), 'mock 档不该出现 live-drift（那是 live 的降级通道）').toEqual([])
    expect(trace.events.some((e) => e.type === 'guard.block' && e.rule === 'checkpoint-failed')).toBe(true)
  })

  it('降级通道是通用的：护栏页的订单号格式漂移也是 completed + live-drift', async () => {
    // 真实模型抽出的「订单号」不会正好是 fixture 里的 ORD-1024；过期规则必然判它非法。
    const trace = await runWithLiveProvider(coreSource(page('guardrails')), () => 'A-2024-0917')
    expect(trace.terminatedBy).toBe('completed')
    expect(driftNotes(trace.events)).toEqual([
      'live-drift: stale-rule:order-id-format: 订单号 A-2024-0917 被过期规则拦下（现行格式已是 A-<年份>）',
    ])
    expect(trace.events.some((e) => e.type === 'guard.block' && e.rule === 'stale-rule:order-id-format')).toBe(true)
  })

  it('断言通过时既不抛错也不留 note（降级通道不污染正常路径）', async () => {
    const code = `export default async function run(ctx) {
  ctx.expect(true, 'never-fails')
  ctx.emit({ type: 'note', text: 'done' })
}`
    const trace = await runWithLiveProvider(code, () => 'x')
    expect(trace.terminatedBy).toBe('completed')
    expect(trace.events.filter((e) => e.type === 'note').map((e) => String(e.text))).toEqual(['done'])
  })
})

describe('真异常不被降级吞掉（live 档同样 error）', () => {
  it('未捕获 TypeError → error', async () => {
    const code = `export default async function run(ctx) {
  await ctx.llm('随便问一句')
  throw new TypeError('boom')
}`
    const trace = await runWithLiveProvider(code, () => '回答')
    expect(trace.terminatedBy, 'live 档的降级只覆盖 ctx.expect，不许把真异常也当漂移').toBe('error')
    expect(trace.events.some((e) => e.type === 'note' && e.text === 'error: boom')).toBe(true)
    expect(driftNotes(trace.events)).toEqual([])
  })

  it('语法错误 → error（转译期就炸，与档位无关）', async () => {
    const trace = await runWithLiveProvider('export default async function run( {', () => 'x')
    expect(trace.terminatedBy).toBe('error')
    expect(trace.events.some((e) => e.type === 'note' && String(e.text).startsWith('error:'))).toBe(true)
  })

  it('structured-output 页的 json-parse-failed 仍是 error（语法错不是教学断言）', async () => {
    // 本页故意没有校验/重试：模型返回的不是 JSON 就在 JSON.parse 处崩。
    const trace = await runWithLiveProvider(coreSource(page('structured-output')), () => '这不是 JSON')
    expect(trace.terminatedBy).toBe('error')
    expect(trace.events.some((e) => e.type === 'note' && String(e.text).startsWith('error: json-parse-failed: '))).toBe(
      true,
    )
    expect(driftNotes(trace.events)).toEqual([])
  })
})