// 与 worker 完全同构的运行入口：手写页用 mock ctx，框架页额外注入 langgraph。
import * as lg from '@langchain/langgraph'
import { execute } from '../src/runtime/core'
import { createFrameworkContext } from '../src/runtime/framework'
import { createMockContext } from '../src/runtime/mock'
import type { Scenario } from '../src/registry'

const LG_MODULES = { '@langchain/langgraph': lg as unknown as Record<string, unknown> }

export function runScenario(
  s: Scenario,
  tone: 'ok' | 'fail' | 'failSilent' = 'ok',
  extra: { now?: number; seed?: number; runId?: number } = {},
) {
  const fixture = s.fixtures[tone]
  const framework = s.runtime === 'framework'
  return execute({
    code: s.code,
    createContext: framework
      ? (emit) => createFrameworkContext(emit, fixture)
      : (emit) => createMockContext(emit, fixture),
    modules: framework ? LG_MODULES : {},
    ...extra,
  })
}
