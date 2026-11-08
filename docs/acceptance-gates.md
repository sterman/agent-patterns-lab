# 验收门（冻结版 v5）

本文件是所有"门"的唯一真源。门的定义变了要改这里，不许只在卡片/聊天里改。
口径：**一条门 = 一条会在 CI 里指名道姓跑红的测试**，没有断言的门不认。
列出未实现的门必须标状态 —— v1 把未实现的门列成冻结项，文件自己就成了假证据。

## 0. 术语与度量口径

| 项 | 口径 |
|---|---|
| 首屏 gzip | `dist/index.html` + 入口 JS + 入口 CSS；**不**含任何 worker chunk |
| worker gzip | 手写页宿主 worker（含 sucrase），单独计 |
| framework chunk gzip | 框架页宿主 worker（含 `@langchain/langgraph`），单独计 |
| **加载面** | 某个页面实际请求了哪些 chunk。**文件多大 ≠ 谁加载了它，两者分别立门**（§7） |
| 覆盖对象 | `src/runtime/**` + `src/registry.ts`，行覆盖 ≥ 90%；场景默认代码不设覆盖指标 |
| 运行期依赖 | `package.json.dependencies`，**name 级白名单** |
| 宿主（host） | 一组契约（§4.1），不是某个具体实现。**门绑契约，不绑实现** |

### 0.1 落地盘点（v5 实跑核对，勿以"全绿"代替）

| 组 | 状态 |
|---|---|
| 门 1 | **8 条断言全 ✅**（7 条契约不变量 + `scenario:no-maxsteps-in-source`）：`schema:budget-exhaustion-typed` 已实现（`19d01ad`），静态门已绑 registry（`e46c93a`，见 §1.2）；`schema:steps-under-max` 仍只作一致性检查，不计入门数。**v5.15 在 16 页基线重跑两条变异复核 ✅ 仍可守**：删预算 `guard.block` push → `Test Files 9 failed / 2 passed`、`Tests 22 failed / 233 passed`（共 255）+ 门 6 EXIT=1（3 条 `fixture.no-evidence` 精确指到 evaluator-optimizer / react / supervisor）；撤一页 registry → `expected 16 to be 15`（见 §1.1 / §1.2） |
| 门 2 快照 | **0**（无 `.snap`、无 `vitest.config.ts`；`vite.config.ts` 里只有 `test.exclude`）。由后续卡 `t_eba01e68` 收口；本版**不记 ✅** |
| 门 2b | 已落地，**16/20 页**（registry 全 16 页的 ok/fail 两态金值钉在 `tests/scenario-gates.test.ts` 的 `EXPECTED` 表；手写 **13** 页 + 框架 **3** 页——页 4 orchestrator-workers / 页 11 supervisor / 页 15 durable-run；v5.15 本卡实跑该文件 **36/36** 绿）。**残留 U14**：两态断言仍是 `expect(json(trace)).toContain(marker)`（`:103` / `:114`），类型化证据由门 6 承担；同样由 `t_eba01e68` 收口 |
| 门 3 E2E | **0**（无 `e2e/`，也没有轻量版的用例文件）。用户已裁定**不做**严格 Playwright E2E，改为轻量版：`tests/gate3-lite.test.ts` 读 manifest 做静态断言（手写页不得带 framework chunk）——该文件当前**不存在**，由卡 `t_d5c26028` 落地；本版**不记 ✅** |
| 门 4 沙箱 | **0/5**（`for(;;){}` 在 node 侧直接挂死进程；**已归档推迟**，不排期） |
| 门 5 差分门 | 已落地（含 `no-error-exit`；`tests/gates.test.ts` 5 条 `determinism:*` 用例） |
| 门 6 文档 | **仅离线档**已落地（`5f05a3e`+`90bac1f`+`442bcee`+`20e1fe6`）：**16 页全量**（1–16）/ 词表 15 条 / A1–A13 全部实现并有用例（A13 落地 `f453e1c` / 合并 `6495a97`；batch-1 合并 `90a66cb`；batch-2 合并 `e5f2704`；**batch-3 四页在 master 上线性落地**：页 12 `c0d6be8` / 页 14 `d237047` / 页 15 `7da7c5c` / 页 16 `8148303`）；`fixtures=` 分子 = **声明标签总数**（16 页共 **19** 条标签），**不是 fixture 数**；入口 `--now-today`（全仓无 shell 替换）；D1 已修；**未闭合：U1（路径触发档缩源 / 在线全量档为零）、U11（`llm.call` 无内容标识，接 proxy 前必做）、U13（页 13 保持 `model-flake`，`silent` 侧在卡 `t_a258adf1`）、U14（§2b 子串断言在单测层残留）、U15（§6.1 规则 7 措辞无机器判据）**；已关闭：U10（`9ec51a6` 删 `expect`）、U12（页 1/5 第二标签 v5.13；页 12 落地为单档 `silent`，无需第二标签，v5.15）、U2/U4（v5.14 关闭，v5.15 复核仍成立），见 §6.0 差距登记 |
| 门 7 范围 | **0**：`scope:deps-allowlist` 无任何用例；三条 `bundle:*` 体积门未实现，当前**只按实况报告、不阻塞**（§7 的 150 / 60 / 380 KB 仍是口径，不假装有用例在守）；由 `t_19f07da7` 收口，本版不预支 |
| 测试基线 | **11 文件 / 255 条**（主树真值，`.worktrees/**` 已被 vitest 排除并有用例守卫，`adfae42`；v5.15 本卡实跑 `Test Files 11 passed (11)` / `Tests 255 passed (255)`，EXIT=0）；`node scripts/verify-docs.mjs --now 2026-11-08` → **门 6：16 页，词表 15 条，fixtures=19/19，now=2026-11-08 → 绿**（EXIT=0）；`pnpm build` **467 ms**（`✓ built in 467ms`；ff 落 master 后复跑 **495 ms**，两次产物 `gzip -c dist/assets/*` 都是 430,304 B——同一份字节，耗时随负载浮动）；首屏 **64.42** KiB gz（`dist/index.html` 241 B + 入口 JS 65,218 B + 入口 CSS 513 B = 65,972 B）/ worker **49.04**（50,220 B）/ 框架 chunk **306.99**（314,353 B）；`gzip -c dist/assets/*` 合计 **430,304** B |

## 1. 门 1 · 事件契约不变量

真源 `src/runtime/events.schema.json`。

| 断言 | 状态 |
|---|---|
| `schema:types-in-whitelist` | ✅ |
| `schema:first-start-last-end` | ✅ |
| `schema:terminated-by-enum` | ✅ |
| `schema:handoff-target-exists` | ✅（框架页的 `from/to` 是运行时真实节点名） |
| `schema:tool-name-declared` | ✅ |
| `schema:limit-override-rejected` | ✅ API 契约：调用方不能传非默认上限 |
| `scenario:no-maxsteps-in-source` | ✅ 页面级静态门（正则足够，**不升 AST**） |
| `schema:budget-exhaustion-typed`（**v5 新增**） | ✅ 已实现（`19d01ad`，变异可红，见 §1.1） |
| `schema:steps-under-max` | ⚠️ 降级为一致性检查，不计入门数 |

### 1.1 `schema:budget-exhaustion-typed`（v5 新增，已实现 `19d01ad`）

**问题**：`terminatedBy` 只有 4 值，而"步数上限耗尽"现在报成 `error`（`core.ts:59` 抛 `steps-over-max`），
于是"预算耗尽"和"用户代码抛异常"在事件层**不可区分**。这是教程最不能含糊的一条界线——
supervisor 的典型坏法就是**零成本地烧预算**（AIM 实测：18 次 handoff、1 次模型调用、比值 1.0×）。
学习者看到 `error` 会得出"这个模式会崩"，而事实是"这个模式没有终止条件，被预算拦住"。

**裁定**：不改 enum（改动面太大），改为**要求类型化证据**：

> 任何因步数上限终止的 trace，事件流里必须有 `guard.block{rule:'steps-over-max'}`，
> 且页面文案必须写"被预算拦住"，不得写"崩溃/报错"。

`guard.block` 已在白名单（第 1 页的 `checkpoint-failed` 用的就是它），**零 schema 变更**。

**已实现（`19d01ad`）**：`core.ts` 的上限路径**不能用 `emit`** 发这条证据——`emit` 自己就是限流器
（`events.length >= limit` 时再抛一次），所以直接 `events.push({type:'guard.block', rule:'steps-over-max'})` 再抛，
`budgetBlocked` 标志位保证页面把 `emit` 包进 `try/catch` 反复调用时也只留一条。`schema.ts` 的 `validate` 增
`budget-exhaustion-typed` 判据（trace 里出现预算耗尽 note ⇒ 必须有该 `guard.block`），并把这条 runtime 收尾
从 `steps-under-max` 的计数里按位置排除（避免"超限"与"违反上限"互相误报）。`terminatedBy` enum 未改。
**变异证据（v5.15 本卡实测，16 页基线）**：删掉那行 `events.push` → `Test Files 9 failed | 2 passed`、`Tests 22 failed | 233 passed (255)`，
门 6 `EXIT=1`，3 条 `fixture.no-evidence` 精确指到 `evaluator-optimizer` / `react` / `supervisor` 的 `no_termination_condition`
（消息给出实际 `terminatedBy=error` 与事件类型列表）；恢复后 `Tests 255 passed (255)` + 门 6 绿。
（v5.14 同一变异在 12 页基线是 `22 failed | 205 passed`：失败数不变、通过数随新增四页上升——说明新页没有把这条证据的判据稀释。）

### 1.2 静态门必须绑 registry（v4 提出，已实现 `e46c93a`）

`expect(files.length).toBe(scenarios.map((s) => s.id).length)` + 逐页断言 `<id>/scenario.ts` 在扫描集合内
—— **N 由被保护对象（registry）决定，不由扫描器自己报**。
**已实现（`e46c93a`）**：`tests/scenario-gates.test.ts` 的 `scenario:no-maxsteps-in-source` 段落按此判据；
期望值表与 registry 的 id 集合另有严格相等护栏（少了 = 新页静默跳过断言，多了 = 删页留鬼）。
**变异证据（v5.15 本卡实测，16 页基线）**：从 `src/registry.ts` 撤掉页 `self-consistency` → 该段 2 failed：
页数断言 `扫到的非夹具源文件数与 registry 页数 15 不等 … expected 16 to be 15`（扫到 16 个页面源码文件 ≠ registry 15 页），
另有期望表与 registry 的页面集合不等（16 项 vs 15 项）；恢复后 `tests/scenario-gates.test.ts` **36/36** 绿。
（v5.14 同一变异在 12 页基线报 `expected 12 to be 11`；形态相同，N 仍由 registry 决定，不由扫描器自己报。）

