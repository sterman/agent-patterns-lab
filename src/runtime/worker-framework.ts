// 框架页的沙箱：把「需要裸模块」的栈依赖都从这里注入 —— 当前是两个栈各一个包：
//   · langgraph 栈 → `@langchain/langgraph`（图定义 + `ctx.node()` 适配层）
//   · ai-sdk 栈   → `ai`（页面用 `generateText` 走注入的 `ctx.llm`）
// 单独一个 worker 入口 = 独立 chunk，手写页永远不会为它付字节：
// 手写 worker（worker.ts）保持空模块表，裸 require 一律 `module-not-allowed` ——
// 那条白名单是沙箱边界，也是「手写页宿主 ~55 KB gz」这个预算的来源。
import * as lg from '@langchain/langgraph'
import * as ai from 'ai'
import { execute } from './core'
import { createFrameworkContext } from './framework'
import type { Fixture } from './mock'
import { fixtureSets } from '../fixtures'
import { configOrThrow, readyConfig, type WorkerRequest } from './worker-boot'

/** 本 worker 允许页面裸 `require` / `import` 的模块白名单（栈 id → 包）。 */
const MODULES: Record<string, Record<string, unknown>> = {
  '@langchain/langgraph': lg as unknown as Record<string, unknown>,
  ai: ai as unknown as Record<string, unknown>,
}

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
    modules: MODULES,
  })
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage(trace)
}