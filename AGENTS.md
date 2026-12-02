# AGENTS.md

本仓库是「智能体模式教程」站点（Vue 3 + Vite + TS）。本文件只写**代理必须遵守的环境与工具约定**；
门的定义与验收口径在 `docs/acceptance-gates.md`（唯一真源），不要在这里复述规则。

## 1. 环境（强制：独立虚拟环境 + 版本管理器）

两套运行时都用**项目级隔离环境**，版本由仓库文件固定，不靠机器默认值。

| 运行时 | 管理器 | 固定文件 | 实际版本 | 隔离位置 |
|---|---|---|---|---|
| Node | **nvm** | `.nvmrc` → `22.23.1` | v22.23.1 | `node_modules/`（pnpm，仓库内） |
| Python | **uv** | `.python-version` → `3.11` | CPython 3.11.15 | `.venv/`（仓库根，`sys.prefix` 即 `.venv`） |

**初始化顺序**（首次 clone / 换机 / 新 worktree）：

```bash
nvm use                # 按 .nvmrc 切 node；未安装则 nvm install
uv sync                # 建 .venv（3.11）+ 依 uv.lock 落依赖
pnpm install           # 仓库内 node_modules
```

**校验**（任何一条不满足即非零退出，并打印修复命令）：

```bash
pnpm env:check
```

它会同时验四件事：node 版本 = `.nvmrc`、node 二进制确实来自 `~/.nvm/versions/node/…`、
python 版本 = `.python-version`、python 的 `sys.prefix` 确实是本仓库 `.venv`。

> 已知事实（别指望自动拦截）：pnpm 11 **不执行** `preinstall` 一类生命周期脚本，
> `.npmrc` 的 `engine-strict` 对 pnpm 也不生效（实测两者皆无效，故未保留）。
> 因此环境检查是**显式命令** `pnpm env:check`，不是隐式钩子——动 `package.json`/`pnpm-lock.yaml`
> 之前先跑一次。

**每个 git worktree 要各自 `uv sync` 和 `pnpm install`**：`.venv` 与 `node_modules` 都按目录生成，不随分支共享。
在 `.worktrees/<task>` 里直接跑 `pnpm env:check` 会红（缺 `.venv`）——这是预期行为，不是 bug；
不跑 `pnpm install --prefer-offline` 则门 3 这类 spawn 子进程的用例会报
`Cannot find module '…/node_modules/vite/bin/vite.js'`（已踩两次），看着像代码坏了，其实是缺装依赖。

Python 侧说明：站点运行时**没有** Python 依赖，`.venv` 用于分析工具与脚本；
新增 Python 依赖一律 `uv add <pkg>`（写进 `pyproject.toml` + `uv.lock`），禁止 `pip install` 到系统环境。

## 2. 代码分析工具（可选，不进仓库依赖）

符号索引与语义检索是**使用者本机的事**，不属于仓库交付物：

- 索引产物一律 gitignore（`.codegraph/`、`graphify-out/`），可再生；
- 工具装用户级（npm / uv / uv-tool），**不要**加进 `package.json`；
- 工具与 PATH 的坑（同名包解析 `*.py`、`PYTHONPATH` 串味等）按各工具自己的文档处理；
- 索引在 worktree 之间不共享：在哪棵树里查就为哪棵树建索引，或直接查主仓。

本机团队环境里的具体工具安装与调用命令，见 §5 指向的文件。

## 3. 门禁与验证

```bash
pnpm env:check    # 环境
pnpm verify:fast  # test:fast && gate:docs && build && gate:bundle（mock 档，零模型外呼）
pnpm verify       # gate:docs && verify:fast && test:live（唯一阻塞入口，两档，见 acceptance-gates §6.0）
```

- 门 6 报告必须连 `now=` 一起引用（`--now-today` 按真实日期判过期）；
- `docs/acceptance-gates.md`、`docs/pattern-catalog.md` 是规格真源，**只能按门的条款改**，不许顺手重写；
- 测试基线口径以 `pnpm test` 在主树（`.worktrees/**` 已排除）的输出为准。

## 4. 发布与镜像（硬规则）

- 本仓 `origin` = gitee（`sterman/my-agent-patterns-lab`），另有 `github` 远端；`origin` 已配两个 `pushurl`，**一条 `git push origin master` 即双推**，不分成两条推。
- 每轮推送后跑 `bash scripts/sync-check.sh`：本地 HEAD / gitee / GitHub 三处 sha 一致才算发布完成。
- 不一致先 `git ls-remote` 查哪边落后，补齐后重跑；**禁止 `--force`** 与任何历史改写式修复。
- 顺序固定：`pnpm verify:fast` 绿 → 提交 → 双推 → `sync-check`；门禁与发布是两件事，缺一不算交付。

## 5. 本机团队环境（不在版本库）

若你在本机的团队环境里工作（看板卡片、闲时窗口、本机工具安装路径等），
另见 `.team/PROJECT-CONVENTIONS.md`——那是**本机约定**，已 gitignore，不进仓库、不入远端。
文件不存在时说明你不在该环境里，按本文件其余条款工作即可。