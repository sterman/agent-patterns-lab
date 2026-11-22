// 双栈运行面（`t_4b81137a` 立门，`t_2087eb61` 按 PM 裁定 A 档改边界）：两个 worker 入口的
// **裸模块白名单**按栈分工。
//
// 判据不是「源码里有没有那行 import」——而是把一页真栈源码投给 worker 入口跑一遍：
//   · 框架 worker（worker-framework.ts）：`@langchain/langgraph` + `ai` 静态注入（本卡不动它）；
//   · 手写 worker（worker.ts）：**只有 `ai`，且按需** —— 本次 run 的源码里出现裸说明符 `ai`
//     （`from 'ai'` / `require('ai')` / `import('ai')`）时才 `await import('ai')` 并传
//     `modules: { ai }`；不命中就**不传 modules**（旧空表行为逐字节不变）。
//     边界没有放宽成「手写宿主可 require 任意裸模块」：`@langchain/langgraph` 仍然拒。
//
// 通道与浏览器一致：`self.onmessage({data: {files, entry, fixtureKey, tone}})` → worker 内部
// `execute` → `self.postMessage(trace)`。这里只给 `self` 一个桩，不碰 worker 源码，
// 也不走 tests/helpers 的模块表（那两处注入不是被测对象本身）。
import { describe, expect, it } from 'vitest'
import { scenarios, type StackId } from '../src/registry'

const PAGE = 'prompt-chaining'
const page = scenarios.find((s) => s.id === PAGE)
if (!page) throw new Error(`registry 里没有页 ${PAGE}`)

/** 迁移判据（与 registry 的装配助手同义）：入口在 `stacks/` 下 = 这页已拆成真双栈。 */
const MIGRATED = scenarios.filter((s) => s.stacks[s.defaultStack].entry.startsWith('stacks/'))

type Kind = 'hand' | 'framework'

interface TraceLike {
  terminatedBy: string
  events: Array<{ type: string; text?: string }>
  messages?: unknown[]
}

type Handler = (ev: { data: unknown }) => Promise<void>

interface Host {
  run: (payload: unknown) => Promise<TraceLike>
}

/**
 * 宿主桩按 kind **只建一次**：worker 模块在求值期就写 `self.onmessage`，重复 import 拿到的是缓存
 * 模块（不会重新注册），所以每次 run 复用同一个桩 —— 但发 trace 前必须把 `globalThis.self`
 * 切回**本宿主**的桩，因为 worker 源码是在**调用时**读 `self.postMessage` 的。
 */
const HOSTS = new Map<Kind, Host>()

async function host(kind: Kind): Promise<Host> {
  const cached = HOSTS.get(kind)
  if (cached) return cached

  const received: unknown[] = []
  const stub: Record<string, unknown> = { postMessage: (m: unknown) => received.push(m) }
  ;(globalThis as unknown as { self: unknown }).self = stub
  await (kind === 'hand' ? import('../src/runtime/worker') : import('../src/runtime/worker-framework'))

  const fn = stub.onmessage
  if (typeof fn !== 'function') throw new Error(`${kind}: worker 入口没有注册 self.onmessage`)

  const run = async (payload: unknown): Promise<TraceLike> => {
    ;(globalThis as unknown as { self: unknown }).self = stub
    received.length = 0
    await (fn as Handler)({ data: payload })
    expect(received, `${kind}: worker 没有回传 trace`).toHaveLength(1)
    return received[0] as TraceLike
  }

  const entry: Host = { run }
  HOSTS.set(kind, entry)
  return entry
}

/** 把某页某栈真投进某个宿主，返回它 postMessage 出来的 trace。 */
async function runInWorker(kind: Kind, pageId: string, stackId: StackId): Promise<TraceLike> {
  const s = scenarios.find((x) => x.id === pageId)
  if (!s) throw new Error(`registry 里没有页 ${pageId}`)
  const stack = s.stacks[stackId]
  const { run } = await host(kind)
  return run({
    files: structuredClone(stack.files),
    entry: stack.entry,
    runId: 1,
    fixtureKey: pageId,
    tone: 'ok',
  })
}