## 2. 门 2 · 快照（钉死，不许 `-u`）

`snapshot.update: 'none'` + `.snap` 入库；`snapshot:no-obsolete`。快照只证明"没变"，必须配门 1。

**跨机器常量归本门管**：`performance.timeOrigin`、`process.pid`、`navigator.*` 在进程内稳定，
差分门永远看不见，只有换机器跑同一份 `.snap` 才会红。
**前提是该值被 emit 进事件流**——没被 emit 的没人知道，残余风险记在这里，不假装解决。

## 2b. 门 2b · 场景 fixture 两态

- **ok 态**：本页 ok marker 出现 + `terminatedBy === 'completed'`。
- **fail 态**：`terminatedBy === '<该 fail fixture 确定的那个值>'`（**精确值**，禁 `!= completed`）+ 本页 fail marker **作为类型化事件**（如 `guard.block{rule:'…'}`），不能只是文案含子串。
- **两态共同**：`validate` 为空、无 `fallback:used`、无 `cost_measured === true`。

**fail marker 禁止子串匹配**（v5 补）：`expect(json(trace)).toContain('x')` 会被异常消息满足——
第 1 页 `guard.block{rule}` 与 `Error('checkpoint-failed: …')` 同字符串，删掉 emit 那行测试照样绿。
断言必须读 **事件类型 + 字段**。

**`fail_kind`（v4）**：

| `fail_kind` | 含义 | 断言期望 |
|---|---|---|
| `mechanism` | 输入与任务合法，失败来自"模式不适配任务" | 必须看到错误被传递/被拦住的结构化证据 |
| `model-uncertainty` | 该模式核心失效本就是模型侧不确定性 | `doc.md` 明写"演示模型不确定性，非模式误用"，只此一类可用 |

`supervisor` 属于 `mechanism`，其证据事件即 §1.1 的 `guard.block{rule:'steps-over-max'}`（已实现，见 §1.1）。

**范围上限**：每页 `fails_when` ≤3 标签，fail fixture 数 = 标签数。

## 3. 门 3 · E2E（Playwright，进仓库才算数）

4 条完整只在 `pipeline` + `supervisor`；其余只跑 `e2e:smoke-all-pages`。另加：

| 断言 | 内容 |
|---|---|
| `e2e:run-fail-button` | 点 `[data-testid="run-fail"]` 后出现 fail 证据事件与精确 `data-state`，且**跑完能回到 ok 态** |
| `e2e:cost-render-matches-events` | 页面上每个比值元素必须带 `data-ratio="step\|premium\|work"` 与 `data-task-id`；E2E 逐个重算并比对。**没带 `data-ratio` 的数字一律视为红**（v5 收紧） |
| `e2e:no-framework-chunk-on-handwritten` | 打开手写页，网络日志里**不得**出现 `worker-framework*`；打开框架页，必须出现（v5 新增） |

**为什么第三条是门**：体积门只管"文件多大"，不管"谁加载了它"。`bd581a7` 的教训是
动态 import 会把框架内联进**所有**页面的宿主（47 → 320 KB gz）；改回去一次，两个体积门全绿，
手写页却悄悄涨 5 倍。

**硬规则**：变化型断言必须断言**新值恰好等于期望值**，禁止 `a !== b`。人工跑过 ≠ 门。

## 4. 门 4 · 沙箱容错 5 类

### 4.1 宿主契约

`run(code, {now, seed, timeoutMs}) → {terminate(), rebuild()}`：

| # | 契约 |
|---|---|
| C1 | 超时后 `terminatedBy === 'timeout'`，宿主仍可用 |
| C2 | `terminate()` 能打断同步阻塞（不只 await） |
| C3 | `rebuild()` 后同页能再跑一次并回到 `completed` |
| C4 | 跨 run 不共享状态 |

5 类故障在**任一**宿主上按 C1–C4 断言。**现状 0/5**（`for(;;){}` 在 node 侧直接挂死进程）。
worker 侧只做消息桥，业务逻辑在 `core.ts`。改架构只需新增一个满足 C1–C4 的宿主，不重签本节。

## 5. 门 5 · 两次运行等值（差分门）

**名称即边界**：证明"两次运行等值"，不是"确定性"。

### 5.1 注入契约

宿主必须注入 `{now, seed}`，**遮蔽窗口覆盖模块求值段与调用段**。

| 已覆盖 | 手段 |
|---|---|
| `Date.now` / `new Date()` | `class FakeDate extends Date`，无参构造回注入 T（`parse`/`UTC`/`instanceof` 不变） |
| `globalThis.Date.now()` | 窗口含调用段 |
| `Math.random` | `Object.create(Math)` 覆写 |
| `performance.now` | 桩 |

**补偿断言（强制）**：`determinism:no-error-exit` —— ok fixture 不许以 `error` 收尾。
凡扩遮蔽清单，必须先确认这条仍能红。

**不覆盖**：`crypto.getRandomValues`（靠差分抓到，红但非确定性）；
`performance.timeOrigin` / `process.pid` / `navigator.*`（进程内稳定 → 门 2）。

**代价**：`Date`/`Math`/`performance` 是注入物，每页 `injected_globals:` 必须写明。

## 6. 门 6 · 文档（三档）

| 档 | 时机 | 内容 | 阻塞 | 实现状态 |
|---|---|---|---|---|
| 离线 | PR | front-matter schema / `verified` ≤90 天 / license 机器来源 | 是 | ✅ `e31dbdc` |
| 路径触发 | PR 改到 `doc.md` | 只跑改动文件里的源（≤4 URL） | 是 | ⚠️ 只做到「缩页面范围」；**缩源未实现**（U1） |
| 在线全量 | nightly | 全量源 | 否，红则开 issue + 该页写 `stale:` | ❌ 未实现（U1） |

`license: unknown` 合法（须有 `license_source: none-found`，该行标 ⚠️）。`stale:` 必须渲染横幅。

**必填字段**：`fails_when:`（1–3 标签）、`fail_kind:`、`injected_globals:`、`cost:`（见 §6.1）。

**报告口径**：`gate:docs` 在 `--now-today` 下按真实日期判过期，所以**绿只对输出里那行 `now=` 有效**。
引用门 6 结论必须连 `now=` 一起引用；同一提交 90 天后无声变红是日历触发，不是 flake。

### 6.0 入口契约（PM 定，实现只能对齐）

| 项 | 值 | 约束来源 |
|---|---|---|
| 脚本 | `scripts/verify-docs.mjs` | 两页 `doc.md` front-matter 注释已写死此路径（工件先承诺，实现对齐） |
| 命令 | `pnpm gate:docs`（独立二进制） | 文档红不得表现成单测红；红因要看 `file:line:field`，不是 vitest 堆栈 |
| 唯一阻塞入口 | `pnpm verify = test && gate:docs && build` | 现无 `.github/workflows`，不存在 CI 口径，故先定本地单入口 |
| 退出码 | 违规 **非零**退出，禁止只打日志 | 没有退出码的门 = 没有门 |
| 单文件 | 支持 `--file <doc.md>` | 路径触发档要求只校验改动页 |
| 报错格式 | `file:line:field` | 可定位 |
| 词表 | 从本 catalog §3 **解析**，禁止硬编码副本 | 硬编码等于把词表漂移从文档搬进代码 |
| 时钟 | `--now <ISO>` 注入，且**禁止 shell 拼接**（`$(date -I)` 在 Windows 直接失败）；入口改用脚本内 `--now-today`，由脚本解析当天日期并**固定打印** `now=YYYY-MM-DD` | `verified ≤90 天` 若读真实时钟，门 6 自己不确定，与门 5 的注入原则冲突；跨平台由脚本承担，不由 `package.json` 的 shell 方言承担 |
| 缺省语义 | 不传 `--now` 也不传 `--now-today` → **跳过**过期检查并打 notice，脚本永不隐式读时钟 | 同一份 doc 在任意日期结论一致，`verified: null` 不产生假红 |
| flag 冲突 | `--now` 与 `--now-today` **同时给** → 用法错误 **退出码 2**，不猜谁优先 | 两路日期来源冲突时选一个就是替用户下结论 |

**反向门**：catalog §3 与脚本解析结果不一致时也必须红（一条测试即可），否则"词表真源"随时会分家。
**反向门第二层**（TM 加，PM 认）：catalog **§1/§2 表格里的标签必须 ⊆ §3 词表**。这两处曾各自漂移一次（§2 写 `unclear_agent_boundary`、页上写 `no-termination-condition`），现在由机器守；`verifyCatalog` 不依赖被校验的 `doc.md` 是否存在。

**用例下限**：字段缺失 × 值非法 × 词表外标签 × 过期 `verified` 四类都必须各有一条红用例；只测"值非法"不算实现。

**已生效的收紧项**（确定性检查，PM 认，实现与本节同步）：

| 规则 | 判据 |
|---|---|
| `measured:false` 时 `range[0] == range[1]` | 红（单值等于宣称实测） |
| `unit: token-ratio` | 必须 `measured: true`（mock 阶段只准 `char-ratio`） |
| 未知 front-matter 字段 | 红（新增字段先改本节） |
| `license: unknown` | 必须配 `license_source: none-found`，且打 ⚠️ notice |
| `--fail-map <json>` | **仅测试注入面**：默认必须读 `src/registry/fail-fixtures.json`；`gate:docs` / `verify` 里**不得出现**该 flag；不满足即红（防"交一份手写好表骗绿"） |
| JSON 类违规定位 | `line` 恒为 `1`，定位以 `field` 的 JSON 路径为准；同一文件多条按 `field` 字典序输出。**不加行号索引**：JSON 重排一次行号全变，行号只是"精确"的错觉 |

### 6.0.1 U2 验收判据（fail fixture 层，PM 定）

**"演示过"的判据化定义**：一条标签算**演示过它会坏**，当且仅当存在一次**门侧独立执行**产生的 trace，
在剔除 fixture 自带 `expect` 字段之后，仍满足该标签的规范证据。只有 doc.md / JSON 里的文字、没有 trace 的，一律算**声明**。

