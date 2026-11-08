// 门 4（docs/acceptance-gates.md §4）：node 侧可中断宿主 + 五类故障**判别器**。
//
// 宿主在 `scripts/lib/sandbox/host.ts`（node 侧工具带），**不在 `src/`**：
// 门 7 `scope:no-server-runtime` 要求 `src/**` 不 import 任何 node 内置模块（含 `worker_threads`），
// 而 node 侧宿主必须用 `worker_threads`。放 `scripts/lib/` 两条门同时成立（见 host.ts 头注释）。
//
// 这一组用例证明的不是「跑红了」，而是**返回值能把五类故障分开**：
//   - 同为 timeout 的三种，靠 `events`（发过几条）与 `pending`（有没有挂起的 Promise）区分；
//   - error 看 `error` 文本，flood 看 `events === maxEvents` 且 `ms` 明显小于超时预算。
// 每条故障用例末尾都再跑一次 `sandbox:ok`：条文要求「超时 → terminate → **重建** → 可继续跑」，
// 重建不是靠口头说明，而是同一条用例里再跑一次正常任务并断言 ok。

import { describe, expect, it } from 'vitest'
import { liveSandboxWorkers, runInSandbox, type SandboxResult } from '../scripts/lib/sandbox/host'

// 超时预算取 1000ms：worker 冷启动在满载并行下也只是几十毫秒，
// 不会和「flood 必须先在 1000ms 内触发」这条判断打架。
const TIMEOUT_MS = 1000
const OPTS = { timeoutMs: TIMEOUT_MS, maxEvents: 5 }
const MAX_EVENTS = OPTS.maxEvents

// 超时预算的**绝对**墙上上界。判据必须绝对，不能写成「< timeoutMs + 2000」：
// 那样把 timeoutMs 改成 60000 后断言也跟着放宽，用例照样绿——超时就成摆设了。
// 3000ms = 预算 1000ms 的 3 倍，容得下并行满载的抖动，容不下「几十秒才到点」。
const WALL_LIMIT_MS = 3000

/** 五类故障（顺序即 §4.2 表格顺序）。 */
const FAULTS = [
  'sandbox:infinite-loop',
  'sandbox:sync-block',
  'sandbox:throws',
  'sandbox:never-resolves',
  'sandbox:emit-flood',
] as const

/** 判别器指纹：status + events + pending。五类必须互不相同。 */
const fingerprint = (r: SandboxResult) => `${r.status}/${r.events}/${r.pending}`

/** 公共后置判据：返回前 worker 一定已终止（terminated + 数值 exitCode + 台账归零）。 */
function expectTerminated(r: SandboxResult) {
  expect(r.terminated).toBe(true)
  expect(typeof r.exitCode).toBe('number')
  expect(r.threadId).toBeGreaterThan(0)
  expect(liveSandboxWorkers()).toBe(0)
}

/** 超时用例的墙上时间窗口：下界证明「真等到点」，上界是绝对墙（预算被改成几十秒时必红）。 */
function expectTimedOutNearBudget(r: SandboxResult) {
  expect(r.ms).toBeGreaterThanOrEqual(TIMEOUT_MS - 100)
  expect(r.ms).toBeLessThan(WALL_LIMIT_MS)
}

/** 「重建 → 页面可继续跑」：同进程里再起一个沙箱跑正常任务，必须 ok。 */
async function expectRebuilt() {
  const ok = await runInSandbox('sandbox:ok', OPTS)
  expect(ok.status).toBe('ok')
  expect(ok.terminatedBy).toBe('completed')
  expect(ok.events).toBe(3)
  expectTerminated(ok)
}

