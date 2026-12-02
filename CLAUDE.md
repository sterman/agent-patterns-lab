# CLAUDE.md

本文件是**给 Claude Code 的项目级静态规范**（与 `AGENTS.md` 等价：Claude 只读本文件，Codex 只读 `AGENTS.md`；
两份内容必须同步改）。门的定义与验收口径在 `docs/acceptance-gates.md`（唯一真源），这里不复述规则。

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
缺装依赖时 spawn 子进程的门（如门 3）会报 `Cannot find module '…/node_modules/vite/bin/vite.js'`——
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
- `src/scenarios/**/doc.md` 是课程正文（教学内容）：除任务说明明确点名，**一个字都不改**。
- `src/runtime/events.schema.json`、`MAX_STEPS`、`terminatedBy` 取值：改它们等于改教学契约，须先在规格文档里裁定并写明理由。
- 测试期望（`tests/**` 的断言与会话闭集）：**不许为了让测试变绿而放宽**；判据是否过期按 `docs/acceptance-gates.md` 判。
- 不许 `pip install` 到系统环境；新 Python 依赖一律 `uv add`（写 `pyproject.toml` + `uv.lock`）。
- 不许改 `.nvmrc` / `.python-version` / `package.json` 的 scripts 去绕开门禁。

## 5. Git 与发布

- 一个提交只做一件事；提交信息用英文（`type(scope): summary`）。
- 改动面必须等于任务的范围；越界改动要在提交说明里显式申报，否则按违规处理。
- 避免调试残留：临时脚本、抓包日志、一次性还原补丁都不进版本库。
- 发布顺序固定：`pnpm verify:fast` 绿 → 提交 → 一条 `git push origin master` 双推 gitee + GitHub →
  `bash scripts/sync-check.sh` 三处 sha 一致才算发布完成（详见 `AGENTS.md` §4；禁止 `--force`）。

## 6. 代码分析工具（可选，不进仓库依赖）

符号索引与语义检索是使用者本机的事：产物（`.codegraph/`、`graphify-out/`）已 gitignore、可再生；
工具装用户级，**不要**加进 `package.json`。索引在 worktree 之间不共享，各建各的或直接查主仓。

## 7. 本机团队环境（不在版本库）

若你在本机的团队开发环境里工作，另见 `.team/PROJECT-CONVENTIONS.md`——那是**本机约定**，
已 gitignore，不进仓库、不入远端。文件不存在时说明你不在该环境里，按本文件其余条款工作即可。