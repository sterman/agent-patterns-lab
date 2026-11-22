// live 档烟测（K9b）：一页一栈，真模型、真 HTTP。
//
// 分工：mock 档（tests/mock-no-egress.test.ts）证明「不出门」，这一档证明「出了门真能把一页跑完」。
// 所以断言只用**结构不变量**（terminatedBy / 事件非空 / 消息正文非空 / validate 无违规）——
// 换模型、换措辞都不许红；在这里钉正文等于再造一套快照门，而这一档跑的是不可复现的上游。
//
// 为什么测试要自己起后端：live 档的通道是**站点相对路径**（`src/llm/provider.ts` 的 llmRoute()，
// C4 硬约束：上游地址与凭据都不许进产物，只有 `server/env.mjs` 一处读 key）。
// 浏览器由 URL 规范自动补 origin，Node 里没有 origin，于是：
//   1. 起一份真的 `server/index.mjs`（临时端口；凭据由子进程自己从环境/.env 继承，测试不经手、不落日志）；
//   2. 走 provider 已有的注入点 `fetchImpl`，把相对路径按这个 origin 解析。
// 除「解析相对 URL」这一小步之外，调用链全是生产实现（createProvider / createDataPlane / execute）。
//
// 计数口径：`vi.spyOn(globalThis, 'fetch')` 只装 spy、不换实现，所以 fetch_calls 数的是
// **页面这一侧真实发出的请求数**；后端进程里对上游的那一跳在另一个进程，不混进这个数。
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import * as lg from '@langchain/langgraph'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG, type DemoConfig } from '../../src/config'
import { createDataPlane, createProvider, type FetchLike } from '../../src/llm/provider'
import { execute } from '../../src/runtime/core'
import { createFrameworkContext } from '../../src/runtime/framework'
import { validate, type Emit } from '../../src/runtime/schema'
import { scenarios, usesFrameworkCtx, type StackId } from '../../src/registry'

const REPO = resolve(import.meta.dirname, '../..')
const PAGE_ID = 'react' // 页目录 src/scenarios/base/react
const STACK: StackId = 'langgraph' // 节点少、路径短：烟测要的是「通道通」，不是覆盖率

/** 档位开关的唯一真源是 `src/config.ts` 的 ProviderKind：这里显式构造 live 配置，不读环境变量。 */
const LIVE_CONFIG: DemoConfig = { ...DEFAULT_CONFIG, provider: 'live' }

const page = scenarios.find((s) => s.id === PAGE_ID)
if (!page) throw new Error(`registry 里没有页 ${PAGE_ID}`)
const stack = page.stacks[STACK]
// langgraph 栈的入口是图定义，要框架 ctx（node()）—— 与 tests/helpers.ts / src/App.vue 同一条判据。
// 判据不成立时这一档的 ctx 工厂就得跟着改，所以宁可在这里说清楚，别默默跑出错位的形状。
if (!usesFrameworkCtx(STACK, stack.entry, page.runtime)) {
  throw new Error(`${PAGE_ID} 的 ${STACK} 栈不再需要框架 ctx：本烟测的 ctx 工厂要改`)
}

let origin = ''
let child: ChildProcess | null = null

/** 临时端口：绑 0 让内核分配。`.env` 里的 8787 是人用的固定端口，测试不许跟它抢。 */
function freePort(): Promise<number> {
  return new Promise((portOk, portFail) => {
    const probe = createServer()
    probe.once('error', portFail)
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address() as AddressInfo
      probe.close(() => portOk(addr.port))
    })
  })
}

/**
 * 等端口能连：`GET /api/healthz` 永远 200（依赖全挂也只是字段 down），
 * 所以它是「后端进程已经 listen」的最小信号，不依赖任何日志文本。
 */
