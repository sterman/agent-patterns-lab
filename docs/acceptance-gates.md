# 验收门（冻结版 v1）

本文件是所有"门"的唯一真源。门的定义变了要改这里，不许只在卡片/聊天里改。
口径：**一条门 = 一条会在 CI 里指名道姓跑红的测试**，没有断言的门不认。

## 0. 术语与度量口径（不写清就无法比较）

| 项 | 口径 |
|---|---|
| 首屏 gzip | `dist/index.html` + 入口 JS + 入口 CSS，gzip 后求和；**不**含懒加载 worker |
| worker gzip | 含 sucrase 的 worker chunk，单独计 |
| 覆盖对象 | `src/runtime/**` + `src/registry.ts`，行覆盖 ≥ 90%；场景默认代码不设覆盖指标 |
| 运行期依赖 | `package.json.dependencies`，**name 级白名单**（不是数量门） |

## 1. 门 1 · 事件契约不变量（每场景 ×6）

真源：`src/runtime/events.schema.json`（TS 类型、断言名均从它派生）
`schema:types-in-whitelist` / `schema:first-start-last-end` / `schema:terminated-by-enum` /
`schema:steps-under-max`（语义：事件总数 ≤ maxSteps + 2 条收尾）/ `schema:handoff-target-exists` /
`schema:tool-name-declared`

## 2. 门 2 · 快照（钉死，不许 `-u`）

`snapshot.update: 'none'` + `.snap` 入库；`snapshot:no-obsolete`。快照只证明"没变"，必须配门 1。

## 3. 门 3 · E2E（Playwright，需进仓库才算数）

4 条完整只在 `pipeline` + `supervisor`；其余页面只跑 `e2e:smoke-all-pages`。
`e2e:edit-changes-output` / `e2e:reset-restores-initial` / `e2e:syntax-error-no-whiteout` /
`e2e:timeout-then-recover`

**硬规则（v1 新增，根因条款）**：任何"变化型"断言必须断言**新值恰好等于期望值**；
禁止 `a !== b` 形式的断言。`runId` 使两轮事件天然不等，这类断言恒真。
人工在 Chrome 里跑过 ≠ 门，spec 不在仓库里就不签字。

## 4. 门 4 · 沙箱容错 5 类（必须进 CI，不能只靠手跑）

`sandbox:infinite-loop` / `sandbox:sync-block` / `sandbox:throws` / `sandbox:never-resolves` /
`sandbox:emit-flood`，每类验"超时 → terminate → 重建 → 页面可继续跑"。
当前仓库只覆盖 syntax-error 与 step-limit 两类。

## 5. 门 5 · 确定性（v1 修正）

`determinism:twice-equal-events` 现在跑不出 `Date.now()` 泄漏：两次执行落在同一毫秒，
结果天然相等（PM 实测：`t1794107920998` == `t1794107920998`，门绿而随机源在）。
修正：

- 两次执行之间**推进注入时钟**（`setSystemTime(T1)` / `setSystemTime(T2)`，T2 ≠ T1），再比事件流相等；
  这样读真实 `Date.now()` 的场景必然不等 → 红。
- `Math.random` 用固定 seed 的注入实现，同样两轮比对。
- ESLint `no-restricted-globals` 只作第一道提示；真门是上面的结果导向断言。

## 6. 门 6 · 文档（三档）

| 档 | 时机 | 内容 | 阻塞 |
|---|---|---|---|
| 离线 | PR | front-matter schema / `verified` ≤90 天 / license 机器来源 | 是 |
| 路径触发 | PR 改到 `doc.md` | 只跑改动文件里的源（≤4 URL） | 是 |
| 在线全量 | nightly | 40 源 | 否，红则开 issue + 该页写 `stale:` |

`license: unknown` **合法**，条件是同时有 `license_source: none-found`，页面该行标 ⚠️。
`stale:` 必须在页面顶部渲染横幅（学习者要看得见，不是只进 CI 日志）。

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

自主执行：切片推进、测试补齐、依赖白名单内加包、路由与页面骨架、文档源采集。
仍须找人确认：**对外发布/公开 URL**、**引入后端或数据库**、**任何超出白名单的运行期依赖**。