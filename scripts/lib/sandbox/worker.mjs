// 门 4 的 worker 侧：只做「跑任务 + 把过程消息送回父侧」。
//
// 判决权全在父侧（`scripts/lib/sandbox/host.ts`）：这里**不判上限、不判超时**。
// 理由：判别器必须是父侧的真判据——把上限藏进 worker，父侧「删掉 maxEvents 上限」
// 的变异就红不出来，门就成了摆设。
//
// 消息协议（父侧只认这四种）：
//   { kind: 'event',   n }  第 n 条事件（父侧按 n 计数，够 maxEvents 即判 flood）
//   { kind: 'pending'   }  任务交回了一个还没 settle 的 Promise（卡在 await 的信号）
//   { kind: 'done', events } 任务正常结束
//   { kind: 'error', message } 任务抛出 / 拒绝 / 任务名未知
//
// 纯 ESM `.mjs`：worker 按文件路径加载，不经过 vite 转译。

import { parentPort, workerData } from 'node:worker_threads'
import { TASKS } from './tasks.mjs'

const port = parentPort
const { taskName } = workerData ?? {}

const fail = (message) => port.postMessage({ kind: 'error', message })
const messageOf = (err) => (err instanceof Error ? err.message : String(err))

async function main() {
  const task = TASKS[taskName]
  if (typeof task !== 'function') {
    fail(`unknown sandbox task: ${taskName}`)
    return
  }

  let events = 0
  const emit = () => {
    events += 1
    port.postMessage({ kind: 'event', n: events })
  }

  let returned
  try {
    returned = task({ emit })
  } catch (err) {
    fail(messageOf(err))
    return
  }

  if (returned && typeof returned.then === 'function') {
    port.postMessage({ kind: 'pending' })
    // 保活：一个永不 settle 的 Promise **不**撑住事件循环，worker 会在 await 处
    // 「循环空了」直接以 code 0 退出——那样父侧看到的是 exit 而不是「卡住」，
    // pending 的语义就丢了。这里用一个普通定时器把宿主撑住，等任务 settle 再清掉：
    // 这才是「宿主在等一个挂起的任务」的真实形态。
    const keepAlive = setInterval(() => {}, 1_000)
    try {
      await returned
    } catch (err) {
      clearInterval(keepAlive)
      fail(messageOf(err))
      return
    }
    clearInterval(keepAlive)
  }

  port.postMessage({ kind: 'done', events })
}

main()