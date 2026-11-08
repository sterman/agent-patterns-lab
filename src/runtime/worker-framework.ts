// 框架页的沙箱：只有它把 @langchain/langgraph 拉进来。
// 单独一个 worker 入口 = 独立 chunk，手写页永远不会为它付字节。
import * as lg from '@langchain/langgraph'
import { execute } from './core'
import { createFrameworkContext } from './framework'
import type { Fixture } from './mock'
import { fixtureSets } from '../fixtures'

self.onmessage = async (ev: MessageEvent) => {
  const { code, runId, fixtureKey, tone } = ev.data as {
    code: string
    runId: number
    fixtureKey?: string
    tone?: 'ok' | 'fail'
  }
  const fixture: Fixture | undefined = fixtureKey ? fixtureSets[fixtureKey]?.[tone === 'fail' ? 'fail' : 'ok'] : undefined
  const trace = await execute({
    code,
    runId,
    createContext: (emit) => createFrameworkContext(emit, fixture),
    modules: { '@langchain/langgraph': lg as unknown as Record<string, unknown> },
  })
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage(trace)
}
