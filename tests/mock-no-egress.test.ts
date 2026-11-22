// fast 档「零外呼」的证据（K9b）：mock 档把一整页跑完，`fetch` 一次都没被调用。
//
// 为什么单独立一条用例：其余门都在验「跑出来的事件对不对」，没有一条验「跑的时候有没有出门」。
// 「verify:fast 不打模型」如果只是口头承诺，哪天有人在 mock 分支里塞一句真实 HTTP（加个用量上报、
// 加个远端配置）照样全绿 —— 这一档的秒级与可离线复跑就不是结论，而是巧合。所以把它变成断言。
//
// 计数方式不换实现：`vi.spyOn(globalThis, 'fetch')` 默认原样透传，只记调用。
// 于是 `mock.calls.length === 0` 的含义是「真的一个包都没出去」，而不是「出门的请求被桩吞掉了」。
//
// 反向保险：`terminatedBy === 'completed'` + 页面确实发起了模型调用。
// 少了这两条，「零外呼」可以靠「压根没跑起来」或「llm 一次都没调」轻松换来的绿。
import { expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG, type DemoConfig } from '../src/config'
import { createScenarioContext } from '../src/llm/provider'
import { execute } from '../src/runtime/core'
import { scenarios } from '../src/registry'
import { coreSource } from './helpers'

const PAGE_ID = 'react' // 页目录 src/scenarios/base/react
/** 与门禁基准档同一个真源：provider 显式写 mock（DEFAULT_CONFIG 本来就是 mock，这里再点一次名）。 */
const MOCK_CONFIG: DemoConfig = { ...DEFAULT_CONFIG, provider: 'mock' }

const page = scenarios.find((s) => s.id === PAGE_ID)
if (!page) throw new Error(`registry 里没有页 ${PAGE_ID}`)
// 「手写栈」= 页根业务核心（`runtime: 'hand-written'` 那一份），单文件通道，与门脚本读的是同一个文件。
const core = coreSource(page)

it('mock 档跑完 base/react 手写栈：fetch 调用数 = 0，且页子真跑到了收尾', async () => {
  const spy = vi.spyOn(globalThis, 'fetch')
  const trace = await execute({
    code: core,
    createContext: (emit) => createScenarioContext(emit, page.fixtures.ok, MOCK_CONFIG),
  })
  try {
    expect(spy.mock.calls.length, 'mock 档出了包：fast 档不再是零外呼').toBe(0)
    expect(trace.terminatedBy, 'terminatedBy 不是 completed：零外呼是靠没跑起来换来的').toBe('completed')
    expect(trace.events.length).toBeGreaterThan(0)

    // 页子确实调了模型，而且拿的是桩：没调模型的「零外呼」不算证据
    const calls = trace.events.filter((e) => e.type === 'llm.call')
    expect(calls.length, '这一页一次模型调用都没有，零外呼就成了空断言').toBeGreaterThan(0)
    expect(calls.every((e) => e.model === 'mock'), 'llm.call 上记的不是 mock：档位判断漂了').toBe(true)
    // mock 档不该有回落留痕：那是 live 档的降级通道，出现在这里说明 provider 走错了分支
    expect(trace.events.filter((e) => String(e.text ?? '').startsWith('llm-fallback'))).toEqual([])
  } finally {
    spy.mockRestore()
  }
})
