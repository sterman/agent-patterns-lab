// 手写页的沙箱：不带任何框架依赖（首屏 worker 保持 ~47 KB gz）。
import { execute } from './core'
import type { Fixture } from './mock'
import { fixtureSets } from '../fixtures'
import { createScenarioContext } from '../llm/provider'
import { configOrThrow, readyConfig, type WorkerRequest } from './worker-boot'

self.onmessage = async (ev: MessageEvent) => {
  // 只收字符串 key：fixture 里是函数，过不了 structured clone
  const { code, runId, fixtureKey, tone } = ev.data as WorkerRequest
  const fixture: Fixture | undefined = fixtureKey ? fixtureSets[fixtureKey]?.[tone === 'fail' ? 'fail' : 'ok'] : undefined
  const loaded = await readyConfig()
  const trace = await execute({
    code,
    runId,
    // 默认 mock：config.provider === 'mock' 时这里返回的就是原来的 createMockContext，事件流不变。
    createContext: (emit) => createScenarioContext(emit, fixture, configOrThrow(loaded)),
  })
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage(trace)
}