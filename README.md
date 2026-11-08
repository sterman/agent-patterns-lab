# Agent Patterns Lab

单页可交互的智能体模式教程：每个场景一页，代码可编辑、实时生效、可重置。

## 技术栈（刻意最小）

Vue 3 + Vite + TypeScript；编辑器为 textarea（CodeMirror 在切片 2 接入）；
`sucrase` 在 Web Worker 内把 TS 转译执行，无后端、无数据库、无 API 服务。

## 契约

- 事件契约唯一真源：`src/runtime/events.schema.json`（类型白名单、必填字段、MAX_STEPS、terminatedBy 枚举）
- 断言名与 dt-qa 勾选表同名，见 `src/runtime/schema.ts` 的 `validate()`
- 用户代码只依赖注入的 `ctx`，不 import 任何模块 → 转译期无模块解析失败
- 场景默认代码：`src/scenarios/<分组>/<场景>/scenario.ts`（`?raw` 引入，同时是编辑器初值与重置源）

## 命令

```bash
pnpm install
pnpm dev      # 本地开发
pnpm test     # 契约 + 确定性门
pnpm build    # 静态产物
```

## 未完成（切片 1 之外）

vue-router 多页、CodeMirror 编辑器、mock/direct/proxy 三档 provider、`scripts/verify-docs.mjs`、
Playwright E2E、其余 19 个场景。
