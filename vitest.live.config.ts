import { defineConfig } from 'vitest/config'

// live 档（K9b）：真模型烟测的独立配置，与 mock 档的门禁配置（vitest.config.ts）彻底分开。
// 分开是为了让「零外呼的门」和「要出门的门」各收各的用例、各用自己的预算，而不是互相迁就：
//
//   1. include 只收 `tests/live/**`：这一档不许把 fast 档那 40+ 份用例再跑一遍（跑一遍就是几分钟
//      外加一堆假的外呼嫌疑），fast 档也不许收到这里 —— 两侧的边界分别由本文件的 include
//      和 vitest.config.ts 的 exclude 钉住（门 2 的基线守门 tests/test-baseline.test.ts 会比对
//      「vitest 实际收集的文件」与 tests/ 顶层文件，嵌套目录必须被主配置排除，否则它先红）。
//   2. testTimeout / hookTimeout = 180s：真实单次模型调用 2.8–4.3s，整页上限按 timeoutMs × 8 派生
//      （src/runtime/runner.ts，实测 240s），beforeAll 还要等本机后端起来。mock 档的 120s 预算
//      是给 spawn 子进程那条路算的，不包含等真上游，这一档必须另算。
//   3. fileParallelism: false：真模型不并发 —— 并发不省时间（单页只有一串串行调用），
//      只会把上游限流请进门，让红看起来像代码坏了。
//   4. sequence.shuffle: false：这一档要报「调用数 / 耗时」，顺序被打乱后那行证据就没法对着跑。
//
// 快照策略不在这里重复：live 的输出不可复现，钉不得，本档不跑任何快照门，
// 所以主配置里的 `update: 'none'` 与 globalSetup 守门（门 2）都不需要跟过来。
export default defineConfig({
  test: {
    include: ['tests/live/**/*.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    sequence: { shuffle: false },
  },
})
