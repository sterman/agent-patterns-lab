# 验收门（冻结版 v4）

本文件是所有"门"的唯一真源。门的定义变了要改这里，不许只在卡片/聊天里改。
口径：**一条门 = 一条会在 CI 里指名道姓跑红的测试**，没有断言的门不认。
列出未实现的门必须标状态 —— v1 把未实现的门列成冻结项，文件自己就成了假证据。

## 0. 术语与度量口径

| 项 | 口径 |
|---|---|
| 首屏 gzip | `dist/index.html` + 入口 JS + 入口 CSS，gzip 后求和；**不**含懒加载 worker |
| worker gzip | 含 sucrase 的 worker chunk，单独计 |
| 覆盖对象 | `src/runtime/**` + `src/registry.ts`，行覆盖 ≥ 90%；场景默认代码不设覆盖指标 |
| 运行期依赖 | `package.json.dependencies`，**name 级白名单** |
| 宿主（host） | 不是某个具体实现，是一组契约（见 §4.1）。**门绑契约，不绑实现** |

### 0.1 落地盘点（v4 实跑核对，勿以"全绿"代替）

| 组 | 状态 |
|---|---|
| 门 1 | 5 条契约断言 + `limit-override-rejected` + `no-maxsteps-in-source`；场景覆盖 **1/20** |
| 门 2 快照 | **0**（无 `.snap`、无 `vitest.config.ts`） |
| 门 2b | 已落地（ok/fail 两态、精确值、契约干净、无兜底文案）；**1/20 页** |
| 门 3 E2E | **0**（无 `e2e/`） |
| 门 4 沙箱 | **0/5** |
| 门 5 差分门 | 已落地（含 `no-error-exit`） |
| 门 6 文档 | **0**（校验脚本仍未建） |
| 门 7 范围 | **0** |
| 测试基线 | `pnpm test` 21/21，3 文件，551 ms；首屏 29.75 KB / worker 47.15 KB gz |

## 1. 门 1 · 事件契约不变量

真源 `src/runtime/events.schema.json`。

| 断言 | 状态 |
|---|---|
| `schema:types-in-whitelist` | ✅ |
| `schema:first-start-last-end` | ✅（head + tail） |
| `schema:terminated-by-enum` | ✅ |
| `schema:handoff-target-exists` | ✅（`declared.agents` 通道；未声明即视为无可用目标） |
| `schema:tool-name-declared` | ✅，页面 banner 可见 |
| `schema:limit-override-rejected` | ✅ **API 契约**：`validate` 拿到与 `MAX_STEPS` 不同的 `trace.limit` 即红。**承认它测的是"调用方不能传非默认上限"，不是"某页改上限"** |
| `scenario:no-maxsteps-in-source` | ✅ **页面级静态门**：扫 `src/scenarios/**`（排除 `fixtures.ts`）出现标识符 `maxSteps` 即红。正则足够——页面代码拿不到 `execute` 的 opts，`opts['maxSteps']` 这种写法在页面里不可达，不升 AST |
| `schema:steps-under-max` | ⚠️ 降级为一致性检查，不计入门数（`emit` 已在 limit 处抛错，它只可能红在 validate 与 core 用了不同 limit） |

**v4 补强（TM 的静态门有个静默失效口）**：扫描必须**绑定 registry**，不是只断言 `> 0`。
`expect(files.length).toBe(scenarios.length)` —— 否则哪天场景代码挪进 `.vue` 或排除规则蔓延，
扫到的文件趋近于零，门照样绿。这是"自证扫了 N 个文件"的正解：**N 由被保护对象决定，不由扫描器自己报**。

## 2. 门 2 · 快照（钉死，不许 `-u`）

`snapshot.update: 'none'` + `.snap` 入库；`snapshot:no-obsolete`。快照只证明"没变"，必须配门 1。

**跨机器常量归本门管**：`performance.timeOrigin`、`process.pid`、`navigator.*` 在进程内稳定，
差分门永远看不见，只有换机器跑同一份 `.snap` 才会红。
**前提是该值被 emit 进事件流** —— 没被 emit 的没人知道，残余风险记在这里，不假装解决。

## 2b. 门 2b · 场景 fixture 两态

`scenario:fixture-marker.<id>.ok` / `.fail.<tag>`

- **ok 态**：本页 ok marker 出现 + `terminatedBy === 'completed'`。
- **fail 态**：`terminatedBy === '<该 fail fixture 确定的那个值>'`（**精确值**，禁 `!= completed`）+ 本页 fail marker。
- **两态共同**：`validate(trace, trace.declared)` 为空（坏得对也是契约的一部分）、
  无兜底事件 `fallback:used`、事件里不得出现 `cost_measured === true`（mock 阶段）。

**fail 态的语义前提（v4 新增，来自 catalog §8）**：`doc.md` 必须声明 `fail_kind`：

