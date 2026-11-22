# CLAUDE.md

本文件是**给 Claude Code 的项目级静态规范**（与 `AGENTS.md` 等价：Claude 只读本文件，Codex 只读 `AGENTS.md`；
两份内容必须同步改）。门的定义与验收口径在 `docs/acceptance-gates.md`（唯一真源），这里不复述规则。

每次任务的具体目标 / 范围 / 契约 / 验收写在 `.handoff/task.md`——**开始前先读它，只做它写的事**。

## 1. 项目是什么

「智能体模式教程」站点：Vue 3 + Vite + TypeScript，20 个页面各含 `langgraph` / `ai-sdk` 双栈示例，
课程正文在 `doc.md`，事件流与消息视图由 `src/runtime/**` 驱动。

## 2. 环境（强制：项目级隔离，不靠机器默认值）

| 运行时 | 管理器 | 固定文件 | 隔离位置 |
|---|---|---|---|
| Node | nvm | `.nvmrc` → 22.23.1 | `node_modules/`（pnpm，仓库内） |
| Python | uv | `.python-version` → 3.11 | `.venv/`（仓库根） |

```bash
nvm use            # 未安装则 nvm install
uv sync            # 建 .venv
pnpm install       # 仓库内 node_modules
pnpm env:check     # 四件事全验：node 版本/来源、python 版本/sys.prefix
```

**每个 git worktree 要各自 `uv sync` + `pnpm install`**：`.venv` 与 `node_modules` 按目录生成、不共享。
缺装依赖时门 3 一类 spawn 子进程的用例会报 `Cannot find module '…/node_modules/vite/bin/vite.js'`——
看着像代码坏了，其实是没装依赖。pnpm 11 不跑 `preinstall`，环境检查是显式命令，不是隐式钩子。

## 3. 命令

```bash
pnpm dev           # vite 开发服务器
pnpm test          # vitest run（= test:fast，已排除 tests/live/**）
pnpm test:fast     # vitest run --exclude 'tests/live/**'（mock 档，零模型外呼）
pnpm test:live     # vitest run --config vitest.live.config.ts --bail=1（真模型烟测，1 页 1 栈）
pnpm gate:docs     # 门 6：文档 frontmatter / 链接 / 措辞
pnpm build         # 生产构建
pnpm gate:bundle   # 门 7：体积报告（report-only）
pnpm verify:fast   # test:fast && gate:docs && build && gate:bundle —— mock 档，零外呼（由 tests/mock-no-egress.test.ts 断言）
pnpm verify        # gate:docs && verify:fast && test:live —— 唯一阻塞入口（2026-11-23 起分两档）
```

## 4. 禁区（违反即退回，不接受解释）

- `docs/acceptance-gates.md`、`docs/pattern-catalog.md` 是规格真源：**只能按门的条款改**，不许顺手重写、不许改判据去迁就实现。
- `src/scenarios/**/doc.md` 是课程正文（教学内容）：除 task.md 明确点名，**一个字都不改**。
- `src/runtime/events.schema.json`、`MAX_STEPS`、`terminatedBy` 取值：改它们等于改教学契约，需 PM 裁定。
- 测试期望（`tests/**` 的断言与会话闭集）：**不许为了让测试变绿而放宽**；判据过期与否由 PM 判。
- 不许 `pip install` 到系统环境；新 Python 依赖一律 `uv add`（写 `pyproject.toml` + `uv.lock`）。
- 不许改 `.nvmrc` / `.python-version` / `package.json` 的 scripts 去绕开门禁。

## 5. Git 规则

- **不 push、不 merge、不 rebase、不切分支**：你在自己的 worktree 里改完即止，合并由 PM 做。
- 一个提交只做一件事；提交信息用英文（`type(scope): summary`）。
- 不留调试残留：临时脚本、日志、`.handoff/` 都不进版本库（`.handoff/` 已在 `.gitignore`）。
- 改动面必须等于 task.md 的 Scope；越界改动要在报告里显式申报，否则按违规处理。

## 6. 交接协议（文件总线）

- **输入**：`.handoff/task.md`（Goal / Scope / Contracts / Acceptance 四要素，缺一不派）。
- **输出**：把结项报告写入 `.handoff/report.md`，**只准四段**：① 交付状态（SUCCESS/FAILED）② 变更文件清单（路径 + 一句话）③ 自测命令与原始结果摘要（失败只留最后 15 行）④ 遗留风险与假设。
- 终端只回 `DONE`，不贴源码、不贴完整日志。
- 报告里的「自测结果」必须是**你亲手跑出来的原始输出**，不许转述、不许推算。
- 允许派子代理做**只读**探查（检索、读文件、跑单条测试）；**所有 Edit/Write 与 git 操作必须由主会话串行执行**，
  报告里要注明第一层证据是哪一层跑出来的。

## 7. 代码分析工具（本机已装，用户级，不进仓库依赖）

```bash
CG="node $HOME/.hermes/mcp-installs/codegraph/node_modules/@colbymchenry/codegraph/npm-shim.js"
$CG index .                                  # 首次 / 大改后
env -u PYTHONPATH semble search "<问题>" . -k 5
env -u PYTHONPATH graphify query "<问题>"
```

陷阱：PATH 上的 `codegraph`（PyPI 1.2.0）只解析 `*.py`，对本仓产出 0 节点的空图——必须走上面的 npm CLI；
`semble` / `graphify` 必须 `env -u PYTHONPATH`；索引是 gitignored 的本机产物，worktree 间不共享。