async function waitReady(port: number, log: string[]): Promise<void> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/healthz`, { signal: AbortSignal.timeout(1_000) })
      if (res.ok) return
    } catch {
      // 还没起来 / 连接被拒：继续等
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  // 后端日志只有方法/路径/状态码与一行启动信息（server/README 的日志纪律），不含凭据
  throw new Error(`后端没在 30s 内起来（临时端口 ${port}）：\n${log.join('')}`)
}

beforeAll(async () => {
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  const log: string[] = []
  child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: REPO,
    // 只覆盖端口：其余环境原样继承，key 由子进程自己在 server/env.mjs 读
    env: { ...process.env, AP_LAB_SERVER_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => log.push(chunk))
  child.stderr?.on('data', (chunk: string) => log.push(chunk))
  await waitReady(port, log)
}, 60_000)

afterAll(async () => {
  const c = child
  child = null
  if (!c || c.exitCode !== null || c.signalCode !== null) return
  c.kill('SIGTERM') // index.mjs 收到 SIGTERM 会 close server + app.close()
  await Promise.race([once(c, 'exit'), new Promise((r) => setTimeout(r, 5_000))])
})

/** 相对路径按本地后端 origin 解析；其余交给全局 fetch（装了 spy 也照样经过它计数）。 */
const fetchImpl: FetchLike = (input, init) => fetch(`${origin}${input}`, init)

/**
 * live 档的 ctx：与浏览器同一处入口 `createFrameworkContext(emit, fixture, config)`
 * （live 配置 ⇒ expect 非 strict：真模型选了 calculator 不是故障，见 v6 C4-fix），
 * 只把出门的那几条通道换成注入了 fetchImpl 的实现 —— 键集与 createScenarioContext 的 live 分支一致。
 */
function createLiveContext(emit: Emit): Record<string, unknown> {
  const fixture = page.fixtures.ok
  const base = createFrameworkContext(emit, fixture, LIVE_CONFIG) as Record<string, unknown>
  const provider = createProvider(LIVE_CONFIG, { emit, fixture, fetchImpl })
  return {
    ...base,
    llm: (prompt: string) => provider.llm(prompt),
    ...createDataPlane(LIVE_CONFIG, { emit, fetchImpl }),
  }
}

it('base/react × langgraph：真模型跑完一页，结构不变量全绿', async () => {
  const spy = vi.spyOn(globalThis, 'fetch')
  const started = Date.now()
  const trace = await execute({
    files: stack.files,
    entry: stack.entry,
    createContext: createLiveContext,
    modules: { '@langchain/langgraph': lg as unknown as Record<string, unknown> },
  })
  const ms = Date.now() - started
  const calls = spy.mock.calls.length
  // 卡面 Acceptance 2 要读的就是这一行
  console.log(`live: page=base/react stack=langgraph fetch_calls=${calls} ms=${ms} terminatedBy=${trace.terminatedBy}`)
  try {
    expect(calls, 'fetch_calls = 0：一次都没真打模型，这一档就没有意义').toBeGreaterThanOrEqual(1)
    expect(trace.terminatedBy).toBe('completed')
    expect(trace.events.length).toBeGreaterThan(0)

    // 「有外呼」还不够，得是**成功**的外呼：回落留痕意味着那一包没换回内容
    const fallbacks = trace.events.filter((e) => e.type === 'note' && String(e.text ?? '').startsWith('llm-fallback'))
    expect(fallbacks, `有回落留痕就不是真模型：${fallbacks.map((e) => String(e.text)).join('、')}`).toEqual([])
    const results = trace.events.filter((e) => e.type === 'llm.result')
    expect(results.length).toBeGreaterThan(0)
    expect(results.map((e) => e.model), 'llm.result 记的是 mock：产出其实来自桩').not.toContain('mock')

    const messages = trace.messages ?? []
    expect(messages.length, 'live 档消息域为空：聊天记录在真实模型下成了摆设').toBeGreaterThan(0)
    for (const m of messages) expect(m.content.trim(), `消息正文为空（seq=${m.seq} role=${m.role}）`).not.toBe('')

    expect(validate(trace, trace.declared ?? {})).toEqual([])
  } finally {
    spy.mockRestore()
  }
})