describe('门 4 · 沙箱五类故障判别器（worker_threads 最小实现）', () => {
  it('sandbox:infinite-loop → timeout + events=0（忙循环一个事件都没发）', async () => {
    const r = await runInSandbox('sandbox:infinite-loop', OPTS)
    expect(r.status).toBe('timeout')
    expect(r.terminatedBy).toBe('timeout')
    expect(r.events).toBe(0)
    expect(r.pending).toBe(0)
    expectTimedOutNearBudget(r)
    expectTerminated(r)
    await expectRebuilt()
  })

  it('sandbox:sync-block → timeout + events=1（与忙循环靠事件数区分：先发过 start）', async () => {
    const r = await runInSandbox('sandbox:sync-block', OPTS)
    expect(r.status).toBe('timeout')
    expect(r.terminatedBy).toBe('timeout')
    // 关键判据：与 infinite-loop 同为 timeout，但 events 是 1 而不是 0。
    // 一个事件能在 worker 同步阻塞期间送达父线程，说明消息通道独立于 worker 的事件循环。
    expect(r.events).toBe(1)
    expect(r.pending).toBe(0)
    expectTimedOutNearBudget(r)
    expectTerminated(r)
    await expectRebuilt()
  })

  it('sandbox:throws → error + 错误文本含 boom（不当超时处理）', async () => {
    const r = await runInSandbox('sandbox:throws', OPTS)
    expect(r.status).toBe('error')
    expect(r.terminatedBy).toBe('error')
    expect(r.error).toContain('boom')
    expect(r.events).toBe(0)
    // 抛出是立即收敛的，不该等满预算（否则说明它被当成 timeout 兜底了）。
    expect(r.ms).toBeLessThan(OPTS.timeoutMs)
    expectTerminated(r)
    await expectRebuilt()
  })

  it('sandbox:never-resolves → timeout + events=0 + pending=1（卡在 await，不是忙循环）', async () => {
    const r = await runInSandbox('sandbox:never-resolves', OPTS)
    expect(r.status).toBe('timeout')
    expect(r.terminatedBy).toBe('timeout')
    expect(r.events).toBe(0)
    // 关键判据：pending=1 证明任务交回过一个未 settle 的 Promise；
    // 忙循环（infinite-loop）从来交不回控制权，pending 只能是 0。
    expect(r.pending).toBe(1)
    expectTimedOutNearBudget(r)
    expectTerminated(r)
    await expectRebuilt()
  })

  it('sandbox:emit-flood → flood + events === maxEvents（上限先于超时）', async () => {
    const r = await runInSandbox('sandbox:emit-flood', OPTS)
    expect(r.status).toBe('flood')
    expect(r.terminatedBy).toBe('flood')
    // 恰好截断在上限，不多收一条。
    expect(r.events).toBe(MAX_EVENTS)
    // 上限先于超时触发：墙上时间必须明显小于超时预算。
    expect(r.ms).toBeLessThan(OPTS.timeoutMs)
    expectTerminated(r)
    await expectRebuilt()
  })

  it('同一沙箱连跑 ok → flood → ok（§4.1 C3/C4：坏了能重建、跨 run 不共享状态）', async () => {
    const order = ['sandbox:ok', 'sandbox:emit-flood', 'sandbox:ok'] as const
    const runs: SandboxResult[] = []
    for (const task of order) runs.push(await runInSandbox(task, OPTS))

    expect(runs.map((r) => r.status)).toEqual(['ok', 'flood', 'ok'])
    expect(runs.map((r) => r.events)).toEqual([3, MAX_EVENTS, 3])
    // 每次都是新线程：sandbox:ok 两次跑出同一个 threadId 就说明宿主被复用了（C4 不成立）。
    expect(new Set(runs.map((r) => r.threadId)).size).toBe(order.length)
    for (const r of runs) expectTerminated(r)
  })

  it('连跑 3 轮五类故障：每次返回都「已终止」，进程内零残留 worker，五类指纹互不相同', async () => {
    const seen: SandboxResult[] = []
    for (let round = 0; round < 3; round += 1) {
      for (const task of FAULTS) seen.push(await runInSandbox(task, { timeoutMs: 300, maxEvents: MAX_EVENTS }))
    }

    expect(seen).toHaveLength(15)
    // 不泄漏的可核验证据：每次返回前都等到了 exit（数值 exitCode），且台账归零。
    for (const r of seen) {
      expect(r.terminated).toBe(true)
      expect(typeof r.exitCode).toBe('number')
    }
    expect(liveSandboxWorkers()).toBe(0)

    // 判别器：五类指纹两两不同（status/events/pending 三元组即判决的全部差异）。
    const firstRound = seen.slice(0, FAULTS.length).map(fingerprint)
    expect(firstRound).toEqual(['timeout/0/0', 'timeout/1/0', 'error/0/0', 'timeout/0/1', `flood/${MAX_EVENTS}/0`])
    expect(new Set(firstRound).size).toBe(FAULTS.length)

    // 三轮判决一致：重建过的沙箱没有「跑着跑着就变了脾气」。
    expect(seen.filter((r) => r.status === 'timeout')).toHaveLength(9)
    expect(seen.filter((r) => r.status === 'error')).toHaveLength(3)
    expect(seen.filter((r) => r.status === 'flood')).toHaveLength(3)
  })
})