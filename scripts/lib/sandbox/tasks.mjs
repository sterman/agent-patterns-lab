// 门 4（docs/acceptance-gates.md §4.2）的五类故障 + 一个正常任务。
//
// 为什么单独一个文件：worker 侧（`worker.mjs`）与「同进程直调」变异实验
// 必须用**同一份任务表**——只换宿主、不换任务语义，才能证明「挪出主线程」本身是判据。
// 任务能力只有一个 `emit()`：不碰 fs / net / 进程，沙箱里没有可越权的东西（本卡也不做权限隔离）。
//
// 本文件是纯 ESM `.mjs`：worker 按路径加载，不经过 vite 转译，写成 `.ts` 加载不了。

/** `sandbox:emit-flood` 一次循环发多少条（远大于 maxEvents，保证上限先触发）。 */
export const FLOOD_EVENTS = 100_000

export const TASKS = {
  // 正常任务：发 3 条事件后正常返回。用来证明「沙箱坏了能重建」。
  'sandbox:ok': ({ emit }) => {
    emit()
    emit()
    emit()
    return 'ok'
  },

  // 忙循环：一个事件都不发，也永远不把控制权交回事件循环。
  'sandbox:infinite-loop': () => {
    for (;;) {
      // 这就是要演示的东西：主线程上的 setTimeout 永远轮不上。
    }
  },

  // 同步阻塞：先发 1 个事件（所以父侧看得见 events=1），再同步睡 10s。
  // 与 infinite-loop 同为 timeout，区别只在「发过没有」——父侧据此分开两类。
  'sandbox:sync-block': ({ emit }) => {
    emit()
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000)
  },

  // 同步抛出：父侧应判 error，且错误文本里带 boom。
  'sandbox:throws': () => {
    throw new Error('boom')
  },

  // 交回一个永不 settle 的 Promise：worker 侧会先报 `pending`，
  // 父侧据此把「卡在 await」(pending=1) 与「忙循环」(pending=0) 分开。
  'sandbox:never-resolves': () => new Promise(() => {}),

  // 事件洪泛：十万条，父侧按 maxEvents 截断并 terminate。
  'sandbox:emit-flood': ({ emit }) => {
    for (let i = 0; i < FLOOD_EVENTS; i += 1) emit()
  },
}