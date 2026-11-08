# 验收门（冻结版 v2）

本文件是所有"门"的唯一真源。门的定义变了要改这里，不许只在卡片/聊天里改。
口径：**一条门 = 一条会在 CI 里指名道姓跑红的测试**，没有断言的门不认。
**列在本文件里的门必须标"已实现/未实现"** —— v1 把未实现的门列成冻结项，文件本身就成了假证据，v2 起改掉。

## 0. 术语与度量口径（不写清就无法比较）

| 项 | 口径 |
|---|---|
| 首屏 gzip | `dist/index.html` + 入口 JS + 入口 CSS，gzip 后求和；**不**含懒加载 worker |
| worker gzip | 含 sucrase 的 worker chunk，单独计 |
| 覆盖对象 | `src/runtime/**` + `src/registry.ts`，行覆盖 ≥ 90%；场景默认代码不设覆盖指标 |
| 运行期依赖 | `package.json.dependencies`，**name 级白名单**（不是数量门） |
| 沙箱宿主 | node `worker_threads` 宿主 = CI 主门；真浏览器宿主 = 对拍用（见 §4） |

## 1. 门 1 · 事件契约不变量

真源：`src/runtime/events.schema.json`（TS 类型、断言名均从它派生）。每场景跑全组。

| 断言 | 实现状态（v2 实测核对） |
|---|---|
| `schema:types-in-whitelist` | ✅ 已实现 |
| `schema:first-start-last-end` | ✅ 已实现（head + tail 两条） |
| `schema:terminated-by-enum` | ✅ 已实现 |
| `schema:steps-under-max` | ⚠️ **复述断言**：`validate` 比对的是常量 `MAX_STEPS`，而 `execute.emit` 已在 limit 处抛错 → 永不可能是唯一红点。保留但**不计入门数**，除非改成比对 trace 里的实际 limit |
| `schema:handoff-target-exists` | ⚠️ **未生效**：调用方传 `[]`，任何带 handoff 的页面一落地就红。前置依赖 = `scenario.ts` 必须声明 `agents[]` |
| `schema:tool-name-declared` | ❌ **未实现**（`schema.ts` 无此逻辑）。前置依赖 = `scenario.ts` 声明 `tools[]` |

结论：门 1 当前实际 **3/6**。补 `agents[]`/`tools[]` 声明字段是切片 2 的硬前置。

## 2. 门 2 · 快照（钉死，不许 `-u`）

`snapshot.update: 'none'` + `.snap` 入库；`snapshot:no-obsolete`。快照只证明"没变"，必须配门 1。

## 2b. 门 2b · 场景 fixture marker（v2 新增）

`scenario:fixture-marker.<id>`：每页测试断言**该页 fixture 的专属 marker 出现在事件流里**。

无这条则 20 页全是同一种绿：全局 mock 的兜底分支 `回应：<前20字>` 永远非空，
关键词没撞上也能通过 `terminatedBy==='completed' + validate 空`。
配套契约：`createMockContext(emit, { llm })`，场景自带 fixture 表，全局 stub 只兜底。
**必须在写第 3 页之前落地**（晚了要改 20 个文件），排在 CodeMirror 之前。

## 3. 门 3 · E2E（Playwright，需进仓库才算数）

4 条完整只在 `pipeline` + `supervisor`；其余页面只跑 `e2e:smoke-all-pages`。
`e2e:edit-changes-output` / `e2e:reset-restores-initial` / `e2e:syntax-error-no-whiteout` /
`e2e:timeout-then-recover`

**硬规则（v1，根因条款）**：任何"变化型"断言必须断言**新值恰好等于期望值**；
禁止 `a !== b` 形式的断言。`runId` 使两轮事件天然不等，这类断言恒真。
人工在 Chrome 里跑过 ≠ 门，spec 不在仓库里就不签字。

## 4. 门 4 · 沙箱容错 5 类

`sandbox:infinite-loop` / `sandbox:sync-block` / `sandbox:throws` / `sandbox:never-resolves` /
`sandbox:emit-flood`，每类验"超时 → terminate → 重建 → 可继续跑"。

**v2 宿主决策（PM 裁定）**：双宿主，但只对拍一条。

- **CI 主门**：node `worker_threads` 宿主，5 类全跑（快、可复现）。
- **对拍**：Playwright 只跑 **1 条** —— 同一死循环场景在 node 宿主与真浏览器宿主都必须
  `terminated/timeout` 且能重建后再跑一次。理由：5 类故障的语义与宿主无关，跑 5 遍浏览器是重复付费；
  真正的风险是两端语义漂移，一条对拍足以抓住。
- **约束**：worker 侧不写业务逻辑，只做消息桥（`core.ts` 两端共用）；否则一条对拍覆盖不了漂移。
- 成本：+1 人日（node host 0.5 + 对拍 0.5）。
- 现状：仓库里 **0/5** 进 CI。`for(;;){}` 在 node 侧直接挂死进程（vitest 超时不触发，需 `timeout` 杀掉，exit 124）。

