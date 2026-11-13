# Agent Patterns Lab

单页可交互的智能体模式教程：**一个模式一页**，代码可编辑、实时运行、可重置；
右侧同时给出「对话 / 消息树 / 状态日志」三个视角，让"agent 到底做了什么"看得见。

当前 **20 页**（20 页大纲已全部落地，见 [`docs/pattern-catalog.md`](docs/pattern-catalog.md) 的大纲真源）。

## 一页里有什么

| 区域 | 内容 |
|---|---|
| 场景树（左） | 按 4 个分组列页：核心 `base` 6 · 编排 `orchestration` 5 · 进阶 `advanced` 5 · 质量 `quality` 4 = 20；窄屏收成抽屉 |
| 说明区（右上） | `doc.md` 渲染：这个模式解决什么、什么时候**不该**用、失败形态（`fails_when`）与可触发的 fail 演示 |
| 代码区（右下） | CodeMirror 6 编辑器，初值就是该页 `scenario.ts`；改完直接跑 |
| 三栏视图（右下） | 对话气泡 / 消息树 / 状态日志三路同源，`handoff`、`guard.block`、`hitl.ask` 都能追到具体那一步 |
| 分割线 | 三条横竖分割线可拖拽，比例记在本地 |

「运行」有两种数据源（`demo.config.json` 的 `provider`）：

- `mock`（默认）：确定性回放，不联网、不花钱，两态可复现（ok / 失败演示）；
- `live`：接真模型。Key 只存在 vite dev/preview 的中间件里（`.env` 的 `DASHSCOPE_*`），
  浏览器只知道一个相对路径；live 失败（无 key / 网络 / 非 2xx / 超时 / 应答不合形）**自动回落 mock**
  并留一条 `note: llm-fallback:mock:<原因码>`，不会白屏也不会静默假装成功。

## 技术栈（刻意最小）

Vue 3 + Vite + TypeScript；`sucrase` 在 **Web Worker** 内把 TS 转译执行，用户代码不 import 任何模块、
只依赖注入的 `ctx` → 无后端、无数据库、无模块解析失败。**无 Python 运行时依赖**（`.venv` 只给分析脚本用）。

## 契约（唯一真源，别另写一份）

| 真源 | 管什么 |
|---|---|
| `src/runtime/events.schema.json` | 事件类型白名单、必填字段、`MAX_STEPS`、`terminatedBy` 枚举 |
| `docs/pattern-catalog.md` | 大纲真源：模式清单、`fails_when` 受控词表（15 条）、成本/延迟数字口径、`fail_kind` 三值 |
| `docs/acceptance-gates.md` | 门的定义与验收口径（门 1–7），任何"通过"只按它判 |
| `<页>/doc.md` front-matter | 每页的 `fails_when` / `fail_kind` / `injected_globals`，缺一个门 6 就红 |

## 环境与命令

两套运行时都是项目级隔离：Node 由 `.nvmrc` 固定（nvm）、Python 由 `.python-version` 固定（uv `.venv`）。

```bash
nvm use && uv sync && pnpm install   # 首次 clone / 新 worktree 各自装一遍

pnpm env:check     # 校验 node/python 版本与隔离位置，任一不符即非零退出
pnpm dev           # 本地开发
pnpm test          # 契约 + 确定性门 + 快照门 + 场景两态门
pnpm gate:docs     # 门 6：doc.md front-matter / fixtures 证据 / 相对链接
pnpm build         # 静态产物
pnpm verify        # 唯一阻塞入口 = test && gate:docs && build && gate:bundle
```

## 当前状态（master `269dfa8`，2026-11-13 实测）

| 项 | 值 |
|---|---|
| 页面 | **20 页**（4 组）；`pnpm verify` 门 6 汇总行 `门 6：20 页 … → 绿` |
| 测试 | **32 文件 / 689 条**，全绿 |
| 门 6 | `fixtures=29/29`、`sources=20/20`、`docs=20/20`、相对链接 2 条 / 违规 0 |
| 构建 | `✓ built in 676 ms` |
| 体积（gzip，报告制不阻塞） | 首屏 **161,936 B**（含入口 JS 157,459 + CSS 4,235 + html 242）；宿主 worker **55,073 B**；框架 chunk **318,687 B**；CodeMirror 在异步 chunk（503,933 B 原始 / 165,834 B gzip），**不进首屏** |

## 边界（写清楚，免得当成欠账）

- **20 页大纲已补齐**：16 个模式 + 页 17（工艺报价 ↔ 排产）+ 页 18–20（客诉分诊 / 采购寻源 / 设备报警处置，三个业务组合场景）。
- **不做严格 Playwright E2E**（用户裁定，自用项目）：门 3 用轻量静态版 12 条（读构建产物 + 字节级断言）。
- **门 4 沙箱只在 Node 侧验机制**（`node:worker_threads` 超时 / terminate / 恢复），浏览器侧无门。
- **明确不写的模式**见 catalog §5：agent 自改 prompt、多 agent 自由对话到收敛、只有真模型才看得出差别的模式。