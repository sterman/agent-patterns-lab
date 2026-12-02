# Agent Patterns Lab

> **Agent Patterns Lab** is a hands-on tutorial for the main agent design patterns: 20 interactive
> pages, one pattern per page, each with two editable implementations — **LangGraph** (the entry
> point into the LangChain ecosystem) and **Vercel AI SDK** — that run real framework code and
> stream what the agent actually did: messages → state → output.
>
> It is written for learners who prefer running code over slides. The default `mock` channel is
> deterministic, offline and free; the `live` channel calls a real model through the local
> `server/`. Site: Node 22 + pnpm. Scripts: Python 3.11 + uv.
>
> MIT licensed — see [LICENSE](LICENSE).

## 1. 这是什么，给谁用

把智能体的主要模式做成 **20 个可运行、可改代码的页面**：每页一个主题，左栏讲这个模式解决什么、
什么时候**不该**用，右栏把「消息 → 状态 → 输出」摊开，中间是可编辑的真实实现——改一行、点运行，
就能看见 agent 这一步到底做了什么。

给谁用：已经会写 Python / JS，想把「提示链 / 路由 / ReAct / RAG / 编排 / 人在环中」这些名字落到
具体代码上的学习者；以及想熟悉 LangGraph 与 Vercel AI SDK 两套栈的工程师。

## 2. 为什么值得看

- **真框架**：页面里跑的是 `@langchain/langgraph ^1.7.2` 与 `ai ^7.0.173`（`package.json`）的真实 API，
  不是伪代码或截图。
- **真模型 + 真数据**：`live` 档接真模型；检索、增量导入与几个业务组合页读的是真库里的数据集
  （4 页在 `src/registry.ts` 里声明了 `datasets`）。
- **免费的那一档先跑**：`mock` 档确定性回放、零模型外呼、离线可复现（`tests/mock-no-egress.test.ts`
  断言 mock 档 `fetch` 调用数 = 0，是断言不是承诺）；`live` 档才接真模型。

## 3. 20 页模式清单

页号 = `src/registry.ts` 里 `scenarios` 数组的顺序；分组 = 同一文件的 `section` 字段；
页 id = 同一文件的 `id` 字段（也是 `src/scenarios/<分类>/<页 id>/` 的目录名）。

**基础构建块（9 页）**

| # | 页 id | 页名 |
|---|---|---|
| 1 | `prompt-chaining` | 提示链 |
| 2 | `routing` | 路由 |
| 3 | `parallelization` | 并行化 |
| 5 | `evaluator-optimizer` | 评测-优化 |
| 6 | `react` | ReAct（工具循环） |
| 7 | `structured-output` | 结构化输出 |
| 8 | `memory` | 记忆（写/读） |
| 9 | `guardrails` | 护栏/守卫 |
| 10 | `hitl` | 人在环中（HITL） |

**组合与进阶（6 页）**

| # | 页 id | 页名 |
|---|---|---|
| 12 | `reflection` | 反思 |
| 13 | `self-consistency` | 自一致性 |
| 14 | `rag` | 检索增强生成（RAG） |
| 16 | `cost-budget` | 成本预算 |
| 17 | `complaint-triage` | 客诉分诊（客诉单 → 工艺变更） |
| 18 | `procurement-sourcing` | 采购寻源（三家询价 → 比价下单） |

**编排与协作（5 页）**

| # | 页 id | 页名 |
|---|---|---|
| 4 | `orchestrator-workers` | 编排-工作者（框架栏） |
| 11 | `supervisor` | 监督者（框架栏） |
| 15 | `durable-run` | 持久运行（框架栏） |
| 19 | `equipment-triage` | 设备报警处置（诊断 → 恢复 → 调度） |
| 20 | `loop-interop` | 跨 loop 交互（工艺报价 ↔ 排产） |

标「框架栏」的 3 页（4 / 11 / 15）在 `src/registry.ts` 里是 `runtime: 'framework'`，要注入框架运行时；
其余 17 页是手写编排。

## 4. 两栈对照

每页两种实现并存，同一个业务、两条控制流：

| | LangGraph 栈 | AI SDK 栈 |
|---|---|---|
| 依赖（`package.json`） | `@langchain/langgraph ^1.7.2`（实测 1.7.2） | `ai ^7.0.173`（实测 7.0.173） |
| 入口（相对页目录） | `stacks/langgraph/scenario.ts` | `stacks/ai-sdk/scenario.ts` |
| 它教什么 | 控制流交给图：`StateGraph` 的节点 / 边 / 条件边 / 可恢复点 | 生成调用交给 SDK：`generateText` + Language Model v4 适配层（`maxRetries: 0`，静默重试会毁掉「一次失败就停」的口径） |
| 本页默认 | — | **是**：20 页的 `defaultStack` 都是 `'ai-sdk'` |

- 页根 `scenario.ts` 是两栈**共享的业务核心**（零框架依赖，文案与提示词只有一份），两栈入口都
  `import` 它——换栈换的是控制流与模型调用路径，业务一个字不变。
