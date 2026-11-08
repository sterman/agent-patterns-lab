# 验收门（冻结版 v3）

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
| 沙箱宿主 | node `worker_threads` = CI 主门；真浏览器 = 单条对拍（§4） |

## 1. 门 1 · 事件契约不变量

真源 `src/runtime/events.schema.json`。每场景跑全组。

| 断言 | 状态（v3 核对） |
|---|---|
| `schema:types-in-whitelist` | ✅ |
| `schema:first-start-last-end` | ✅（head + tail） |
| `schema:terminated-by-enum` | ✅ |
| `schema:handoff-target-exists` | ✅ 已生效（`declared.agents` 通道打通，未声明即视为无可用目标） |
| `schema:tool-name-declared` | ✅ 已实现，页面 banner 可见 |
| `schema:steps-under-max` | ⚠️ **降级为一致性检查，不计入门数**。`core.ts:56` 的 `emit` 已在 limit 处抛错，`events.length > limit + 2` 永不成立 → 它只可能红在"validate 与 core 用了不同的 limit"这一种情况 |
| `schema:limit-not-overridden`（v3 新增） | 每场景实际生效的 `limit` 必须等于 `MAX_STEPS`，要覆盖须在 catalog 白名单声明。**这条才是防"某页悄悄调大 limit"的门** |

`Trace` 增 `limit` 字段（= 实际生效值），`validate` 用它而非模块常量。
理由（E3）：`core.ts:51` 的 `opts.maxSteps ?? MAX_STEPS` 与 `schema.ts:43` 的常量是两处，
`tests/spine.test.ts` 传 `maxSteps:10` 时两者**已经不一致** —— 不是假想漂移，是现存缺陷。

## 2. 门 2 · 快照（钉死，不许 `-u`）

`snapshot.update: 'none'` + `.snap` 入库；`snapshot:no-obsolete`。快照只证明"没变"，必须配门 1。

**跨机器常量归本门管**：`performance.timeOrigin`、`process.pid`、`navigator.*` 在进程内稳定，
差分门永远看不见，只有换机器跑同一份 `.snap` 才会红。
**前提是该值被 emit 进事件流** —— 没被 emit 的没人知道，这个残余风险记在这里，不假装解决。

## 2b. 门 2b · 场景 fixture 两态（v2 新增，v3 收紧）

`scenario:fixture-marker.<id>.ok` / `scenario:fixture-marker.<id>.fail.<tag>`

- **ok 态**：该页专属 ok marker 出现在事件流，且 `terminatedBy === 'completed'`。
- **fail 态**：`terminatedBy === '<该 fail fixture 确定的那个值>'`（**精确值**，禁止 `!= completed`）+ 事件流出现该页 fail marker（如 `note.text` 含 `regressed`）。

为什么必须精确值：`error`/`timeout`/`aborted` 任命中就算过，则"用户代码崩了"会被记成"这个模式正确地失败了"，
与门 3 禁掉的负断言是同一个病。

配套契约：`createMockContext(emit, { llm })`，场景自带 fixture 表，全局 stub 只兜底。
**必须在写第 3 页之前落地**，排在 CodeMirror 之前。

**范围上限（v3）**：每页 `fails_when` 标签 **≤3 个**，fail fixture 数 = 标签数。
理由：讲清 3 个失效条件比列 8 个有效；20 页 × N 若不设上限，fixture 表会变成第二个 mock。

## 3. 门 3 · E2E（Playwright，进仓库才算数）

4 条完整只在 `pipeline` + `supervisor`；其余页面只跑 `e2e:smoke-all-pages`。
`e2e:edit-changes-output` / `e2e:reset-restores-initial` / `e2e:syntax-error-no-whiteout` /
`e2e:timeout-then-recover`

**硬规则**：任何"变化型"断言必须断言**新值恰好等于期望值**；禁止 `a !== b`。
人工在 Chrome 里跑过 ≠ 门，spec 不在仓库里就不签字。

## 4. 门 4 · 沙箱容错 5 类

`sandbox:infinite-loop` / `sandbox:sync-block` / `sandbox:throws` / `sandbox:never-resolves` /
`sandbox:emit-flood`，每类验"超时 → terminate → 重建 → 可继续跑"。

**宿主决策（v2 裁定，v3 维持）**：双宿主，只对拍一条。

- CI 主门：node `worker_threads` 宿主，5 类全跑。
- 对拍：Playwright 只跑 1 条 —— 同一死循环在两端都必须 `timeout` 且能重建后再跑一次。
- 约束：worker 侧不写业务逻辑，只做消息桥（`core.ts` 两端共用）。
- 成本 +1 人日。**现状 0/5 进 CI。**

## 5. 门 5 · 两次运行等值（差分门，v3 定名）

**名称即边界**：本门证明的是"两次运行等值"，不是"确定性"。v1 曾称确定性门、并把"某次跑绿"
写成"抓不到随机源"，两处表述均已作废。

**实现（已落地 `20717ef`）**：`execute()` 接 `{ now, seed }`，对 `Date`/`Math`/`performance`
做形参 + `globalThis` 遮蔽；遮蔽窗口必须覆盖**模块求值段与调用段**（只包求值，
`globalThis.Date` 在真正执行时已恢复成真钟 —— 实测踩出来的坑）。