| # | 断言 | 违规码 |
|---|---|---|
| A1 | `∀` 页 `∀` 标签 ∈ `fails_when`：映射表里有条目 | `fixture.tag-missing` |
| A2 | `∀` 表条目：该标签确实在该页 `fails_when` 里（无死条目） | `fixture.tag-orphan` |
| A3 | 证据 `kind ∈ {terminatedBy, guard.block, note}`；`expect` 一律不采信 | `fixture.evidence-kind` |
| A4 | `∀` 证据在**门侧实跑**的 trace 上成立 | `fixture.no-evidence` |
| A5 | `mechanism` / `model-flake` ⇒ 必须有 `terminatedBy ≠ completed` | `fixture.evidence-weak` |
| **A6** | **`silent` ⇒ 必须有 `guard.block{rule:'quality-gate:*'}` 且 `terminatedBy == completed`**；doc 的 `fail_kind` 含 `silent` ⇒ 该页至少 1 条 silent 形态条目 | `fixture.evidence-kind` |
| **A7** | 跑了 fixture 层的仓库内页：`实跑标签数 == Σ 这些页 fails_when 条目数`；跳过时必须显式标 `skipped`，**不得与"跑了但 0 条"共用同一句话** | `fixture.coverage-mismatch` |
| **A8** | 不带 flag 时读的是 `src/registry/fail-fixtures.json`；入口（`package.json`）禁 `--fail-map` | `fixture.map-override` |
| A9 | 变异测试：真表任一 `rule`/`contains` 改一字 → 必红，改回必绿 | 用例 |
| A10 | `guard.block` 的 `rule` 精确匹配，不接受前缀/子串 | `fixture.no-evidence` |
| **A11** | **多档页**：同页不同标签可各绑一条 fail fixture。`fixture` 取值扩为 `/^fail[A-Za-z0-9]*$/`（`fail` = 通用档，`failSilent` 等 = 该页专项档），必须与 `fixtures.ts` 的导出同名；trace 按 `(pageId, fixture)` 建键，`checkEvidence` 按标签自己的 `fixture` 取 trace；**对称覆盖**：doc 的每个 `fail_kind` 值至少有一条标签归属该档 | `fixture.tone` / `fixture.no-evidence` / `fixture.evidence-kind` |

**实现状态**：A1–A8、A10 已实现（`5f05a3e` + `90bac1f`，A6 正面判据用仓库副本 + 独立 silent 页验证，`fixtures=3/3` 绿）；A9 已实现（`tests/verify-docs.test.ts` 变异用例）；**A11 + A7.1 已实现并合并**（`442bcee`，PM 于 `9d164d0` 合并后重跑：8 文件 / 117 条、门 6 `fixtures=2/2` 绿）；**A12 已实现并合并**（`20e1fe6`，合并 `8851005`：`guard.block` 改 `isStr(ev.rule)` fail-closed + `mechanism` 加 `hasLocator` 下限，空壳在形状层与形态层各拒一次；`tests/mechanism-locator.test.ts` 4 条含旧实现对照）；**A13 已实现并合并**（v5.12，`f453e1c` → 合并 `6495a97`）：`scripts/lib/fail-fixtures.mjs` 的判别器闭集 `FLAKE_DISCRIMINATORS` + `diffSet` / `sameInput` + `checkFlakePairs`（A13.1–A13.6，报错打印实际 `D`）、`tones` 并入 `also` 对照档（trace 键仍 `(pageId, fixture)`）、`tests/flake-pair.test.ts` 17 条（四类新红 + 绿 + `diverges` 改一字变异 + 端到端 `pair-identical`）、页 6/7/13 三页与 catalog §1 行 6 第二标签；PM 复跑 10 文件 / 156 条、门 6 `fixtures=6/6` 绿，并把同一批反例喂给旧实现（全绿）确认判据确实是新的。

**A7.1 的分子与守恒口径（PM 裁定，`5e2c9bd` 后续补，依据 QA/TM 双向实测）**：

- **M = 该次检查的声明标签总数；N = 有 trace 的标签数**。分子**不是** fixture 数——`fixtures=` 这个数字唯一的存在理由是"每条标签都被演示过"，退化成"跑了几个 fixture"就失去意义。
- **守恒断言（v5.8 定为最终口径）**：出现 N<M 时，**归不上任何码就红**（`fixture.coverage-mismatch`），归得上就不另报。这就是 A7 的守恒断言本身，**已实现**（`442bcee`）。
  - v5.7 曾把它改写成"归因等式 `ran + Σaccounted === expected`"，理由是 QA 追码后判定"无归因分支端到端不可达，等于死断言"。**该前提已被证伪**：`verifyFailFixtures` 的 `runPage` 是注入面，`runPage → undefined`（fixture 导出跑完不返回 trace）会产生 `ran=0 / expected=1` 且**不抛错、不报 run-failed** 的差额，正是"无归因"形态；`tests/multi-tone.test.ts:299` 就是这么构造红用例的。既已可红，归因等式降级为**可选加固**（它能额外抓"重复归因"，即 Σaccounted 超过差额），当前**不列为待办**，理由是无观测到的重复归因缺陷（YAGNI）。
  - 教训写在这里，因为它会被再犯：**"分支不可达"必须用"能否构造一条真实路径"证伪，而不是用"现有代码里没有这条路径"证明**——注入面本身就是路径。

**A11 落地细则（TM 卡 `t_d26af09e` 按此实现，六条都是硬约束）**：

1. `fixture` 值闭集 = `/^fail[A-Za-z0-9]*$/`（`ok` 不收，`fail-xxx` 连字符不收）；须与 `fixtures.ts` 的同名导出对应。
2. trace 键 = `(pageId, fixture)`。**同绑一个 fixture 的多个标签共享同一条 trace**——这是正常语义不是缺陷：它们的证据必须能被同一条 trace 同时满足；作者撞上时按此改标签或拆 fixture，不要报 gate bug。
3. `checkEvidence` 按**标签自己的 `entry.fixture`** 取 trace；取不到 → `fixture.no-evidence`（说明该档没跑）。
4. **对称覆盖**（H2 裁定：签进 A11，不记 U9）：doc 的**每一个** `fail_kind` 值都必须至少有一条标签归属该档。**注意已有的一半别重做**：`checkKinds` 里 `entryKinds = 'fail_kind' in entry ? … : pageKinds.length === 1 ? pageKinds : []` 已强制**多值页条目显式写 `fail_kind`**（缺省继承只对单档页生效），所以不存在"继承整页导致互斥失效"的洞；A11 只需补剩下那一半——"每个 `fail_kind` 值至少有一条标签归属该档"（`pageKinds` 已在手上）。
5. `run-failed` 粒度 = `(pageId, fixture)`，**只扣除该档绑定的标签**，同页其它标签照常取证（N 按标签计）；报错**定位指向该页 `fixtures.ts` 的导出**（`field: export:<fixture>`），不再指向 `doc.md`——现在那句 `doc.md:1:fixtures ✗ … fixtures.ts 里没有导出 "fail"` 把缺陷指到了没有缺陷的文件上。
6. 单档页行为不变：`442bcee` 落地后现有 2 页仍须 `fixtures=2/2`。

**A12（PM 裁，v5.9）：`mechanism` 必须有定位证据，且 `guard.block` 的匹配 fail-closed**

- **根因在 `:54`**：`evidenceHolds` 的 guard.block 分支是 `(!ev.rule || e.rule === ev.rule)`——缺 `rule` 就退化成"有一种 guard 拦过"，与它上面 `:53` 的注释（"「有一种 guard 拦过」不是证据"）相反。**先 fail-closed**（删 `!ev.rule || `），再加下限；顺序反了的话，新下限自己能被 `{kind:'guard.block'}` 这种空壳满足。
- **下限（只管 `mechanism`）**：`mechanism` 条目除 `terminatedBy ≠ completed` 外，至少一条**定位证据**：`guard.block`（`rule` 必填）或 `note`（`contains` 必填）。现状 `:276–285` 只要求"崩了"，不要求"怎么崩的"；14 页待写，最省事的过法就是让 mock 抛错——这是 silent 侧那个洞的镜像。实测：把 `prompt-chaining` 条目的 `guard.block` 删掉只留 `notEquals`，门 6 绿（`fixtures=2/2`，EXIT=0）。
- **`model-flake` 不框**（理由用 dt-aim 的更正版）：`evidenceHolds` **能**表达 flake 形态（`note{contains}` 在=白名单内），真正的问题是**单条 trace 证明不了抖动**——同输入两次不同结果需要**trace 对**，现格式一档一条。这是格式扩展（设计卡），不是规格一句话。登记 **U9**；第一批**不碰** §9.1 里的 model-flake 页（6/7/13）。
- **零回归**：现仓两页本来超下限（`prompt-chaining: guard.block{rule:checkpoint-failed}`、`supervisor: note{contains:steps-over-max}`），两条都是 TM 与 dt-aim 各自独立读 registry 核过的，不是互引。（v5.13 起 supervisor 的证据已随 §1.1 落地升级为 `guard.block{rule:'steps-over-max'}`；此句保留 v5.9 时点状态。）

**A13（PM 签，v5.11）：`model-flake` 必须有可判别的对照证据（pair），且差异恰好等于声明**

- **为什么单列一条**：A12 已裁定单条 trace **证明不了**抖动（`evidenceHolds` 能表达 flake 形态 ≠ 能证明两个结局不同）。这是格式扩展，不是规格一句话。判据、参考实现与三页草案见 `docs/u9/README.md`；判据非空转的证据是 `node docs/u9/probe.mjs`（6 组红绿，EXIT=0）与 `--mutate`（把第③组预期写反 → EXIT=1）。
- **字段（仅允许出现在含 `model-flake` 的条目上）**：
  - `also`：对照档名，`/^fail[A-Za-z0-9]*$/` 且 ≠ `fixture`，必须是该页 `fixtures.ts` 的导出名。
  - `diverges`：非空数组，取值 ⊆ 判别器闭集 `{terminatedBy, event-count:<结构事件类型>, guard.block.rule, outputChars}`；`event-count` 只数**结构事件**（`note` / `run.start` / `run.end` 不计）；至少含一个**结构**判别器（`outputChars` 是辅助，不得单独出现）。

