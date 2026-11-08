import { execute } from './core'
import { createMockContext } from './mock'
import { fixtureSets } from '../fixtures'

self.onmessage = async (ev: MessageEvent) => {
  // 只收字符串 key：fixture 里是函数，过不了 structured clone
  const { code, runId, fixtureKey, tone } = ev.data as { code: string; runId: number; fixtureKey?: string; tone?: 'ok' | 'fail' }
  const fixture = fixtureKey ? fixtureSets[fixtureKey]?.[tone === 'fail' ? 'fail' : 'ok'] : undefined
  const trace = await execute({ code, runId, createContext: (emit) => createMockContext(emit, fixture) })
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage(trace)
}