| 已覆盖 | 手段 | 结果 |
|---|---|---|
| `Date.now` / `new Date()` | `class FakeDate extends Date` + 无参构造回注入 T | T1/T2 确定性红；`parse`/`UTC`/`instanceof` 正常 |
| `globalThis.Date.now()` | 遮蔽窗口含调用段 | 确定性红 |
| `Math.random` | `Object.create(Math)` 覆写 | 同 seed 相等、跨 seed 不等 |
| `performance.now` | 桩 | 恒 0 |

**补偿断言（v3 新增，强制）**：`determinism:no-error-exit` —— ok fixture 不许以 `error` 收尾。
没有它，遮蔽清单每加一项就把一批"红"换成最干净的那种"绿"（两次都崩在同一处 → 事件流相等 → 门绿）。
**今后凡扩遮蔽清单，必须先确认这条断言在该清单下仍能红。**

**明确不覆盖**：`crypto.getRandomValues`（细粒度，靠两轮差分抓到，红但非确定性）；
`performance.timeOrigin` / `process.pid` / `navigator.*`（进程内稳定 → 交门 2）。
ESLint `no-restricted-globals` 只作提示，不当门。

**代价（必须承担）**：20 页用户代码里的 `Date`/`Math`/`performance` 是注入物而非真全局，属语义变更，
每页 front-matter `injected_globals:` 必须写明。

## 6. 门 6 · 文档（三档）

| 档 | 时机 | 内容 | 阻塞 |
|---|---|---|---|
| 离线 | PR | front-matter schema / `verified` ≤90 天 / license 机器来源 | 是 |
| 路径触发 | PR 改到 `doc.md` | 只跑改动文件里的源（≤4 URL） | 是 |
| 在线全量 | nightly | 40 源 | 否，红则开 issue + 该页写 `stale:` |

`license: unknown` **合法**，条件是同时有 `license_source: none-found`，页面该行标 ⚠️。
`stale:` 必须在页面顶部渲染横幅。

**必填字段**：

| 字段 | 要求 | 违反后果 |
|---|---|---|
| `fails_when:` | 受控词表标签 1–3 个（catalog §4 的 15 标签） | `docs:frontmatter-schema` 红 |
| `injected_globals:` | 列出被遮蔽的全局 | 同上 |
| `cost_measured:` | `true` / `false` | 同上 |
| `cost_range:` | 形如 `≈3–10×`；`cost_measured: true` 时改为实测值 | 同上 |
| `cost_source:` | URL 或 `author-estimate` | 同上 |

`reflection` / `evaluator-optimizer` 两页的 `fails_when` 必须覆盖
"裁判与被评者同源 + 无外部可验证信号时，改稿常是变差"，以有外部信号 vs 无外部信号两版对照呈现。

**成本口径（v3 裁定）**：区间**算**合法表达，不是"具体倍数"，但三条同时成立才算：

1. 必须写成 `≈N–M×` 并紧跟 `（未实测）`；
2. `cost_source` 必须是可查的公开来源；写 `author-estimate` 的页面，横幅必须显示"作者估计，未经实测"；
3. 一旦某页接真模型实测，该页升级 `cost_measured: true`，区间降级为括注，不许留旧数。

单个无来源数字（`4×`）在 `cost_measured: false` 时仍然禁止 —— 用区间伪装数字，同样不行。

## 7. 门 7 · 范围守卫

- `scope:deps-allowlist`：`dependencies` 必须是白名单**集合**（当前 `vue`, `sucrase`；计划 `vue-router`、
  `codemirror` 及其扩展、`marked`）。加包 = 改本文件 = PM 签。不用计数门。
- `scope:no-server-runtime`：禁运行期依赖与产物（`dependencies` 出现 server/DB 驱动、`dist/` 出现 server 入口）。
  dev 中间件允许，白名单路径只有 `vite.config.ts`。
- `bundle:first-load-gzip` ≤ **150 KB**（基线 28.51）；`bundle:worker-gzip` ≤ **60 KB**（基线 46.79，余量 1.28×）。
  20 页补齐后按实测重钉。

## 8. 授权边界（/yolo）

自主执行：切片推进、测试补齐、依赖白名单内加包、路由与页面骨架、文档源采集、`docs/` 下设计文档。
仍须确认：**对外发布/公开 URL**、**引入后端或数据库**、**超白名单运行期依赖**。

## 9. 变更记录

| 版本 | 变更 | 依据 |
|---|---|---|
| v1 | 首次冻结 7 组门 | 讨论线裁定 |
| v2 | 门 1 加实现状态栏（3/6）；新增门 2b fixture marker；门 4 双宿主+单对拍；门 5 重写；门 6 加三个可机检字段 | QA 三态实验 + PM 的 E3 复核 |
| v3 | 门 5 定名"两次运行等值·差分门"并补 `no-error-exit`；门 1 增 `limit-not-overridden`、`steps-under-max` 降级、`Trace.limit`；门 2b 收紧为 ok/fail 两态 + 精确 `terminatedBy` + 每页 ≤3 标签；门 6 成本区间三条口径 | QA 的 timeOrigin/no-error-exit 实测、TM 的 `20717ef` 实现、AIM 的词表与两态提议；PM 复核 `core.ts:51` vs `schema.ts:43` 现存不一致 |