const notesOf = (t: TraceLike) => t.events.filter((e) => e.type === 'note').map((e) => String(e.text))
const countOf = (t: TraceLike, type: string) => t.events.filter((e) => e.type === type).length
const denied = (t: TraceLike) => notesOf(t).filter((n) => n.includes('module-not-allowed'))
const seqOf = (t: TraceLike) => t.events.map((e) => e.type)

describe('worker 裸模块白名单（双栈运行面）', () => {
  it('分母：迁移页 ≥ 10 页（否则下面的「10 页真跑」等于没测）', () => {
    expect(MIGRATED.length, '迁移页分母为 0：入口在 stacks/ 下的页一页都没识别出来').toBeGreaterThanOrEqual(10)
  })

  it('框架 worker：ai-sdk 栈跑得通，事件流里没有 module-not-allowed', async () => {
    const trace = await runInWorker('framework', PAGE, 'ai-sdk')

    expect(notesOf(trace).filter((n) => n.includes('module-not-allowed'))).toEqual([])
    expect(trace.terminatedBy).toBe('completed')
    // 真跑过模型路径：这页的 ai-sdk 栈每段都过一次 generateText（走注入的 ctx.llm）。
    expect(countOf(trace, 'llm.call')).toBeGreaterThan(0)
    expect(trace.messages?.length ?? 0).toBeGreaterThan(0)
  })

  it('手写 worker：全部迁移页的 ai-sdk 栈都 completed（裸模块 ai 按需注入，10/10）', async () => {
    expect(MIGRATED.length, '迁移页分母为 0，这条断言空转').toBeGreaterThanOrEqual(10)
    const rows: string[] = []
    for (const s of MIGRATED) {
      const trace = await runInWorker('hand', s.id, 'ai-sdk')
      const calls = countOf(trace, 'llm.call')
      rows.push(`| ${s.id} | ${trace.terminatedBy} | ${calls} | ${denied(trace).join(',') || '（无）'} | ${trace.events.length} |`)
      expect(denied(trace), `${s.id}/ai-sdk: 手写宿主仍然拒绝 ai（探针没命中？）`).toEqual([])
      expect(trace.terminatedBy, `${s.id}/ai-sdk: 手写宿主没跑完`).toBe('completed')
      expect(calls, `${s.id}/ai-sdk: 一次模型调用都没有，说明 ai 注入后没真走到 generateText`).toBeGreaterThan(0)
    }
    // 表格留给验收人：10 行逐页的 terminatedBy / llm.call / module-not-allowed。
    console.log(['| page | terminatedBy | llm.call | module-not-allowed | events |', '|---|---|---|---|---|', ...rows].join('\n'))
  })

  it('手写宿主 vs 框架宿主：同一页 ai-sdk 栈的事件类型序列逐字相同', async () => {
    const handTrace = await runInWorker('hand', PAGE, 'ai-sdk')
    const frameworkTrace = await runInWorker('framework', PAGE, 'ai-sdk')
    const handSeq = seqOf(handTrace)
    const frameworkSeq = seqOf(frameworkTrace)
    console.log(`| host | terminatedBy | event types |\n|---|---|---|\n| hand | ${handTrace.terminatedBy} | ${handSeq.join(' → ')} |\n| framework | ${frameworkTrace.terminatedBy} | ${frameworkSeq.join(' → ')} |`)
    // 同一份页面源码、同一个 fixture：换宿主只该换「模块从哪来」，不该改事件流。
    expect(handSeq, '两个宿主跑同一页 ai-sdk 栈，事件类型序列不一致').toEqual(frameworkSeq)
    expect(handTrace.terminatedBy).toBe(frameworkTrace.terminatedBy)
  })

  it('手写 worker：langgraph 栈仍然 module-not-allowed:@langchain/langgraph（白名单没放开）', async () => {
    const trace = await runInWorker('hand', PAGE, 'langgraph')

    expect(denied(trace)).toContain('error: module-not-allowed:@langchain/langgraph')
    expect(trace.terminatedBy).toBe('error')
    expect(countOf(trace, 'llm.call')).toBe(0)
  })
})