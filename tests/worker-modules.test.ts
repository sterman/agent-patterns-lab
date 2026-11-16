// 双栈运行面（t_4b81137a）：两个 worker 入口的**裸模块白名单**按栈分工。
//
// 判据不是「源码里有没有那行 import」——而是把一页真 ai-sdk 栈的源码投给 worker 入口跑一遍：
//   · 框架 worker（worker-framework.ts）：必须认得 `ai`，否则浏览器里就是 `module-not-allowed:ai`
//     （K7 迁移的 10 页默认栈都是 ai-sdk，这条一断，UI 里点「运行」立刻红）；
//   · 手写 worker（worker.ts）：必须**仍然拒绝** `ai` —— 空模块表是沙箱边界，也是
//     「手写页宿主 ~55 KB gz」这个预算的来源（`ai` 的包实现只准进框架 chunk）。
//
// 通道与浏览器一致：`self.onmessage({data: {files, entry, fixtureKey, tone}})` →
// worker 内部 `execute` → `self.postMessage(trace)`。这里只给 `self` 一个桩，
// 不碰 worker 源码，也不走 tests/helpers 的模块表（那两处注入不是被测对象本身）。
import { describe, expect, it } from 'vitest'
import { scenarios } from '../src/registry'

const PAGE = 'prompt-chaining'
const page = scenarios.find((s) => s.id === PAGE)
if (!page) throw new Error(`registry 里没有页 ${PAGE}`)
const stack = page.stacks['ai-sdk']

interface TraceLike {
  terminatedBy: string
  events: Array<{ type: string; text?: string }>
  messages?: unknown[]
}

type Handler = (ev: { data: unknown }) => Promise<void>

/** 给 worker 入口一个 `self` 桩（worker 模块在**求值期**就写 `self.onmessage`）。 */
function stubSelf(): { received: unknown[]; handler: () => Handler } {
  const received: unknown[] = []
  const stub: Record<string, unknown> = { postMessage: (m: unknown) => received.push(m) }
  ;(globalThis as unknown as { self: unknown }).self = stub
  return {
    received,
    handler: () => {
      const fn = stub.onmessage
      if (typeof fn !== 'function') throw new Error('worker 入口没有注册 self.onmessage')
      return fn as Handler
    },
  }
}

/** 导入一个 worker 入口并把本页的 ai-sdk 栈真投进去，返回它 postMessage 出来的 trace。 */
async function runInWorker(load: () => Promise<unknown>): Promise<TraceLike> {
  const { received, handler } = stubSelf()
  await load()
  await handler()({
    data: {
      files: structuredClone(stack.files),
      entry: stack.entry,
      runId: 1,
      fixtureKey: PAGE,
      tone: 'ok',
    },
  })
  expect(received, 'worker 没有回传 trace').toHaveLength(1)
  return received[0] as TraceLike
}

const notesOf = (t: TraceLike) => t.events.filter((e) => e.type === 'note').map((e) => String(e.text))
const countOf = (t: TraceLike, type: string) => t.events.filter((e) => e.type === type).length

describe('worker 裸模块白名单（双栈运行面）', () => {
  it('框架 worker：ai-sdk 栈跑得通，事件流里没有 module-not-allowed', async () => {
    const trace = await runInWorker(() => import('../src/runtime/worker-framework'))

    expect(notesOf(trace).filter((n) => n.includes('module-not-allowed'))).toEqual([])
    expect(trace.terminatedBy).toBe('completed')
    // 真跑过模型路径：这页的 ai-sdk 栈每段都过一次 generateText（走注入的 ctx.llm）。
    expect(countOf(trace, 'llm.call')).toBeGreaterThan(0)
    expect(trace.messages?.length ?? 0).toBeGreaterThan(0)
  })

  it('手写 worker：同一页必须仍然 module-not-allowed:ai（空模块表不许松）', async () => {
    const trace = await runInWorker(() => import('../src/runtime/worker'))

    expect(notesOf(trace)).toContain('error: module-not-allowed:ai')
    expect(trace.terminatedBy).toBe('error')
    expect(countOf(trace, 'llm.call')).toBe(0)
  })
})