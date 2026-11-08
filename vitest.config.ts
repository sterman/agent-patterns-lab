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
export default defineConfig({
  plugins: [vue()],
  test: {
    exclude: [...configDefaults.exclude, '**/.worktrees/**', '**/dist/**'],
    update: 'none',
    globalSetup: ['./tests/global-setup.ts'],
  },
})