## 5. 门 5 · 确定性（v2 重写，v1 表述作废）

**v1 的错误**：把"某次跑绿"写成"抓不到随机源"。实测两侧都成立 ——
同一份代码 PM 得绿（同毫秒）、QA 得红（跨毫秒），所以这是**非确定门：检出率依赖耗时**，
它既不能证明干净也不能证明脏。**v1 给"推进注入时钟"的修法也不成立**：
`core.ts` 用 `new AsyncFunction('exports', js)` 执行，用户代码拿到的是真全局，
`ctx.clock` 不在其作用域内，注入的时钟一次都不会被读到（E3：`core.ts:29-33`）。

**v2 修法（已跑通三态）**：把 `Date`/`Math` 当 AsyncFunction 的**形参遮蔽**：

```
new AsyncFunction('exports', 'Date', 'Math', js)(exp, fakeDate(T), seededMath(seed))
```

`execute()` 签名加 `{ now, seed }`。三态实测：遮蔽后 `t1000` vs `t999999` 确定性红（与耗时无关）；
干净代码（含 `await ctx.llm(...)`）在 T1≠T2 下两轮相等（无假阳性）；`Math.random` 同 seed 两轮相等。

**代价（必须显式承担）**：20 页用户代码里的 `Date`/`Math` 是注入物而非真全局，属语义变更。
每页 `doc.md` 必须写明被遮蔽的全局（front-matter `injected_globals:` 字段），
否则学习者以为在写真实 TS。实现细节不许留在暗处。

`vi.setSystemTime` 只在 node 侧生效、浏览器 worker 无 → 若采用必须在门定义里写"本门只保 node 侧"。
ESLint `no-restricted-globals` 只作第一道提示，真门是上面的结果导向断言。

## 6. 门 6 · 文档（三档）

| 档 | 时机 | 内容 | 阻塞 |
|---|---|---|---|
| 离线 | PR | front-matter schema / `verified` ≤90 天 / license 机器来源 | 是 |
| 路径触发 | PR 改到 `doc.md` | 只跑改动文件里的源（≤4 URL） | 是 |
| 在线全量 | nightly | 40 源 | 否，红则开 issue + 该页写 `stale:` |

`license: unknown` **合法**，条件是同时有 `license_source: none-found`，页面该行标 ⚠️。
`stale:` 必须在页面顶部渲染横幅（学习者要看得见，不是只进 CI 日志）。

**v2 新增必填字段（把内容规矩变成可机检的门）**：

| 字段 | 要求 | 违反后果 |
|---|---|---|
| `fails_when:` | ≥1 条，写清该模式在什么条件下失效 | `docs:frontmatter-schema` 红 |
| `injected_globals:` | 列出被遮蔽的全局（如 `Date, Math`） | 同上 |
| `cost_measured:` | `true` / `false`；`false` 时页面禁止出现具体成本倍数 | 同上 |

`reflection` / `evaluator-optimizer` 两页的 `fails_when` 必须覆盖
"裁判与被评者同源 + 无外部可验证信号时，改稿常是变差"，并以有外部信号 vs 无外部信号两版对照呈现。

## 7. 门 7 · 范围守卫（v1 修正）

- `scope:deps-allowlist`：`dependencies` 必须是白名单**集合**（当前 `vue`, `sucrase`；
  计划新增 `vue-router`、`codemirror` 及其扩展、`marked`）。加包 = 改本文件 = PM 签。
  不用计数门（换一个包数字不变，约束已破）。
- `scope:no-server-runtime`：禁的是**运行期依赖与产物**（`dependencies` 出现 server/DB 驱动、
  `dist/` 出现 server 入口）。dev 中间件允许存在，白名单路径只有 `vite.config.ts`。
- `bundle:first-load-gzip`：**150 KB hard**（实测基线 28.5 KB，5× 余量）；
  `bundle:worker-gzip` ≤ **60 KB**（实测 46.5 KB，为 sucrase 增长留 30%）。
  20 页补齐后复测，按实测值上浮余量重钉，改数须改本文件。

## 8. 授权边界（/yolo 的边界）

自主执行：切片推进、测试补齐、依赖白名单内加包、路由与页面骨架、文档源采集、`docs/` 下的设计文档。
仍须找人确认：**对外发布/公开 URL**、**引入后端或数据库**、**任何超出白名单的运行期依赖**。

## 9. 变更记录

| 版本 | 变更 | 依据 |
|---|---|---|
| v1 | 首次冻结 7 组门 | 讨论线裁定 |
| v2 | 门 1 加实现状态栏（3/6）；新增门 2b fixture marker；门 4 定双宿主+单对拍；门 5 重写（非确定门 + 形参遮蔽）；门 6 加 `fails_when`/`injected_globals`/`cost_measured` 三个可机检字段 | QA 的 E2 三态实验 + PM 的 E3 复核（`core.ts:29-33`、`schema.ts` 缺 `tool-name-declared`、`mock.ts` 兜底分支） |