| # | 断言 | 违规码 |
|---|---|---|
| A13.1 | 含 `model-flake` 的条目必须有 `also` 与非空 `diverges`；不含 `model-flake` 的条目**不得**有这两个字段 | `fixture.flake-pair` |
| A13.2 | `fixture` 与 `also` 两档都必须有 trace（按 `(pageId, fixture)` 取）；缺任一条即违例，消息必须指明是哪一档（`also` 跑不起来由 A4 既有的 `fixture.run-failed` 先报，不另设码） | `fixture.no-evidence` |
| A13.3 | **同输入**：两条 trace 的 `llm.call.promptChars` 序列公共前缀长度 ≥ 1（逐项相等）；两档必须共享同一 `now`/`seed` | `fixture.pair-input` |
| A13.4 | 在闭集上算差异集合 `D`（排除 `note`、`runId`、`run.start`/`run.end` 计数）；`D = ∅` → 拒 | `fixture.pair-identical` |
| A13.5 | `D` 必须**恰好等于** `diverges`（集合相等，对齐 §3「变化型断言禁 `a !== b`」）；报错必须打印实际 `D` | `fixture.pair-undeclared` |
| A13.6 | `diverges` 至少含一个结构判别器；`note` / `note.text` / `event-count:note` / 整条 trace 深比较一律非法 | `fixture.pair-weak` |

**违规码语义（码 = 为什么，不是标签）**

| 违规码 | 触发 | 语义 | 修复动作 |
|---|---|---|---|
| `fixture.flake-pair` | pair 字段缺失，或出现在不含 `model-flake` 的条目上 | 单档只有声明没有对照；反向半边是：`mechanism` 不许借 pair 免掉 A12 的定位证据 | 补 `also`+`diverges`；该页造不出 pair 则改判 `fail_kind`（停机条件） |
| `fixture.no-evidence` | `fixture` 或 `also` 没有 trace | A13 的证据是**两条 trace 之间的关系**，缺一条则关系无从谈起（与 A4 同码同语义） | 把 `also` 加进 `tones` 集合；确认两档都在 `fixtures.ts` 导出且档名合规 |
| `fixture.pair-input` | `promptChars` 公共前缀 = 0，或两档 seed/now 不同 | 不是同输入对照，差异可能来自任务本身或种子，归因失效 | 两档共享同一任务输入与同一 seed/now，差异只能来自 `Fixture.llm` |
| `fixture.pair-identical` | `D = ∅` | 两档在任何判别器上一致：抖动是**声明**出来的 | 没有真实差异就不该标 `model-flake`，改 `mechanism`（要 locator）或 `silent`（要 quality-gate） |
| `fixture.pair-undeclared` | `D ≠ diverges` | 未声明的差异 = 作者不知道/不承认自己造了什么差异，证据无法归因 | 照抄报错里的实际 `D`（或消掉多余差异） |
| `fixture.pair-weak` | 无结构判别器 / 判据在闭集外 / 只有 `outputChars` | 「多一个字符就算抖动」「改一个字就算抖动」 | 把差异落到 `terminatedBy` / `event-count:<结构>` / `guard.block.rule` |

**不变量（防后续回退）**

1. trace 键不扩：仍是 `(pageId, fixture)`；`also` 只扩"要跑的档集合"（`fail-fixtures.mjs:449` 的 `tones`）。
2. `also` **不产生**标签覆盖（A11 对称覆盖仍按标签计；否则一个 `mechanism` 标签 + 一个 `also` 档就能让 `model-flake` 假装 covered）。
3. A5 仍只看主档（`also` 档不做 `terminatedBy ≠ completed`，否则 pair 退化成"两次同样的崩"）；A7/A7.1 的 `fixtures=ran/expected` 口径不变。
4. 零 `events.schema.json` 变更、零 runner / worker 契约变更、零快照变化。

**已知局限（写进门里，不许当成已解决）**：同输入判据只到**长度**（`llm.call` 无内容字段 → 等长异文 / 同长重排假绿，见 U11）；`guard.block.rule` 的语义仍靠人审（与 A12 同款残余风险）；A13 只证明「同输入 + 模型行为不同 ⇒ 可观测结局不同」，不证明真模型会抖（mock 档天花板，catalog §5 已排除）；`note{contains}` 仍可作**单档**定位证据（A12 白名单内），但**不作差分判别器**。

**登记表新增**（目标仍是"`可守·未实现` 栏空"）：

| 条目 | 可守性 | 现状与证据 | 处置 |
|---|---|---|---|
| **U10** `fixtures.ts` 里的 `expect` 字段 | **已关闭（v5.13）** | 无任何执行器消费（`fail-fixtures.mjs:115` 自己写明"fixture 自己的 expect 不算证据"，`scripts/`+`src/runtime/` grep 仅注释命中）；dt-aim 突变里 `expect: error` 实跑 `completed` 一声没吭 | **已关闭（删除 `expect`，提交 `9ec51a6`，合并 `90a66cb`）**：batch-1 删掉全部 `fixtures.ts` 的 `expect` 字段（含页 2 与 supervisor 桩），期望值只留在 `tests/scenario-gates.test.ts` 的 `EXPECTED` 表 + `src/registry/fail-fixtures.json`（唯一真源）。关闭证据（v5.13 本卡实跑）：`rg -n "expect:" src/scenarios --glob '**/fixtures.ts'` **零命中**（`EXIT=1`，无输出） |
| **U11**（新）`llm.call` 没有内容标识，同输入判据只到"等长" | `可守·未实现`（**需契约变更，PM 签**） | `events.schema.json` 的 `llm.call` 只有 `model`/`promptChars`：等长异文、同长重排、ReAct args 内容不可比（`docs/u9/README.md` §3.3 G1–G4） | 不阻塞 A13；**接真模型（proxy）档前必须做**：加 `promptHash`，判据从 `promptChars` 换 `promptHash`，闭集不变 |
| **U12**（新）多 `fail_kind` 页的标签数不足 | **已关闭（v5.13，PM 逐条签）** | `pattern-catalog.md` §1 每页只列 1 个 `fails_when` 标签，而 §9.1 页 1/5/6/12 是多值；`checkKinds` 互斥（`fail-fixtures.mjs:269–278`）+ A11 对称覆盖 ⇒ 多值页必须 ≥2 标签 | **收口（v5.13）**：三个多值页的第二标签全部取自 §3 现有 15 条词表（词表仍 15 条、**零新增词**），语义对应各自第二个 `fail_kind`，并已进 catalog §1：<br>· 页 6 `no_termination_condition`（v5.12，`f453e1c`）<br>· **页 1 `no_schema_retry`**（`mechanism` 侧：步间只靠自由文本、无 schema 校验与重试 → 校验点直接失败 `guard.block{rule:'checkpoint-failed'}`；`silent` 侧仍 `no_checkpoint_between_steps`）<br>· **页 5 `no_termination_condition`**（`mechanism` 侧：终止条件全挂在裁判身上、裁判永不给够分 → 撞 `steps-over-max`；`silent` 侧仍 `same_source_judge_no_signal`）<br>catalog §1 行 1 / 行 5 已在 v5.13 补齐，§9.1 备注写明第二标签对应哪一档。**页 12（reflection）已建页（`c0d6be8`）且 `fail_kind: silent` 单档 → 不需要第二标签**：v5.15 按实况收口（旧写「建页时适用同一规则」已兑现为「无需新增词、无需第二标签」，catalog §2 行 12 保持 1 个标签）。门 6 现读 `fixtures=19/19`（分子 = 16 页 19 条声明标签，v5.15 复核），EXIT=0 |
| **U13**（新，仅登记）页 13 的 `silent` 侧无处表达 | `已裁·留后续卡`（v5.12 裁定，v5.13 给处置；**v5.15 核对 board：卡 `t_a258adf1` 已建、未完成**） | §9.1 页 13 = `model-flake`，但 self-consistency 最要命的失效是"相关样本一致 → 假自信"（`completed` + `quality-gate:*`，属 `silent`） | **PM 处置（v5.13，只写结论、本卡不建卡）**：页 13 **保持 `model-flake`** 不动（本页主目标 = 可观测的投票分裂，`docs/u9/README.md` §6.3 同口径）。`silent` 侧**开卡**（v5.15 核对：board 上为 `t_a258adf1`「尾巴三条：U3 / U5 / U13」，assignee dt-tm、状态 todo；本卡不落地）：<br>· **标题**：页 13 self-consistency 补 `silent` 侧（相关样本一致 → 假自信）<br>· **判据**：① `src/scenarios/advanced/self-consistency/doc.md` 的 `fail_kind` 改 `model-flake + silent`，新增 `failSilent` 档 fixture，证据 = `terminatedBy: completed` + `guard.block{rule:'quality-gate:<tag>'}`（A6）；② catalog §1 行 13 补第二标签 **`same_source_judge_no_signal`**（取自 §3 现有 15 条，语义 = 投票器与生成器同源 ⇒ 一致性判决没有独立信号；词表不新增）；③ catalog §9.1 页 13 行改 `model-flake + silent`，与页 5 的写法一致；④ A13 的 `also`/`diverges` 与 `correlated_samples` 档**不得改动**（A13.1 只管含 `model-flake` 的条目）；⑤ 验收：`node scripts/verify-docs.mjs --now <日期>` → `fixtures=20/20` 绿（16 页 20 条标签，v5.15 现值为 19/19）、`npx vitest run` 只增不减、两态门 2b 金值表同步加 `failSilent` 条目<br>· **依赖**：无阻塞前置（U12 规则已在 v5.13 定稿）；页 4/8/9/10 已于 v5.14 落地（`e5f2704`）、页 12/14/15/16 已于 v5.15 落地（`c0d6be8`/`d237047`/`7da7c5c`/`8148303`），本卡只碰 `src/scenarios/advanced/self-consistency/` + catalog §1/§9.1 两行，无并发冲突；catalog 行改动仍需与其他改 catalog 的卡串行合并，避免行冲突 |

**A6 的规格依据**（PM 签，同时修订 catalog §9.1 的实现口径）：
`silent` 的规范证据是 `terminatedBy: completed` + `guard.block{rule:'quality-gate:*'}`。
因此映射表条目必须带**可选 `fail_kind`**（取值 ⊆ 该页 doc 的 `fail_kind`），证据规则按 kind 分支：
`mechanism`/`model-flake` 强制 `terminatedBy ≠ completed`；`silent` 强制上述 quality-gate 形态。
不许"每条标签一律要求 notEquals: completed"——16 页里 7 页是 silent，那条规则会让合规页**无路可走**：
要么删标签（违反 catalog §3 硬约束），要么伪造 mechanism 证据（教错失效模式，正是 §9.1 要治的盲区）。

**已知差距登记（门 6 到位 = `可守·未实现` 这一栏为空）**

登记口径：只登记**规格已写、代码未守**的条目，并标注可守性。永远守不住的条目单列在表下，不许混进来把这张表变成摆设。

