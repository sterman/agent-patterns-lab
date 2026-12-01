> **维护者手册**：本文件是 2026-12-01 从仓库根 `README.md` 原样迁移的维护者手册，正文未重写。
> 文中基线 sha 与实测数字**截至迁移时未重新核对**，判据一律以
> [`docs/acceptance-gates.md`](acceptance-gates.md) 为准；文中代码 span 里的路径默认相对仓库根。

# Agent Patterns Lab

> **真框架 + 真模型 + 真数据**的智能体模式教程：**20 页场景**（`docs/pattern-catalog.md` §1 的 10 个核心模式
> + §2 的 10 个组合/进阶页，其中页 17 是跨 loop 互操作、页 18–20 是三个业务组合场景），一页一个主题；
> 每页两份可编辑实现（LangChain + LangGraph / Vercel AI SDK），点「运行」跑的是真代码，
> 右栏把「消息 → 状态 → 输出」摊开，agent 到底做了什么看得见。

## 1. 一页里有什么

界面是**六个区域**（`data-region` 的闭集，见 `src/components/AppShell.vue`）加一条**技术栈选择器条**——
后者不是第七个区域：它没有 `data-region`，只负责切换当前栈。

| 区域（`data-region`） | 位置 | 内容 |
|---|---|---|
| `header` | 顶部 | 分组名 + 页名 + 状态 pill（`data-state` / `data-terminated-by` / `data-run-id`，`data-testid="runner-status"`） |
| `tree` | 左列 | 场景树：3 组共 20 页（基础构建块 9 · 组合与进阶 6 · 编排与协作 5）；窄屏收成抽屉 |
| `doc` | 右上 | 本页 `doc.md` 渲染（markdown-it）：这个模式解决什么、什么时候**不该**用、失效形态（`fails_when`）与可点开的失效演示 |
| `code` | 右下·左格 | CodeMirror 6 编辑器：初值 = 当前栈的入口文件，可改、可重置、可跑 ok 态与失效态 |
| `chat` | 右下·中格 | 对话视图：消息气泡，与右栏 message / 状态日志三向联动（点一条能追到具体那一步） |
| `state` | 右下·右格 | **状态面板**：一个区域、三段固定顺序（见下）；增量导入的抽屉也落在这个区域内 |

状态面板三段（同一区域，共用一条滚动轴——一段一条滚动条会分不清滚到哪了）：

1. **`message data`** —— 实际持久化的 message 数组，逐条一行（行首 `#seq`），可展开看完整 JSON；
2. **`state / 记忆 / 行为`** —— memory diff、检索命中、守卫、人审、备注；
3. **`输出`** —— 本轮运行结果：事件日志 + 成本比值 + 错误/违约横幅（`RunPane`）。

三条横竖分割线可拖拽，比例记在本地。

## 2. 两栈对照

**20 页 × 2 栈 = 40 份实现**，另有每页 **1 份两栈共享的业务核心**（页根 `scenario.ts`）。

| | LangGraph 栈 | AI SDK 栈 |
|---|---|---|
| 切换条上的名字 | `LangGraph` | `AI SDK` |
| 依赖（`package.json`） | `@langchain/langgraph ^1.7.2` | `ai ^7.0.173` |
| 入口（页目录内） | `stacks/langgraph/scenario.ts` | `stacks/ai-sdk/scenario.ts` |
| 它教什么 | 控制流交给图：`StateGraph` 的节点 / 边 / 条件边 / 可恢复点 | 生成调用交给 SDK：`generateText` + LanguageModel v4 适配层（`maxRetries: 0`——AI SDK 默认重试 2 次，静默重试会毁掉「一次失败就停」的口径） |
| 本页默认 | 否 | **是**（`src/registry.ts` 的 `defaultStack`） |

- **共享核心不搬进 `stacks/`**：页根 `scenario.ts` 是零框架依赖的单文件业务核心（文案、提示词、`emit` 都在这份里），
  两栈入口都 `import` 它。于是「换栈」换的是**控制流与模型调用路径**，业务一个字不变。
- 换栈 = 换代码区的文件表 + 清空上一轮结论；代码区容器的 `data-stack` 就是「真的换了内容」的可观察证据。
- 3 页在 `src/registry.ts` 里标 `runtime: 'framework'`（页 4 `orchestrator-workers` / 页 11 `supervisor` / 页 15 `durable-run`），
  门 6 汇总行的 `framework=3/3` 就是按这个集合扫出来的。

## 3. 运行两档（mock / live）

「运行」走哪条通道由 `demo.config.json` 的 `provider` 决定：

- **`mock`（默认）**：确定性回放，不联网、不花钱；ok / 失效两态都可复现。
- **`live`**：接真模型。通道是**站点相对路径** → 本机后端 `server/`（`pnpm serve`，默认 `127.0.0.1:8787`）；
  凭据只在 `server/env.mjs` 一处读（`.env` 的 `DASHSCOPE_*`），浏览器与构建产物里都没有 key。
  任一环节失败（无 key / 网络 / 非 2xx / 超时 / 应答不合形）**自动回落 mock**，并在 `note` 事件里留痕
  `llm-fallback:mock:<原因码>`——不白屏，也不静默假装成功。

