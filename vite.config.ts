import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// 构建配置：只管插件 + 构建产物元数据。测试的 include/exclude、快照策略与 globalSetup 都在
// vitest.config.ts（门 2 要求测试配置单独可审，见 docs/acceptance-gates.md §2）。
export default defineConfig({
  plugins: [vue()],
  // 门 3 轻量版（docs/acceptance-gates.md §3）：构建必须产出 dist/.vite/manifest.json，
  // 门才读得到「谁 import 了谁」。manifest 是 vite 自己写的构建元数据，不是依赖。
  // 开在这里而不是靠测试传 CLI flag —— 否则门验的是「测试会加参」，不是「构建真产出」。
  build: { manifest: true },
})