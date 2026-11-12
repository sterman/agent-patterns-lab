// 框架页的 ctx：在手写 ctx 之上只加一个 node() 包装器。
// 它负责把「框架内部的节点流转」翻成我们的事件契约 —— 这是适配层全部的代码。
import type { DemoConfig } from '../config'
import { createScenarioContext } from '../llm/provider'
import type { Emit } from './schema'
import { createMockContext, type Fixture } from './mock'

export type NodeFn<S> = (state: S) => Promise<Partial<S>> | Partial<S>

// emit 上挂着 runtime 的 record 通道（消息域），base 自己会读；这里只做类型透传。
// 配置缺省 = 老调用点（测试、mock 档），走原封不动的 createMockContext；
// 给了配置就由 provider 决定 llm（mock 档仍是同一个实现，事件流不变）。
export function createFrameworkContext(emit: Emit, fixture: Fixture = {}, config?: DemoConfig) {
  const base = (config
    ? createScenarioContext(emit, fixture, config)
    : createMockContext(emit, fixture)) as Record<string, unknown>
  let last: string | null = null
  return {
    ...base,
    // 每个节点包一层：进入时发 step，若有上一节点则先发 handoff（from/to 都是真实节点名，
    // 不做「退化成 step」的静默降级 —— 条件边也能正确捕获）
    node<S>(name: string, fn: NodeFn<S>): (state: S) => Promise<Partial<S>> {
      return async (state: S) => {
        if (last !== null) emit({ type: 'handoff', from: last, to: name })
        emit({ type: 'step', name })
        last = name
        return fn(state)
      }
    },
  }
}