| 条目 | 可守性 | 现状与证据（PM/QA 实测） | 处置 |
|---|---|---|---|
| **U1** §6 三档表：路径触发档「只跑改动文件里的源（≤4 URL）」、在线全量档（nightly 全量源） | `可守·未实现` | 脚本 import 只有 `node:fs` / `node:path`，**零网络请求**；`--file` 只缩**页面**范围，不缩**源** | 未排期；§0.1 已标「仅离线档」，不拿一档冒充三档 |
| **U2** catalog §3 硬约束：每个标签必须有该页可触发的 `fail` fixture 及其事件证据 | **已关闭（v5.14，v5.15 复核仍成立）** | 本行原写「**缺 A6/A7/A8**」，那是 v5.4 的旧账：三条在 `5f05a3e` + `90bac1f`（v5.5，早于 batch-1 合并 `90a66cb`）就已落地，只是这行没跟着更新。v5.14 按实况逐条复核，v5.15 在 16 页基线上再复核一次：A6 `fixture.evidence-kind`（`scripts/lib/fail-fixtures.mjs:330/346/357/369/384/423`；`silent` 走 `completed` + `quality-gate:*`）、A7 `fixture.coverage-mismatch`（`:725`）、A8 `fixture.map-override`（`:653`）；`grep -n "fail-map" package.json` → EXIT=1 零命中。门 6 现读 `fixtures=19/19`（16 页 **19** 条声明标签全部有门侧实跑证据）。**A6 反向对照（v5.14 E2 自跑，v5.15 未重跑）**：把页 8 的 `quality-gate:stale-memory` 改一字 → 门 6 `EXIT=1`，精确报 `pages.memory.tags.no_eviction_policy.evidence[1]`（打印实际 `terminatedBy=completed` 与事件类型），恢复即绿 | **关闭**：A1–A13 全实现且在 16 页上生效；新页按 §6.0.1 走，不再单独立项 |
| **U3** §6.1 规则 1/2：`oneshot` 基线、无基线只准 `stepRatio`、禁"贵 N 倍" | `可守·未实现`（连字段都没有） | `rg oneshot` 命中两份 docs + 页 16 `fixtures.ts` 的 `ONESHOT` 常量（`{promptChars:17, outputChars:100}`，v5.15 新出现）——**但 `cost` schema 仍无基线位**，门 6 不读它 | 卡 `t_a258adf1`（U3/U5/U13 三条一卡）；本版不预支 |
| **U4** catalog §9.1：标 `silent` 的页必须有 quality-gate fixture | **已关闭（v5.14，v5.15 复核并扩容）** | batch-3 后 **8** 个 `silent` 页各有一条 `guard.block{rule:'quality-gate:*'}` 证据，且都在门 6 实跑下通过：页 1 `chapters-drift` / 页 2 `misrouted` / 页 5 `revision-degraded` / 页 8 `stale-memory`（`aab4b8f`）/ 页 10 `approval-fatigue`（`452419d`）/ **页 12 `self-judge-no-signal`（`c0d6be8`）/ 页 14 `unsupported-by-retrieval`（`d237047`）/ 页 16 `unmeasured-cost`（`8148303`）**；`grep -c '"rule": "quality-gate:' src/registry/fail-fixtures.json` → **8** 条命中 | **由 A6 一并兑现**（反向对照见 U2 行的改字实验）；本条关闭，后续新 `silent` 页由 A6 自动守 |
| **U5** §5/§6：`injected_globals` 必须与页面**实际用到的注入源**一致 | `可守·未实现`（今天碰巧一致） | 只验「字段存在 + 字符串数组」；两页写 `[]` 且恰好都没用 `Date`/`Math`；门 2 快照 **0 个**，没有门把两者对上 | 信号源（fixture/registry）随 U2 关闭已具备；仍等门 2 快照，未排期 |
| **D3** catalog §9.3：`task_id` 只在该页确有「同任务两栏」时才写 | `可守·未实现` | 在 `TOP_KEYS` 内放行，`task_id: chaining-v1` 实测绿 | 预登记，当前无页面写该字段，不扩范围 |
| **U6** §6：`stale:` 必须渲染横幅 | `靠门 3` | 脚本只打 notice；`rg stale src/` 零命中；渲染侧无门 | 门 3 建起来再收，不归门 6 |
| **U7** §6.1：`source: author-estimate` 页面须显示「作者估计，未经实测」横幅 | `靠门 3` | 脚本只打 ⚠️ notice、不改退出码（`e31dbdc` 起）；横幅本身无人守 | 门 3 建起来再收 |
| **U14**（新，v5.14，v5.15 复核行号）§2b「fail marker 禁止子串匹配」在**单测层**仍有残留 | `可守·未实现` | `tests/scenario-gates.test.ts:103/114`（v5.14 时为 `:87/98`，batch-3 四页把行号推后）用 `expect(json(trace)).toContain(expected.{ok,fail}.marker)` —— 正是 §2b（本文档 `:95–97`）明文禁止的子串形态。**v5.14 E2 自跑两条对照**：①把页 9 映射表的 `stale-rule:order-id-format` 改一字 → 门 6 `EXIT=1`（`fixture.no-evidence` 精确指到 `evidence[0]`），而 `tests/scenario-gates.test.ts` **仍绿**；②门 6 早已按类型化证据判（A3/A10），说明守门人守住了、单测层没守住。ok 侧 `toContain(ok.marker)` 同样无类型化兜底（QA 复核 `t_3c11b4fa` 记为 P1，`pre_existing`） | 后续卡（建议 assignee dt-tm）：两处 marker 断言改成读**事件类型 + 字段**（ok 侧断 `terminatedBy === 'completed'` + 该页专属 `note{contains}`/结构事件；fail 侧按 `fail-fixtures.json` 的 `evidence` 逐条比对），并补一条「改一字必红」变异用例。**本卡不动 `tests/**`** |
| **U15**（新，v5.14）§6.1 规则 7「页面措辞不得出现实测」无机器判据 | `可守·未实现`（正则可判） | 规格已写（§6.1 第 7 条末句），脚本零检查。实况（本卡自跑 `rg -n "实测" src/scenarios/*/*/doc.md`）：**全文 20 处命中 12 文件**，拆开是 **12 处 front-matter 的 `cost` 注释**（不进渲染）+ **正文 8 处**；正文里 **5 处非「未实测」/ 4 页**——页 2 `routing/doc.md:63`「mock fixture 实测」、页 3 `parallelization/doc.md:67`「mock 实测 ok 3.8」、页 5 `evaluator-optimizer/doc.md:78`「三档实测」、页 10 `hitl/doc.md:28`「实测 1.0」+ `:63`「实测两档都是 1.0」（QA 在 `t_3c11b4fa` 最先指出 hitl 两处，记为 P2）；另 3 处写「未实测」（页 8/9/4），正是该有的措辞 | 后续卡：先把判据写进 §6.1（`cost.source: mock-fixtures` 的页，正文出现「实测」且其前一字符不是「未」→ 红；front-matter 注释不计），再改页面文案为「mock 实跑」。**本卡不动 `src/**`** |
| **U16**（新，v5.15）catalog §6 硬约束 #2 `framework:no_retry_no_jitter` 无任何实现 | `可守·未实现` | `grep -rn "no_retry_no_jitter" --include='*.ts' --include='*.mjs' --include='*.json' --include='*.vue'` → **零命中**（只存在于 catalog §6 文本）；`grep -rn "retryMax" src/` 与 `grep -rn "maxRetries" src/` → 均零命中（`src/` 里与 provider 相关的只有 `src/runtime/mock.ts:1` 的一句注释）；`tests/**` 无一条用例断言「框架配置重试次数 = 1、provider = mock」。三个框架页（4 orchestrator-workers / 11 supervisor / 15 durable-run）都缺这条守卫 | 后续卡（建议 dt-tm，可与 U11 同卡）：先判这条**能否被观测**——① 框架适配层能读到配置 → 给三页的注入配置加可读字段（`retryMax` / `provider`）并断言；② 读不到 → **在 catalog §6 把该条降级为「框架栏设计约束（无机器判据）」并写明理由**。两条都不做，等于让规格自己变成假证据（与 §6.0「没有断言的门不认」同一口径）。本卡不动 `src/**` |

**登记为不可守的三条**（写在此处是为了让上表能被清空，而不是被它们长期占据）：

| 规则 | 为什么机器守不住 | 归谁 |
|---|---|---|
| `verified` 由脚本机器写入、禁止手填 | 门只能看到字段值，拿不到"谁写的" | 靠流程（写入口收在脚本内） |
| §6.1 规则 1 的**措辞**禁句（"贵 N 倍"） | 正文自然语言，机器判不了 | 人审 / 门 3 |
| §6.1 规则 5、6 的**显示口径** | 同上，属界面渲染观测 | 门 3 |

**文案纪律**：报错文案里列出的枚举/规则，必须是代码真在比的东西。出现"文案列了枚举、代码没比"（D1 的原始形态），按缺陷处理，不按文案问题处理。

### 6.1 成本：三个数分开命名（v5，采纳 AIM §7.6/§7.7）

**一个 ratio 装不下三件事**，必须分开命名、分开显示：

| 数 | 问的问题 | 分母 |
|---|---|---|
| `stepRatio` | 这个模式**内部**越走越贵吗 | 本页第一次调用 |
| `premiumRatio` | **用它比不用它**贵几倍 | `fixture.oneshot`（同任务单次直调基线） |
| `workRatio` | 它有没有在空转（`spinRatio`：`handoff 次数 / max(1, llm.call 次数)`，见 catalog §9.2） | 模型调用次数 |

规则：

1. **没有 `oneshot` 基线的页只准显示 `stepRatio`**，措辞必须是"步进放大"，**禁止**出现"比单次调用贵 N 倍"。
2. `oneshot` 由 fixture 声明（确定性、可快照），不来自实时测量。
3. **跨页可比性由 `task_id` 决定**：只有 `task_id` 相同的页面之间才允许出现对比句；不同 `task_id` 的数字不得并列比较（3.4 vs 2.2 读出来的只是"两个任务不一样"）。
4. **取整陷阱**：`charRatio` 保留一位小数，故"相等"类不变式必须比 `promptChars`/`outputChars` 的**原始和**，不比取整后的比值（2.24 vs 2.26 → 2.2 vs 2.3 会假红）。
5. **成本 ≠ 工作量**：`workRatio` 存在的唯一理由就是这条——supervisor 的 fail 态是 18 次分派 / 1 次模型调用，界面若只显示一个成本数，读者会以为"模型被调了 18 次"。
6. **可追性**：页面上每个数字必须能追到是哪个 ratio（§3 的 `data-ratio` 契约），否则三种缺口混进一个数字，门照样绿。
7. **`source` 取值枚举（PM 定，闭集）**：`catalog-v1` / `<URL>` / `author-estimate` / `mock-fixtures`。
   **实现状态：已实现（`e31dbdc`）**，PM 独立复现三例均 `EXIT=1` 且违规行只有 `cost.source` 一条：`my-guess`（保留 `range`）、`measured:true`+`value`+`mock-fixtures`、`measured:true`+`value`+`my-guess`。
   `mock-fixtures` = 数字来自本页 fixture 在 mock 下的**实跑**（确定性、可复现），不是作者估计；
   它必须与 `measured: false` + 区间同时出现（mock 数字不许冒充实测），且页面措辞不得出现"实测"。
   依据：两页现有 `cost.source` 已是 `mock-fixtures`（prompt-chaining 3.4/5.9、supervisor ok 2.2 / fail 1.0），
   枚举不收它，就等于门上放行了一条规格里没有的值。