| `fail_kind` | 含义 | 断言期望 |
|---|---|---|
| `mechanism` | 输入与任务都合法，失败来自"模式不适配任务"（链无校验点→错误被放大、supervisor 重复分派） | fail 态必须能看到**错误被传递的证据**（如 `guard.block{rule:'checkpoint-failed'}`），不能只是空输出 |
| `model-uncertainty` | 该模式的核心失效本就是模型侧不确定性（self-consistency 采样、ReAct 可疑工具返回） | `doc.md` 必须明写"本页演示模型不确定性，不是模式误用"，且只允许这一类页面使用 |

默认 `mechanism`。**"模型返回空串"不是机制的失效**——它教的是写 try-catch，不是"什么任务不该用链"。

**范围上限**：每页 `fails_when` 标签 ≤3 个，fail fixture 数 = 标签数。

## 3. 门 3 · E2E（Playwright，进仓库才算数）

4 条完整只在 `pipeline` + `supervisor`；其余只跑 `e2e:smoke-all-pages`。
`e2e:edit-changes-output` / `e2e:reset-restores-initial` / `e2e:syntax-error-no-whiteout` /
`e2e:timeout-then-recover`，外加 v4 新增：

- `e2e:run-fail-button`：`[data-testid="run-fail"]` 点击后必须出现该页 fail marker 与精确 `data-state`，
  且**跑完还能回到 ok 态**（否则"看它怎么坏"会把页面弄坏）。
- `e2e:cost-render-matches-events`：页面显示的字符比（DOM 文本）必须等于由事件流 `costRatio(events)` 重算的值。
  单测只证明函数对；**页面显示对不对，只有这条能证明**。

**硬规则**：任何"变化型"断言必须断言**新值恰好等于期望值**；禁止 `a !== b`。人工在 Chrome 里跑过 ≠ 门。

## 4. 门 4 · 沙箱容错 5 类

### 4.1 宿主契约（v4 改写：门绑契约，不绑实现）

任何宿主（node `worker_threads` / 浏览器 Worker / 未来的其它）必须提供：

`run(code, {now, seed, timeoutMs}) → {terminate(), rebuild()}`，且满足：

| # | 契约 |
|---|---|
| C1 | `timeoutMs` 到期后 `terminatedBy === 'timeout'`，且宿主进程/线程仍可用 |
| C2 | `terminate()` 可打断同步阻塞（不是只能打断 await） |
| C3 | `rebuild()` 之后同一个页面能再跑一次并回到 `completed` |
| C4 | 跨 run 不共享状态（前一轮写的内存/变量下一轮读不到） |

5 类故障（`sandbox:infinite-loop` / `sync-block` / `throws` / `never-resolves` / `emit-flood`）在**任一**宿主上跑，都按 C1–C4 断言。

**当前裁决**：CI 主门用 node `worker_threads` 宿主跑 5 类；真浏览器宿主只跑 1 条对拍（同一死循环两端都 `timeout` 且能重建）。
worker 侧不写业务逻辑，只做消息桥（`core.ts` 两端共用）。成本 +1 人日。**现状 0/5。**

若架构改成服务端执行：**不需要重写本节**，只需新增一个满足 C1–C4 的宿主实现 + §7 的条件门生效。

## 5. 门 5 · 两次运行等值（差分门）

**名称即边界**：证明"两次运行等值"，不是"确定性"。

### 5.1 注入契约（v4 改写）

宿主必须注入 `{now, seed}`，且**遮蔽窗口覆盖模块求值段与调用段**（只包求值，
`globalThis.Date` 在真正执行时已恢复成真钟——实测踩出来的坑）。

| 已覆盖 | 手段 | 结果 |
|---|---|---|
| `Date.now` / `new Date()` | `class FakeDate extends Date` + 无参构造回注入 T | T1/T2 确定性红；`parse`/`UTC`/`instanceof` 正常 |
| `globalThis.Date.now()` | 窗口含调用段 | 确定性红 |
| `Math.random` | `Object.create(Math)` 覆写 | 同 seed 相等、跨 seed 不等 |
| `performance.now` | 桩 | 恒 0 |

**补偿断言（强制）**：`determinism:no-error-exit` —— ok fixture 不许以 `error` 收尾。
没有它，遮蔽清单每加一项就把一批"红"换成最干净的那种"绿"。
**凡扩遮蔽清单，必须先确认这条断言仍能红。**

**明确不覆盖**：`crypto.getRandomValues`（细粒度，靠差分抓到，红但非确定性）；
`performance.timeOrigin` / `process.pid` / `navigator.*`（进程内稳定 → 门 2）。
ESLint `no-restricted-globals` 只作提示，不当门。

**代价**：用户代码里的 `Date`/`Math`/`performance` 是注入物，属语义变更，每页 `injected_globals:` 必须写明。

## 6. 门 6 · 文档（三档）