- **LangChain 是怎么用上的**：本仓不直接依赖 `langchain` 包，也没有直接调用 LCEL 或 Agent 接口；
  LangChain 生态是**通过 LangGraph 使用**的。`pnpm ls @langchain/core @langchain/langgraph ai --depth=2`
  显示 `@langchain/core@1.3.5` 是 `@langchain/langgraph@1.7.2` 的 peer 依赖，仓库里唯一的
  `@langchain/*` 直接依赖就是 `@langchain/langgraph`。

## 5. 快速开始

```bash
nvm use          # 按 .nvmrc 切到 Node 22.23.1（未装则先 nvm install）
uv sync          # 建 .venv（CPython 3.11，见 .python-version），给分析脚本用；站点运行时没有 Python 依赖
pnpm install     # 装仓库内 node_modules
pnpm env:check   # 校验 node/python 版本与隔离位置，任何一条不符即非零退出
pnpm dev         # 起本地开发服务器
```

- `.venv` 与 `node_modules` 都按目录生成：每个 git worktree 要各自 `uv sync` + `pnpm install`，
  否则 `pnpm env:check` 会红（这是预期行为，不是 bug）。
- 数据相关页面还需要本机 Postgres：`pnpm db:init` → `pnpm seed` → `pnpm db:check`，
  库名 / 角色 / 体检口径见 [`docs/DATA-INIT.md`](docs/DATA-INIT.md)。

## 6. 两档运行：mock 与 live

走哪条通道由 `demo.config.json` 的 `provider` 决定。

- **`mock`（默认）**：确定性回放，不联网、不花钱，ok 态与失效态都可复现。
- **`live`**：接真模型，通道是**站点相对路径** → 本机后端 `server/`（`pnpm serve`）；凭据只在
  `server/env.mjs` 一处读 `.env` 的 `DASHSCOPE_*`，浏览器与构建产物里都没有 key。任一环节失败
  （无 key / 网络 / 非 2xx / 超时 / 应答不合形）都会**自动回落 mock**，并在 `note` 事件里留痕
  `llm-fallback:mock:<原因码>`——不白屏，也不静默假装成功。

## 7. 文档索引

| 文档 | 内容 |
|---|---|
| [`docs/pattern-catalog.md`](docs/pattern-catalog.md) | 大纲真源：模式清单、`fails_when` 受控词表、明确不写的模式（§5） |
| [`docs/acceptance-gates.md`](docs/acceptance-gates.md) | 门 1–7 的定义与验收口径，任何「通过」只按它判 |
| [`docs/DATA-INIT.md`](docs/DATA-INIT.md) | 数据层：库 / 表 / 视图 / 角色 / 种子 / 增量导入 / 体检 |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | 部署：systemd 单元、nginx、环境变量、自检与回滚 |
| [`docs/extension-points.md`](docs/extension-points.md) | 扩展点：会话 / 状态 / 安全守卫 12 个插入点的规格真源 |
| [`docs/PROJECT-HANDBOOK.md`](docs/PROJECT-HANDBOOK.md) | 维护者手册：界面分区、契约真源、门禁组成、体积与当前状态 |

## 8. 目录结构

| 路径 | 一句话 |
|---|---|
| `src/runtime` | 运行核心：事件 schema、runner、两个 worker（手写 / 框架）、mock 与消息域 |
| `src/scenarios` | 20 页场景：页根共享核心 + `stacks/langgraph|ai-sdk/` 两栈入口 + `doc.md` + fixtures |
| `src/components` | 界面分区组件：`AppShell` / `ScenarioTree` / `CodePane` / `ChatPane` / `MessagePane` / `RunPane` 等 |
| `src/registry.ts` | 20 页清单、每页两栈的源码与入口、`defaultStack`、`runtime`、数据集白名单 |
| `server` | 常驻 API 进程：检索 / 增量导入 / 真模型通道（凭据只在这里读） |
| `scripts` | 门禁与数据脚本：`verify-docs` / `bundle-report` / `check-env` / `db` / `seed` / `ingest` |
| `tests` | mock 档测试（`pnpm verify:fast`）与 live 烟测（`tests/live`） |
| `docs` | 上面第 7 节的文档真源 |
| `deploy` | 部署工件：systemd unit、nginx 配置、自检与安装脚本 |

## 9. 边界（写清楚，免得当成欠账）

- **不做严格 Playwright E2E**：门 3 是构建产物上的轻量静态门 12 条（`tests/gate3-lite.test.ts`）。
- **门 4 只在 Node 侧验机制**：worker 的超时 / terminate / 重建 + 五类判别器；不做内存上限、
  CPU 配额、fs/net 权限隔离，也没有浏览器侧 E2E。
- **live 档只覆盖 1 页 × 1 栈**（`base/react` × langgraph）：其余页面与栈型在 live 档没有断言。
- **明确不写的模式**见 [`docs/pattern-catalog.md`](docs/pattern-catalog.md) §5。
- **没有公网在线 demo**：可本地或局域网自托管，见 [`docs/DEPLOY.md`](docs/DEPLOY.md)。

## 10. License

代码与文档均以 **MIT** 许可证发布，全文见仓库根 [`LICENSE`](LICENSE)。