```
cost:
  unit: char-ratio          # mock 阶段只能 char-ratio；接真模型 usage 才可 token-ratio
  measured: false
  range: [3, 10]            # measured:false 只准区间
  source: catalog-v1        # 或 URL；写 author-estimate 时横幅显示"作者估计，未经实测"
```

## 7. 门 7 · 范围守卫

- `scope:deps-allowlist`：`dependencies` 必须是白名单**集合**（当前 `vue`, `sucrase`, `@langchain/langgraph`）。
  加包 = 改本文件 = PM 签。
- `scope:no-server-runtime`：禁运行期依赖与产物出现 server 入口。dev 中间件白名单只有 `vite.config.ts`。
- `bundle:first-load-gzip` ≤ **150 KB**（基线 31.4）
- `bundle:worker-gzip` ≤ **60 KB**（基线 47.25）
- `bundle:framework-chunk-gzip` ≤ **380 KB**（基线 311.4，余量 22%）—— 采纳 TM 的实测重钉，原 420 作废。
- `bundle:handwritten-pages-exclude-framework`：由 §3 的 `e2e:no-framework-chunk-on-handwritten` 兑现。
  **加载面与体积分开立门**：前者防"改回动态 import 让所有页背负框架"，后者防"框架自己发胖"。

20 页补齐后按实测重钉，改数须改本文件。

### 7.1 条件门（预登记，未生效）

触发条件：本站公开部署且服务端执行任何外部可控输入 → `scope:no-server-runtime` 作废，替换为：

| 断言 | 触发 | 期望 |
|---|---|---|
| `sandbox:no-net-egress` | 连 8.8.8.8:53 | 失败且错误可读 |
| `sandbox:no-fs-escape` | `open("/etc/passwd")` | 失败 |
| `sandbox:no-proc-spawn` | `os.system("id")` | 失败 |
| `sandbox:resource-cap` | 8 GB 分配 / 死循环 | 被 kill，`terminatedBy` 确定 |
| `sandbox:run-isolated` | 第一轮写，第二轮读 | 读不到 |

### 7.2 类型门（预登记，未生效）

`tsc -p tsconfig.json --noEmit` 当前 **8 个既有错误**（实测，退出码 1）：
`src/main.ts` ×1、`src/runtime/core.ts` ×1、`src/scenarios/orchestration/supervisor/scenario.ts` ×4、`tests/spine.test.ts` ×2。
门 6 那一切片**不碰**这些文件（TM 只加了 `@types/node` + `scripts/verify-docs.d.mts`，零新增错误），所以不把 typecheck 塞进门 3，也不顺手扩到既有债务上。

预登记形态（基线清零后才生效）：`pnpm typecheck` 独立入口 + 一张**错误数不增加**的基线门；清零前任何"接入即红"的门都只是把红当常态。

| 断言 | 触发 | 期望 |
|---|---|---|
| `type:no-new-errors` | 改任一 `.ts` | 错误数 ≤ 基线（当前 8，清零后 0） |
| `type:gate-scripts-clean` | 改 `scripts/**` | 该路径错误数必须为 0（不等基线） |

## 8. 授权边界（/yolo）

自主执行：切片推进、测试补齐、依赖白名单内加包、路由与页面骨架、文档源采集、`docs/` 设计文档、
页面交互（只要同时配上门）。
仍须确认：**对外发布/公开 URL**、**引入后端或数据库**、**超白名单运行期依赖**。

## 9. 变更记录