| 档 | 时机 | 内容 | 阻塞 |
|---|---|---|---|
| 离线 | PR | front-matter schema / `verified` ≤90 天 / license 机器来源 | 是 |
| 路径触发 | PR 改到 `doc.md` | 只跑改动文件里的源（≤4 URL） | 是 |
| 在线全量 | nightly | 40 源 | 否，红则开 issue + 该页写 `stale:` |

`license: unknown` **合法**，条件是同时有 `license_source: none-found`，页面该行标 ⚠️。
`stale:` 必须在页面顶部渲染横幅。

**必填字段**：

| 字段 | 要求 |
|---|---|
| `fails_when:` | 词表标签 1–3 个 |
| `fail_kind:` | `mechanism` \| `model-uncertainty`，见 §2b |
| `injected_globals:` | 被遮蔽的全局 |
| `cost:` | 元组 `{ value \| [lo,hi], unit, measured, source }`，见下 |

### 6.1 成本元组（v4，采纳 AIM 的裁定）

```
cost:
  unit: char-ratio          # mock 阶段只能写 char-ratio；接真模型 usage 才可写 token-ratio
  measured: false
  range: [3, 10]            # measured:false 时只准区间
  source: pypi-metadata     # 或 URL；写 author-estimate 时页面横幅显示"作者估计，未经实测"
```

- `measured: true` 才准单值 `value`；`measured: false` 只准区间且 `source` 必填。
- **字符比 ≠ token 比**：CJK 与拉丁的 char→token 换算差一个量级，mock 阶段一律称"字符比"。
- **分母钉死**：`costRatio` 的分母是本页第一次调用；不同分母的倍数不许横向比较。
- 运行时镜像：事件里的 `cost_measured` 与本节 `measured` 同源，mock 阶段必须 `false`。

## 7. 门 7 · 范围守卫

- `scope:deps-allowlist`：`dependencies` 必须是白名单**集合**（当前 `vue`, `sucrase`；
  计划 `vue-router`、`codemirror` 及其扩展、`marked`）。加包 = 改本文件 = PM 签。
- `scope:no-server-runtime`：禁运行期依赖与产物出现 server 入口。dev 中间件允许，白名单只有 `vite.config.ts`。
- `bundle:first-load-gzip` ≤ **150 KB**（基线 29.75）；`bundle:worker-gzip` ≤ **60 KB**（基线 47.15）。
  20 页补齐后按实测重钉。

### 7.1 条件门（预登记，未生效）

**触发条件**：一旦本站公开部署且服务端执行任何外部可控输入，`scope:no-server-runtime` 作废，
替换为下面五条。它们现在是"预登记的欠条"，不是生效的门：

| 断言 | 触发 | 期望 |
|---|---|---|
| `sandbox:no-net-egress` | 代码尝试连 8.8.8.8:53 | 失败且错误可读 |
| `sandbox:no-fs-escape` | `open("/etc/passwd")` | 失败 |
| `sandbox:no-proc-spawn` | `os.system("id")` | 失败 |
| `sandbox:resource-cap` | 8 GB 分配 / 死循环 | 被 kill，`terminatedBy` 确定 |
| `sandbox:run-isolated` | 第一轮写文件，第二轮读 | 读不到 |

这样改架构时**不用重签门**，只换宿主实现 + 让欠条生效。

## 8. 授权边界（/yolo）

自主执行：切片推进、测试补齐、依赖白名单内加包、路由与页面骨架、文档源采集、`docs/` 下设计文档、
**页面交互（含"跑失效态"按钮）只要同时配上门**。
仍须确认：**对外发布/公开 URL**、**引入后端或数据库**、**超白名单运行期依赖**。

## 9. 变更记录

| 版本 | 变更 | 依据 |
|---|---|---|
| v1 | 首次冻结 7 组门 | 讨论线裁定 |
| v2 | 门 1 加状态栏；新增门 2b；门 4 双宿主；门 5 重写；门 6 加可机检字段 | QA 三态实验 + PM 复核 |
| v3 | 门 5 定名差分门 + `no-error-exit`；门 1 增 `limit-overridden`、`Trace.limit`；门 2b ok/fail；成本区间三口径 | QA 实测 + TM 实现 + AIM 词表 |
| v4 | 门 4/5 改写为**宿主契约/注入契约**（换架构不用重签门）；门 7 增 §7.1 预登记条件门（五条隔离欠条）；门 1 拆 `limit-override-rejected`（API）+ `no-maxsteps-in-source`（静态，且绑定 registry）；门 2b 增 `fail_kind` 与"两态共同契约"；门 3 增 `run-fail-button` 与 `cost-render-matches-events`；门 6 成本改元组 `{value\|[lo,hi], unit, measured, source}` | QA 的宿主耦合批评 + 五条隔离门、TM `6440639` 实现、AIM §7/§8 裁定、PM 复核静态门只断 `>0` 的静默失效口 |