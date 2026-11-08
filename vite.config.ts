import { defineConfig, configDefaults } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  test: {
    // 仓库内 worktree 目录（.worktrees/<task>/）里各有一份同样的 tests/，
    // 默认 include 会把它们一起收进来，让 `pnpm test` 把同一套用例跑 N 遍、虚报用例数。
    // 注意：覆盖 exclude 会丢掉 vitest 的默认排除项，必须显式并回 configDefaults.exclude
    //（vitest 5.1 只默认排 **/node_modules/** 和 **/.git/**，dist 已不在默认里，故一并补上）。
    exclude: [...configDefaults.exclude, '**/.worktrees/**', '**/dist/**'],
  },
})