| 版本 | 变更 | 依据 |
|---|---|---|
| v1–v3 | 见历史提交 | — |
| v4 | 门 4/5 改宿主契约；§7.1 预登记五条隔离门；`limit` 拆两条；门 2b 加 `fail_kind`；成本改元组 | QA 宿主耦合批评、TM 实现、AIM §7/§8 |
| v5 | 新增 `schema:budget-exhaustion-typed`（预算耗尽必须类型化，不改 enum）；门 2b 禁子串匹配；门 3 增 `no-framework-chunk-on-handwritten` 与 `data-ratio` 契约；成本拆 `step/premium/work` 三数 + `task_id` 可比性 + 取整规则；体积门补 `framework-chunk ≤380`；白名单加 `@langchain/langgraph` | TM `bd581a7`（3′ 落地、双 worker 入口）、AIM 的分母/空转/取整实测、PM 复核 `core.ts:59` 把预算耗尽混进 `error` |
| v5.1 | 门 6 落地（`260f62e`）：§6.0 入口契约 + 反向门第二层（§1/§2 ⊆ §3）+ 四类红用例下限 + 四项收紧；§6.1 第 7 条 `source` 闭集加 `mock-fixtures`；§7.2 类型门预登记（基线 8 错，未生效）；`--now` 禁 shell 拼接，改脚本内 `--now-today` | TM 门 6 交付与 21 条用例；PM 实测 `tsc --noEmit` = 8 错 / 退出码 1，四文件均非门 6 范围 |
| v5.2 | §0.1 门 6 与测试基线按 `271c764` 重写；§6.0 加 flag 冲突条款（两 flag 同给 → 退出码 2）与**已知未守规则表**（D1 source 闭集/配对未实现、D3 `task_id` 无守卫）+ 文案纪律；§6.1 第 7 条标「实现状态：未实现」；把"总结论随 `now=` 一起引用"写进门 6 报告口径 | TM `271c764`（51/51）；QA 复验 D1/D3 与 8 个红用例；PM 独立复现：`source: my-guess` 绿、`measured:true`+`value`+`mock-fixtures` 绿、两 flag → `EXIT=2` |
| v5.3 | D1 关闭：§0.1 门 6 改「**仅离线档**」并带 U1；§6 三档表加「实现状态」列（离线 ✅ / 路径触发 ⚠️ 缩源未实现 / 在线全量 ❌）；§6.1 第 7 条改「已实现（`e31dbdc`）」；差距登记表重构为带**可守性**四列，收 U1–U5 + D3 + U6/U7（`靠门 3`），并单列**不可守三条**；目标改为「`可守·未实现` 栏空」 | TM `e31dbdc`（56/56）；QA 扫出 U1–U6 并复核 D1；PM 独立复现 D1 三例（`EXIT=1`，违规行仅 `cost.source`）+ 用 `import` 清单确认脚本零网络、不读 registry/fixtures |
| v5.4 | 新增 §6.0.1 U2 验收判据 A1–A10（PM 签）；**A6 修订 catalog §9.1 实现口径**：映射表条目带可选 `fail_kind`，`silent` 走 `completed` + `quality-gate:*` 分支，废除"每条标签一律 notEquals: completed"；§6.0 加 `--fail-map` 契约（仅测试注入面、入口禁用）与 JSON 定位口径（line 恒 1、以 field 为准、不加行号索引）；A7 要求"跳过"与"跑了 0 条"在输出里可区分 | TM `54bc833`（76/76，A1–A5/A10）；QA 复核 D1 签 + 提 U2-1/U2-2/U2-3；PM 独立复现：合规 silent 条目被 `fixture.evidence-weak` 拒（P0 属实）、仓外 `--file` 打 notice 后整层跳过且汇总与"跑了 0 条"同句（故把 QA 的"静默跳过"更正为"豁免有声明、但状态不可区分"） |
| v5.5 | A1–A10 落地：§6.0.1 加**实现状态**行（A1–A8/A10 `5f05a3e`+`90bac1f`，A9 变异用例已有）；新增 **A11 多档页**（`fixture` 闭集扩为 `/^fail[A-Za-z0-9]*$/`、trace 按 `(pageId, fixture)` 建键、`checkEvidence` 按标签自己的 fixture 取 trace、doc 含 silent ⇒ 至少一条非 `fail` 专项档）；登记表加 **U8**（多档页不可表达，机制是 `FIXTURES_TONES` 单值 + `traces[pageId]` 按页覆盖） | TM 卡 `t_08b1cc9d` 交付（99 条主树基线）；QA 子卡 `t_583a9feb` 四条判据实质全过、指出卡文期望值写错一处、并实测出 U8（`fail_kind: [silent, mechanism]` 自建页必红）；PM 复核：`npx vitest run` 11 文件/194 ≠ `--exclude '.worktrees/**'` 6/99（TM 的虚报一倍属实）、门 6 `fixtures=2/2` 绿、源码确认 `traces[pg.pageId]` 按页覆盖是 U8 的机制 |
| v5.9 | 新增 **A12**（`mechanism` 必带定位证据 + `guard.block` 匹配 fail-closed，顺序先 fail-closed 再下限），并裁 `model-flake` 不框（单 trace 证明不了抖动）；登记表加 **U9**（model-flake 证据形态，`靠后续设计卡`）与 **U10**（`fixtures.ts` 的 `expect` 字段 = 死规格源，删除）；catalog §9.1 页 1 改 `mechanism + silent` | dt-aim 实测 mechanism 侧假绿（删 `guard.block` 只留 `notEquals` → 门绿 EXIT=0）并指出 `:54` 与 `:53` 注释相反；TM 独立读码确认根因在 `:54` 并把 `model-flake` 排除理由收窄（能表达 ≠ 能证明）；PM 复核 registry 两页均超下限，零回归 |
| v5.10 | **A12 实现并合并**（`20e1fe6`，合并 `8851005`）：`evidenceHolds` 的 guard.block 改 `isStr(ev.rule) && e.rule === ev.rule`（堵 `undefined === undefined`），`checkKinds` 给 `mechanism` 加 `hasLocator` 下限（`guard.block{rule}` / `note{contains}`，空壳在形状层 `fixture.evidence` 与形态层 `fixture.evidence-weak` 各拒一次）；§0.1 门 6 改 A1–A12、基线改 **9 文件 / 121 条**，未闭合项显式列 U1/U9/U10；§6.0.1 实现状态补 A12 | `wt/t_da890410`（dt-tm）交付后编排会话合并并独立复现：`npx vitest run` 9/121 全绿、`gate:docs --now 2026-11-08` → `fixtures=2/2` EXIT=0、`pnpm build` 613 ms；反例两枚均红且违规码正确（真表去掉 `guard.block` 只留 `terminatedBy` → `EXIT=1` 仅 `fixture.evidence-weak`；换空壳 `{kind:'guard.block'}` → `fixture.evidence` + `fixture.evidence-weak`、`fixtures=0/2`），恢复真表 → 绿 |
| v5.8 | A11 + A7.1 **已实现并合并**（`442bcee`）：`fixture` 形态闭集、trace 按 `(pageId,fixture)`、`checkEvidence` 按标签取、对称覆盖、`run-failed` 按标签扣除且定位改指 `fixtures.ts` 的导出、无归因 N<M 开火 `coverage-mismatch`。**撤回 v5.7 的归因等式**（其前提"无归因分支不可达"被证伪：`runPage → undefined` 就是可达路径，红用例 `tests/multi-tone.test.ts:299`）；U8 从登记表删除（D1 同例）；测试基线改 **8 文件 / 117 条**；§0.1 门 6 行改为"A1–A11 全部实现，未闭合仅 U1" | PM 合并 `wt/t_a1efd818`（`c84bbb4`）+ `wt/t_d26af09e`（`9d164d0`）后重跑：8 文件 / 117 条全绿、`fixtures=2/2` 绿、`.worktrees/` 已进 `.gitignore` 且有用例守卫。**两张卡 done 时分支都未合并**——completion-contract=local-only 的语义是 worker 只提交到 worktree 分支，合并与合并后复跑是 PM 的活 |
| v5.7 | **A7.1 守恒口径改写为"归因等式"** `ran + Σaccounted === expected`（每条归因违规带 `accounted`；不成立 → `fixture.counts-drift` 且打印三数），取代 v5.6 的"归因穷尽"——后者在端到端上不可达（QA 追码：N<M 成因恰好只有三条，故"无归因"分支是死断言）；A11 细则第 4 条注明**多值页必填 `fail_kind` 已在 `checkKinds` 实现**，只补"每档至少一条标签归属" | QA 认 (b) 标签级并给出唯一期望值（`2/3` + 一条 `run-failed` + 无 `coverage-mismatch` + `file=fixtures.ts`）；PM 复核 `checkKinds:206` 确认多值页必填已存在，撤回"成本 4 行"里重复的那一半 |
| v5.11 | 新增 **A13**（`model-flake` 必须有可判别的对照证据）：条目级 `also` / `diverges` 两字段；判别器闭集 = `terminatedBy` / `event-count:<结构事件类型>` / `guard.block.rule`（`outputChars` 仅辅助、不得单独声明）；六条断言 + 六个违规码（`fixture.flake-pair` / `no-evidence` / `pair-input` / `pair-identical` / `pair-undeclared` / `pair-weak`）；四条不变量（trace 键不扩、`also` 不产生标签覆盖、A5 只看主档、零 schema/零 runner 契约变更）；登记表 **U9** 由「靠后续设计卡」改 **`可守·未实现`（规格已签，等落地）**并给出关闭条件；新登记 **U11**（`llm.call` 无内容标识 ⇒ 同输入只到"等长"，接 proxy 档前必做）、**U12**（多 `fail_kind` 页标签数不足；PM 裁定页 6 的第二标签复用 `no_termination_condition`，词表 15 条不变；页 1/5/12 由 batch-1 按同一规则提出、PM 逐条签，不许自造新词）、**U13**（页 13 的 `silent` 侧待判）；合并 `docs/u9/`（`ffb82d3` → 合并 `efcf89a`） | 设计卡 `t_806ca133`（dt-aim）交付后 PM 按 Round 2 执行视角独立复跑验收：`node docs/u9/probe.mjs` EXIT=0（①两档相同→拒 / ②有差异未声明→拒 / ③一致→过 + 附1–3）、`--mutate` EXIT=1、`npx vitest run` 9 文件 / 121 条全绿、`gate:docs --now 2026-11-08` → `fixtures=2/2` EXIT=0、`git diff --stat master...HEAD` 仅 `docs/u9/` 三文件（+739，无越界）；判据引用的 E3 链逐条读码复核成立（`core.ts:58–60` 到上限即抛、`:96–98` 收成 note、`fail-fixtures.json:24` supervisor 同款、`fail-fixtures.mjs:74–79` `hasLocator` 接受 `note{contains}`）；Round 1 三条必修（页 6 mechanism 证据形态、A13.2 收敛为单码 + 语义表补齐、页 7 具名包装写成硬要求）逐条复验已落地 |
| v5.12 | **A13 实现并合并**（`f453e1c`，合并 `6495a97`）：`fail-fixtures.mjs` 加判别器闭集 + `diffSet` / `sameInput` / `checkFlakePairs`（A13.1–A13.6，报错打印实际 `D`）、`tones` 并入 `also`（trace 键不扩）、`tests/flake-pair.test.ts` 17 条；页 6/7/13 三页 + catalog §1 行 6 第二标签；§0.1 门 6 改 5 页 / A1–A13、基线改 **10 文件 / 156 条** 与 `fixtures=6/6`；登记表**删除 U9**（关闭条件达成），U12 记页 6 已补、页 1/5/12 待 batch-1，**U13 裁定**保持页 13 `model-flake`、`silent` 侧另开卡 | 实现卡 `t_4a09b279`（dt-tm）交付后 PM 按 Round 1 制品视角独立复验：`npx vitest run` 10 文件 / 156 条全绿、`gate:docs --now 2026-11-08` → 5 页 `fixtures=6/6` EXIT=0、逐页 `--file` 三页各绿、`pnpm build` 441 ms；四类反例（删 `diverges` 一项 → `pair-undeclared` 并打印 `D=[event-count:guard.block,guard.block.rule,outputChars,terminatedBy]`；`diverges` 改一字 → `pair-undeclared`；mechanism 带 pair → `flake-pair`；闭集外 `note.text` → `pair-weak`）在新实现上 EXIT=1、把同一批表喂给**旧实现**（`master:scripts/lib/fail-fixtures.mjs`）全部 EXIT=0 绿 ⇒ 判据确为新增；`pair-identical` 由端到端副本页用例复跑（EXIT=1 且违规仅 1 条）；与探针判定等价改用**差分实验**复核（探针 6 组假 trace 喂落地 `checkFlakePairs`，结论与码逐组一致）；改动面越卡文一处：`scripts/lib/fail-fixtures.d.mts`（新导出类型）与 `src/registry.ts`（三页注册，registry↔表↔目录同集用例要求），实现者已在 `scope_deviations` 申报，接受 |
| v5.13 | **batch-1 四页 + 门 1 两条收口，文档按真值重写**：页面 **5 → 8**（`90a66cb` 合并 batch-1：页 2 routing `fa2393f` / 页 3 parallelization `29b277a` / 页 5 evaluator-optimizer `f495606`，页 1 加 `failSilent` 档 `ca721a0`）；`fixtures` 口径 **6/6 → 11/11**（分子 = 8 页**声明标签总数 11 条**，不是 fixture 数）；`fixtures.ts` 的 `expect` 字段删除、**U10 关闭**（`9ec51a6` / 合并 `90a66cb`）；门 1 `schema:budget-exhaustion-typed` 实现（`19d01ad`：上限路径直接 push `guard.block{rule:'steps-over-max'}`、`validate` 加 typed 判据）与 §1.2 静态门绑 registry（`e46c93a`）；§0.1 门 1 / 门 2b / 门 6 / 测试基线四行按实跑真值重写（基线 **10 文件/156 条 → 11 文件/199 条**，`pnpm build` 464 ms，首屏 44.09 / worker 46.98 / 框架 304.92 KiB gz）；**U12 收口**：页 1 第二标签 `no_schema_retry`、页 5 第二标签 `no_termination_condition`（均取自 §3 现有 15 条，零新增词；页 12 建页时适用同一规则）；**U13 处置**：页 13 保持 `model-flake`，`silent` 侧开卡（标题/判据/依赖写在登记表，本卡不建卡）；**A13 与 batch-1 判据并存**：A1–A13 全部保留、`scripts/lib/fail-fixtures.mjs` 一字未改，三条撞预算标签的证据从 `note{contains}` 升级为 typed `guard.block{rule:'steps-over-max'}`（更严，非放宽） | 文档收口卡 `t_3768b478`（dt-pm）在 master `19d01ad` 基线上实跑：`npx vitest run` → `Test Files 11 passed (11)` / `Tests 199 passed (199)`；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：8 页，词表 15 条，fixtures=11/11，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 464ms`（另一次 481ms）；`rg -n "expect:" src/scenarios --glob '**/fixtures.ts'` 零命中（EXIT=1）。两条变异本卡独立复现（E2）：删 `core.ts` 的 `events.push` → `Tests 22 failed` 且门 6 EXIT=1 精确指到 evaluator-optimizer / react / supervisor 的 `no_termination_condition`；从 `src/registry.ts` 撤一页 → `expected 7 to be 8` + 期望表缺键，2 failed（恢复后 199/199 + 门 6 绿，工作区 0 dirty）。改动面仅 `docs/` 两文件（`git diff --stat master...HEAD`）。**残余**：`docs/u9/README.md:31/:212–214/:337` 仍以 E3 断言"步数上限耗尽**不是** `guard.block`"，已被 §1.1 落地推翻；按本卡改动面约束未动该文件，留单独文档修订卡 |
| **v5.14** | **batch-2 四页落地 + 文档按真值重写**：页面 **8 → 12**（合并 `e5f2704`）；`fixtures` 口径 **11/11 → 15/15**（分子 = 12 页**声明标签总数 15 条**，不是 fixture 数）；§0.1 门 2b / 门 6 / 测试基线三行按实跑真值重写（门 2b **12/20 页**＝手写 10 + 框架 2、基线 **11 文件 / 199 条 → 227 条**、`pnpm build` 444 ms、首屏 **53.47** / worker **47.68** / 框架 **305.62** KiB gz）；门 1 §1.1 / §1.2 的 ✅ 在 12 页基线重跑变异复核；**U2 / U4 关闭**（A6/A7/A8 早已落地、5 个 `silent` 页均有 quality-gate 证据）；新登记 **U14**（§2b 子串断言在 `tests/scenario-gates.test.ts:87/98` 残留）、**U15**（§6.1 规则 7 措辞无机器判据）；U12 / U13 行里的 `fixtures=` 数字同步为现值 15/15 与补完页 13 后的预期 16/16 | 文档收口卡 `t_1397706f`（dt-pm）在 master `e5f2704` 基线上实跑：`npx vitest run` → `Test Files 11 passed (11)` / `Tests 227 passed (227)`；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：12 页，词表 15 条，fixtures=15/15，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 444ms`（另两次 440 / 452 ms，master 上复跑 452 ms）；`gzip -c dist/assets/*` 实测 54,014 / 48,827 / 312,953 B。**四条变异本卡独立复现（E2）**：①删 `src/runtime/core.ts` 的预算 `guard.block` push → `Test Files 9 failed / 2 passed`、`Tests 22 failed / 205 passed`（共 227），门 6 `EXIT=1` 且 3 条 `fixture.no-evidence` 精确指到 evaluator-optimizer / react / supervisor；②从 `src/registry.ts` 撤页 `self-consistency` → `expected 12 to be 11` + 期望表集合不等，`scenario-gates` 2 failed；③页 9 映射表 `stale-rule` 改一字 → 门 6 `EXIT=1` 而 `tests/scenario-gates.test.ts` 仍 30/30 绿（U14 的证据）；④页 8 `quality-gate:stale-memory` 改一字 → 门 6 `EXIT=1` 精确报 `evidence[1]`（U4/A6 的证据）。四条恢复后 `Tests 227 passed (227)` + 门 6 绿，两树 `git status --porcelain` 空。改动面仅 `docs/` 两文件（`git diff --stat master...HEAD`） |
| **v5.14 · 页 4** | **orchestrator-workers 落地**（`02092c2`）：**框架页**（`@langchain/langgraph`）/ 标签 `unplannable_subtasks`（`mechanism`）/ fail 档 `fail`；两态 = ok `completed` + `note{marker:归并通过 3 个子任务}`，fail `guard.block{rule:'unplannable-subtasks'}` + `terminatedBy≠completed` + `note{contains:'marker:返工 1 个子任务'}`；cost `mock-fixtures` 区间 [5.3, 5.5]（4 次调用） | 卡 `t_db236f85`（dt-im）交付，QA `t_3c11b4fa` 自建探针冷跑读字段（非子串）复核两态成立；门 6 的 `fixtures=15/15` 涵盖本页 1 条标签 |
| **v5.14 · 页 8** | **memory 落地**（`aab4b8f`）：**手写页** / 标签 `no_eviction_policy`（`silent`）/ fail 档 `failSilent`；两态 = ok `completed` + `note{marker:记忆命中 7 天}`，fail `terminatedBy=completed` + `guard.block{rule:'quality-gate:stale-memory'}` + `note{marker:记忆未命中 7 天}`（`memory.read{turn-4,hit:false}`）；cost 区间 [3.6, 3.9]（ok 4 次 / failSilent 6 次调用） | 同上；本页是 U4 关闭的直接证据（`silent` 页有 quality-gate 证据），本卡用它做 A6 反向对照（rule 改一字 → 门 6 `EXIT=1`） |
| **v5.14 · 页 9** | **guardrails 落地**（`8ccdd27`）：**手写页** / 标签 `stale_rule_definition`（`mechanism`）/ fail 档 `fail`；两态 = ok `completed` + `note{marker:放行 ORD-1024}`（旧格式放行），fail `guard.block{rule:'stale-rule:order-id-format'}` + `terminatedBy≠completed` + `note{marker:误杀 合法订单号 A-2024}`；cost 区间 [1, 1.5]（ok 2 次 / fail 1 次调用） | 同上；本卡用本页 `rule` 改一字做 U14 的对照实验（门 6 红、`scenario-gates` 仍绿） |
| **v5.14 · 页 10** | **hitl 落地**（`452419d`）：**手写页** / 标签 `approval_fatigue`（`silent`）/ fail 档 `failSilent`；`hitl.ask` / `hitl.answer` 成对出流；两态 = ok 4 真 1 假 + `note{marker:审批有驳回 1/5}`，fail 5×`approved:true` + `note{marker:审批全放行 5/5}` + `guard.block{rule:'quality-gate:approval-fatigue'}`（`terminatedBy=completed`）；cost 区间 [1, 1.1]（审批是人时、不进字符比） | 同上；QA 附带指出本页正文 `:28`/`:63` 两处「实测」措辞（§6.1 规则 7）→ 本卡登记 **U15**（不动 `src/**`） |
| **v5.15** | **batch-3 四页落地 + 16 页文档收口**：页面 **12 → 16**（`c0d6be8` 页 12 / `d237047` 页 14 / `7da7c5c` 页 15 / `8148303` 页 16 —— 四个提交在 master 上**线性落地**，没有 batch-3 合并提交）；`fixtures` 口径 **15/15 → 19/19**（分子 = 16 页**声明标签总数 19 条**，不是 fixture 数）；§0.1 的门 1 / 门 2b / 门 6 / 测试基线四行按 16 页实跑真值重写（门 2b **16/20 页** = 手写 13 + 框架 3；基线 **11 文件 / 227 条 → 255 条**；`pnpm build` **467 ms**；首屏 **64.42** / worker **49.04** / 框架 **306.99** KiB gz，`gzip -c dist/assets/*` 合计 430,304 B）；§1.1 / §1.2 的门 1 ✅ 在 16 页基线重跑变异复核；**门 2 / 3 / 4 / 7 只按实况写、不预支**（门 2 = 0，待 `t_eba01e68`；门 3 = 0，用户裁定不做 Playwright E2E、轻量版 `tests/gate3-lite.test.ts` 待 `t_d5c26028`；门 4 = 0/5，已归档推迟；门 7 = 0，三条 `bundle:*` 当前只报告不阻塞）；catalog §1/§2 十六行全部标「已落地」并给 doc 路径，§9.1 补页 12/14/15/16 备注；**U2 / U4 复核仍成立**（U4 扩到 **8** 个 `silent` 页）、**U12 收口**（页 12 单档 `silent`，无需第二标签）、U13 指向已建卡 `t_a258adf1`、新登记 **U16**（`framework:no_retry_no_jitter` 零实现）、U14 行号同步为 `:103/:114` | 文档收口卡 `t_5b3c3fad`（dt-pm）在 master `8148303` 基线上实跑：`npx vitest run` → `Test Files 11 passed (11)` / `Tests 255 passed (255)`；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：16 页，词表 15 条，fixtures=19/19，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 467ms`（ff 落 master 后复跑 **495 ms**，产物字节相同）；首屏三件实测 241 / 513 / 65,218 B，worker 50,220 B，框架 314,353 B。两条门 1 变异本卡独立复现（E2，恢复后工作区干净）：①删 `src/runtime/core.ts` 的预算 `guard.block` push → `Test Files 9 failed / 2 passed`、`Tests 22 failed / 233 passed (255)`，门 6 `EXIT=1` 且 3 条 `fixture.no-evidence` 精确指到 evaluator-optimizer / react / supervisor；②从 `src/registry.ts` 撤页 `self-consistency` → `expected 16 to be 15` + 期望表集合不等，`scenario-gates` 2 failed / 34 passed。改动面 = `docs/` 两文件 + `tests/verify-docs.test.ts` **一处**（反向门用例的行 11 锚定从「写死整行」改成「行 11 最后一个单元格」正则 —— 因 §1/§2 表格新增 `落地` / `doc` 两列；语义与断言目标不变，**越卡文「只含 docs 两文件」的这一处已在交付里申报**）。**本版只记录、未修复的缺陷**：页 12↔页 5 两条互链各少一级 `../`（404）、页 15 `doc.md:80`「6 个 `step`」实测为 5 —— 两条都在 `t_45e363a0` 修；页 12 `fail_kind` 单档 `silent` 与 §9.1 row 12 的 `silent + mechanism` 冲突，**待裁**（本卡不拍板） |
| **v5.15 · 页 12 / 14 / 15 / 16（四条一记）** | **batch-3 四页一条，哈希即上行的四个提交**：<br>· **页 12 reflection**（`c0d6be8`，手写）：`silent` / `same_source_judge_no_signal` / fail 档 `failSilent`；fail 证据 = `terminatedBy=completed` + `guard.block{rule:'quality-gate:self-judge-no-signal'}`（`scenario.ts:52`）。**与页 5 的对照关系**：两页共用同一条标签、是互补的两半 —— 页 5 演「同源裁判给的只是噪音」，页 12 演「噪音的来源是缺外部判据」（任务卡带外部可核验判据 → 外部校验这一支收敛；没有 → 同源自评 `score=10` 而稿子缺监控）。对照节两边 `doc.md` 都已写；**但互链路径各少一级 `../`（实际指向不存在的目录 → 404），缺陷在 `t_45e363a0` 修，本版不记为已落地**。<br>· **页 14 RAG**（`d237047`，手写）：`silent` / `unsupported_by_retrieval` / `failSilent`；fail 证据 = `completed` + `guard.block{rule:'quality-gate:unsupported-by-retrieval'}`（`scenario.ts:42`），无据判定由 `unsupportedNumbers()` 数答案里的数字，不靠文案子串。<br>· **页 15 durable run**（`7da7c5c`，框架）：`mechanism` / `non_resumable_state` / `fail`；fail 证据 = `error` + `throw`（`scenario.ts:90`）+ note「检查点不可解析 重跑 3 步」，证据是 `parseCheckpoint()` 反序列化失败，不是「崩了」这件事实本身。（该页正文 `doc.md:80` 写「6 个 `step`」、实测 5 —— 缺陷待 `t_45e363a0` 修。）<br>· **页 16 成本预算**（`8148303`，手写）：`silent` / `unmeasured_cost` / `failSilent`；fail 证据 = `completed` + `guard.block{rule:'quality-gate:unmeasured-cost'}`（`scenario.ts:39`）；页面三个比值全由 `costBreakdown(events)` 从 `llm.result.outputChars` 算出，`fixtures.ts` 的 `oneshot` 只是 `premiumRatio` 的分母（不来自测量） | 卡 `t_5b3c3fad`（dt-pm）；QA 复核 `t_532e5853` 结论「阻断项 0」，其 D1（互链）/ D2（step 计数）两条必修进 `t_45e363a0`、D3（§9.1 row 12）待 PM 裁；门 6 `fixtures=19/19` 涵盖四页各 1 条标签 |