## 4. 入门路径（从零）

```bash
nvm use            # 按 .nvmrc 切到 Node 22.23.1（未装则 nvm install）
uv sync            # 建 .venv（CPython 3.11.15，见 .python-version）
pnpm install       # 装 node_modules
pnpm env:check     # 校验 node/python 版本与隔离位置，任何一条不符即非零退出
pnpm db:init       # 建库/表/视图/角色（需要本机 Postgres 可达；细节见 docs/DATA-INIT.md）
pnpm dev           # 本地开发（vite）
```

- `.venv` 与 `node_modules` 都**按目录生成**：每个 git worktree 要各自 `uv sync` + `pnpm install`，
  否则 `pnpm env:check` 会红（这是预期行为，不是 bug）。
- 站点运行时**没有** Python 依赖，`.venv` 只给分析脚本用；新增 Python 依赖一律 `uv add`。
- `pnpm db:init` 需要本机 Postgres（默认 `127.0.0.1:5432`）；库名、角色、种子、体检命令见
  [`docs/DATA-INIT.md`](DATA-INIT.md) §8（`pnpm db:init` → `pnpm seed` → `pnpm db:check`）。

## 5. 运行门禁（两档，`pnpm` 脚本定义在 `package.json`）

| | `pnpm verify:fast` | `pnpm verify` |
|---|---|---|
| 组成 | `test:fast && gate:docs && build && gate:bundle` | `gate:docs && verify:fast && test:live` |
| 模型外呼 | **零**（`tests/mock-no-egress.test.ts` 断言 mock 档 `fetch` 调用数 = 0，是断言不是承诺） | 真模型（多跑 1 文件 / 1 条 live 烟测） |
| 外部依赖 | 无网络、无 key | 网络 + `server/` 能读到 `DASHSCOPE_*` |
| 干什么 | 契约 / 确定性 / 快照 / 场景两态 / 文档门 / 构建 / 体积报告 | 上面全部 + 真模型通道走通一次 |
| 实测（2026-11-23，本机 aston-ser6max，3 次绿跑取区间） | `Test Files 45 passed (45)` / `Tests 972 passed (972)`，门 6 绿，`✓ built in 0.91–1.12s`，**总耗时 43 / 46 / 44 s** | 同上 + `live: page=base/react stack=langgraph fetch_calls=1 ms=1708–1990 terminatedBy=completed`、`Tests 1 passed (1)`，**总耗时 34 / 32 / 76 s**（76 s 那次同机负载高峰） |
| 什么时候跑 | 每次改动的默认门（提交前、CI、无网环境） | 动模型通道 / provider / `server/` 之后，以及发布前 |

- **live 只覆盖 1 页 × 1 栈**（`base/react` × langgraph），不是 20 页保证；口径边界写死在
  [`docs/acceptance-gates.md`](acceptance-gates.md) §5.2。`verify` 里的 `test:live` 会自己起一份真后端，
  凭据由子进程从 `.env` 继承，测试不经手、不落日志。
- **已知抖动（会影响「一次就绿」的预期）**：2026-11-23 本机 11 次全量跑里 **5 次红**（约一半），红的永远是同一条用例——
  `tests/sandbox.test.ts` 的「连跑 3 轮五类故障」，`flood` 判别器在高并发负载下被抢成 `timeout`
  （同机 load average 20–36；该文件单跑 `Tests 10 passed (10)`，紧跟其后重跑全量即绿）。
  红跑的耗时反而更高（`verify:fast` 36–76 s），别把耗时当判据。同机并行跑多份 `verify` 最容易撞上。

## 6. 部署

生产落点、systemd 单元、nginx、环境变量、自检与回滚三步，全部在 [`docs/DEPLOY.md`](DEPLOY.md)
（工件在 `deploy/`，系统侧副本在 `/etc/` 下）。要点只有两条：

- **`dist/` 单独托管会失去 API**：站点是「静态产物 + 常驻 API 进程」两件套。把 `dist/` 交给纯静态宿主
  （或直接换 nginx `root`）时页面照常打开，但 `/api/*` 一律 `502 {"error":"backend-down"}`——
  检索、增量导入、真模型通道全在这条路径上。
- **降级到 mock 档的条件**：`demo.config.json` 的 `provider` 是 `mock`（默认值）时本来就不依赖后端；
  后端缺失 / unit 起不来 / live 任一环节失败时，页面自动回落 mock 并留 `llm-fallback:mock:<原因码>` 痕迹。
  降级是兜底不是默认，演练证据见 `docs/DEPLOY.md` §7.3 / §8.3。

## 7. 数据

数据层（库 / 表 / 视图 / 角色 / 种子 / 增量导入 / 体检）的唯一文档是 [`docs/DATA-INIT.md`](DATA-INIT.md)。
日常只需要知道三件事：

