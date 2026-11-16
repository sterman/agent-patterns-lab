// 手写页的沙箱：不带任何框架依赖（首屏 worker 保持 ~55 KB gz）。
//
// 裸模块白名单（`t_2087eb61`，PM 裁定 A 档）：**只有 `ai`，且按需**。
//   · 判据是「本次 run 的源码里真的写了裸说明符 `ai`」——命中才 `await import('ai')` 并把
//     `modules: { ai }` 传给 execute；不命中就**不传 modules**，行为与旧的空表逐字节一致；
//   · `@langchain/langgraph` 仍然不在表里：手写页 require 它照旧 `module-not-allowed`，
//     白名单没有变成「手写宿主可以 require 任意裸模块」；
//   · 探针漏检**不兜底**：源码把模块名藏在变量里时不会注入，execute 照旧抛
//     `module-not-allowed:ai`（loud fail，绝不静默跑成 completed）。
// `ai` 只以**动态 import** 出现在这里，vite 把它切成独立 chunk —— 手写宿主本体的预算不含它，
// 只有真跑 ai-sdk 栈的那一次才付这 87 KB。框架宿主（worker-framework.ts）静态注两个包，不受影响。
import { execute } from './core'
import type { Fixture } from './mock'
import { fixtureSets } from '../fixtures'
import { createScenarioContext } from '../llm/provider'
import { configOrThrow, readyConfig, type WorkerRequest } from './worker-boot'

/**
 * 裸说明符探针：`from 'ai'` / `from "ai"` / `require('ai')` / `require("ai")` /
 * `import('ai')` / `import 'ai'` 都算命中。
 *
 * 为什么只认**书写原样**的说明符：这正是 execute 的 `makeRequire` 会拿到的那个 id
 * （相对请求走 files，裸请求只认 modules 表）——「探针命中」与「这张表被需要」
 * 因此是同一件事，不会出现「表里没有却需要」或「表里有却用不到」的漂移。
 */
const BARE_AI = /(?:from\s*|require\s*\(\s*|import\s*\(\s*|import\s+)['"]ai['"]/

/** 单文件 `code` 与多文件 `files` 的**全部**内容一起看：两者都是本次 run 的源码。 */
function usesBareAi(code: string | undefined, files: Record<string, string> | undefined): boolean {
  if (typeof code === 'string' && BARE_AI.test(code)) return true
  return Object.values(files ?? {}).some((text) => typeof text === 'string' && BARE_AI.test(text))
}

self.onmessage = async (ev: MessageEvent) => {
  // 只收字符串 key：fixture 里是函数，过不了 structured clone。
  // 源码形态原样透传（`code` 或 `files`+`entry`）：归一化只在 execute 里做一次。
  const { code, files, entry, runId, fixtureKey, tone } = ev.data as WorkerRequest
  const fixture: Fixture | undefined = fixtureKey ? fixtureSets[fixtureKey]?.[tone === 'fail' ? 'fail' : 'ok'] : undefined
  const loaded = await readyConfig()
  // 按需取包：不命中探针时**连 import 语句都不执行**（懒 chunk 不下发，行为同旧空表）。
  const aiModule = usesBareAi(code, files) ? ((await import('ai')) as unknown as Record<string, unknown>) : undefined
  const trace = await execute({
    code,
    files,
    entry,
    runId,
    // 默认 mock：config.provider === 'mock' 时这里返回的就是原来的 createMockContext，事件流不变。
    createContext: (emit) => createScenarioContext(emit, fixture, configOrThrow(loaded)),
    ...(aiModule ? { modules: { ai: aiModule } } : {}),
  })
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage(trace)
}