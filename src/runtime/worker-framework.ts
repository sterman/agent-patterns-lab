// 框架页的沙箱：只有它把 @langchain/langgraph 拉进来。
// 单独一个 worker 入口 = 独立 chunk，手写页永远不会为它付字节。
import * as lg from '@langchain/langgraph'
import { execute } from './core'
import { createFrameworkContext } from './framework'
import type { Fixture } from './mock'
import { fixtureSets } from '../fixtures'
import { configOrThrow, readyConfig, type WorkerRequest } from './worker-boot'

self.onmessage = async (ev: MessageEvent) => {
  // 只收字符串 key：fixture 里是函数，过不了 structured clone。
  // 源码形态原样透传（`code` 或 `files`+`entry`）：归一化只在 execute 里做一次。
  const { code, files, entry, runId, fixtureKey, tone } = ev.data as WorkerRequest
  const fixture: Fixture | undefined = fixtureKey ? fixtureSets[fixtureKey]?.[tone === 'fail' ? 'fail' : 'ok'] : undefined
  const loaded = await readyConfig()
  const trace = await execute({
    code,
    files,
    entry,
    runId,
    createContext: (emit) => createFrameworkContext(emit, fixture, configOrThrow(loaded)),
    modules: { '@langchain/langgraph': lg as unknown as Record<string, unknown> },
  })
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage(trace)
}