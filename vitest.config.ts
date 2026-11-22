import { configDefaults, defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// 门 2（docs/acceptance-gates.md §2）：快照钉死，不许 `-u`。
//
// 本文件从 vite.config.ts 拆出来（v5.16 / t_eba01e68），管三件事，缺一件门就是假的：
//   1. exclude：仓库内 worktree 目录（.worktrees/<task>/）里各有一份同样的 tests/，
//      默认 include 会把它们一起收进来，让 `pnpm test` 把同一套用例跑 N 遍、虚报用例数。
//      注意：覆盖 exclude 会丢掉 vitest 的默认排除项，必须显式并回 configDefaults.exclude
//      （vitest 5.1 只默认排 **/node_modules/** 和 **/.git/**，dist 已不在默认里，故一并补上）。
//   2. update: 'none'：快照只读。本版 vitest（5.1）的配置键是 `test.update`（对应文档里的
//      `snapshot.update`），'none' = 不写新快照、不改旧快照。写死在这里而不是靠 CI 环境变量——
//      CI 没设时默认值是 'new'，仍会补写缺失的快照。
//   3. globalSetup：`-u` / `--update` 会把 CLI 值盖到 update 上，配置挡不住（实测），
//      所以开跑前由 tests/global-setup.ts 直接拒掉「可写快照」的运行模式。
//
// plugins 与 vite.config.ts 一致（vue）：测试用到 SFC 时行为不变；两份分开是为了让测试配置
// 单独可审，导入另一边会带来 config 加载器告警（import "./vite.config" 无扩展名）。
//
// testTimeout = 120s（v5.18 / t_005e9440，成因已定性）：默认 5s 是**判据之外的预算**，
// 而这套用例里有 ~15 条端到端用例要 `spawnSync` 起真 CLI（`scripts/verify-docs.mjs`）跑门 6，
// 每条用例 1–3 次、单次 0.74s（空载实测）/ 最多约 3.6s（21 文件并行的满载下），整条用例的墙上时间
// 空载 4.1s、满载观测到 10.8s。5s 预算在满载时会先于任何断言触发，报出来的却是
// `Error: Test timed out in 5000ms`——看着像门坏了，其实是预算不够（10 次全量跑里 4 次如此）。
// 抬高预算**不改任何断言**：门 6 的退出码与违规码仍是唯一的判定依据；用例自己的
// `spawnSync` 加了 30s 上限（`tests/gate6-u15-u16.test.ts`），子进程真挂住会以
// `status=null signal=SIGTERM` 报红，而不是慢慢耗光预算。120s ≈ 满载最差观测值的 11 倍。
export default defineConfig({
  plugins: [vue()],
  test: {
    // '**/tests/live/**'（K9b）：live 档（真模型烟测）有自己的配置与入口 `pnpm test:live`
    // （vitest.live.config.ts + --bail=1），不属于「零外呼、秒级」的门禁档，一份都不许被这里收进来。
    // 两个方向都要钉住：主配置不收它（否则 `pnpm test` 就开始打真模型），
    // 而 tests/test-baseline.test.ts 按「vitest 实际收集 vs tests/ 顶层文件」比数，嵌套目录不收进来它才不红。
    exclude: [...configDefaults.exclude, '**/.worktrees/**', '**/dist/**', '**/tests/live/**'],
    update: 'none',
    globalSetup: ['./tests/global-setup.ts'],
    testTimeout: 120_000,
  },
})