import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// 构建配置：只管插件。测试的 include/exclude、快照策略与 globalSetup 都在 vitest.config.ts
// （门 2 要求测试配置单独可审，见 docs/acceptance-gates.md §2）。
export default defineConfig({
  plugins: [vue()],
})