- **初始化**：`pnpm db:init`（建结构）→ `pnpm seed`（三集各 20 篇种子）→ `pnpm db:check`（只读 + 越权 + PII 体检）。
- **增量导入两种用法，同一段实现**（`docs/DATA-INIT.md` §6.1）：
  - 界面：状态面板区域里的导入抽屉，多选文件 + 任务列表（解析中 / 切块中 / 向量化中 / 已入库 / 失败）；
  - 脚本：`pnpm ingest <path...> [--dataset <名>] [--force]`（同一条链路的 CLI 包装，不复制逻辑）。
- **硬限制**（§6.2，缺一条就等于没有闸）：单文件 **≤ 10 MB**；单次 **≤ 3 个**文件；
  扩展名（`.pdf` / `.docx` / `.md` / `.txt`）× 内容 MIME **双白名单**（嗅探不符即拒，防伪装上传）；
  外加解析在独立子进程里跑、10 s 超时。

## 8. 契约真源（唯一真源，别另写一份）

| 真源 | 管什么 |
|---|---|
| `src/runtime/events.schema.json` | 事件类型闭集、必填字段、`MAX_STEPS`、`terminatedBy` 枚举 |
| `src/registry.ts` | 20 页清单、每页两栈的源码与入口、`defaultStack`、`runtime`、数据集白名单 |
| `docs/pattern-catalog.md` | 大纲真源：模式清单、`fails_when` 受控词表（15 条）、成本/延迟口径、`fail_kind` 三值 |
| `docs/acceptance-gates.md` | 门的定义与验收口径（门 1–7），任何「通过」只按它判 |
| `<页>/doc.md` front-matter | 每页的 `fails_when` / `fail_kind` / `injected_globals`，缺一个门 6 就红 |

## 9. 门文档变更摘要（2026-11-23 口径收口）

门 5 的真模型「两次运行等值」判据**已报废**，降级为 mock 档内等值（5 条 `determinism:*` 一条不删，
真模型侧改由单次完整性断言承担，见 `docs/acceptance-gates.md` §5.2）；门 2 快照仍是 **41 条**，
双栈另加两档各 20 条、只钉结构摘要不钉正文（§2）；门 2b 两态 **20 页全绿**、手写 17 + 框架 3（§2b）。
判据细节一律以该文件为准，这里不复述。

## 10. 当前状态（基线 master `1b5a6fe`，2026-11-23 实测）

| 项 | 值 | 出处 |
|---|---|---|
| 页面 | **20 页**，3 组（基础构建块 9 / 组合与进阶 6 / 编排与协作 5） | `src/registry.ts` 的 `section`；`pnpm verify:fast` 门 6 汇总行 `门 6：20 页 … → 绿` |
| 实现 | **40 份**（20 页 × 2 栈）+ 20 份共享核心 | `find src/scenarios -path '*stacks/*/scenario.ts'` → 20 + 20 |
| 测试 | **45 文件 / 972 条**全绿（mock 档）；live 档 **1 文件 / 1 条** | `pnpm verify:fast`、`pnpm verify` 实跑 |
| 快照 | `snapshot.test.ts.snap` **41 条**；`dual-stack-pages` / `batch2-pages` 各 **20 条** | `tests/__snapshots__/` |
| 门 6 | `fixtures=29/29`、`sources=20/20`（离线）、`docs=20/20`、`framework=3/3（langgraph 1.7.2）`、相对链接 2 条 / 违规 0 | `pnpm verify:fast` 汇总行 |
| 构建 | `✓ built in 0.91–1.12s`（五次绿跑；同机负载高峰那次 4.02 s）；`gate:bundle` report-only、不参与退出码 | `pnpm verify:fast` 输出 |
| 体积（gzip） | 首屏 **191,615 B**（187.12 KiB）= html 243 + 入口 JS 186,674 + CSS 4,698；worker **59,189 B**；框架 chunk **471,415 B** | `pnpm gate:bundle` 输出（三条报告制，不设上限） |
| 门禁耗时 | `verify:fast` **43 / 46 / 44 s**、`verify` **34 / 32 / 76 s**（各 3 次绿跑，后者含 live）；另有 5 次红跑落在 §5 的抖动条 | 本次计时实跑 |

## 11. 边界（写清楚，免得当成欠账）

- **不做严格 Playwright E2E**（自用项目）：门 3 是构建产物上的轻量静态门 12 条（`tests/gate3-lite.test.ts`）。
- **门 4 只在 Node 侧验机制**：`node:worker_threads` 的超时 / terminate / 重建 + 五类判别器，最小实现 5/5；
  不做内存上限、CPU 配额、fs/net 权限隔离，也没有浏览器侧 E2E（`docs/acceptance-gates.md` §4.3）。
- **真模型侧只有 1 页 × 1 栈的烟测**：其余页面与栈型在 live 档没有任何断言（§5.2）。
- **明确不写的模式**见 `docs/pattern-catalog.md` §5：agent 自改 prompt、多 agent 自由对话到收敛、
  只有真模型才看得出差别的模式。