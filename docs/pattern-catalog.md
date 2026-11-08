# 模式目录 v1.0（AIM 维护；大纲真源）

用途：为 20 页场景提供**大纲真源**。任何一页必须能映射到 `events.schema.json` 的类型白名单；
映射不上的模式不写页，或先改契约。**契约即大纲**，不要先长页面再补事件。

口径（与 `docs/acceptance-gates.md` v2 对齐，冲突以 v2 为准）：

- **成本量级** = 相对**基准调用**的**字符比**（不是 token 比，见 §7）。
  基准 = 同一任务、单次直调、同模型的一次 `llm.call` + `llm.result` 输入输出字符和。
  行与行之间的倍数**只有分母相同才可比**，不同任务的倍数不许横向比较。
  页面出现倍数受 `cost_measured` 约束：`false` 时只准写区间并带 `source`，**禁止单值**（§7）。
- **能力依赖** = 该模式成立所需的最低模型能力；达不到就降级到更朴素的方案（规则/模板/单次调用）。
- **fails_when** = 受控词表标签（§3），落成 `doc.md` front-matter 字段，缺则 `docs:frontmatter-schema` 红。

## 1. 核心模式（10 页）

| # | 模式 | 事件类型 | 能力依赖 | 成本量级（未实测） | fails_when 标签 |
|---|---|---|---|---|---|
| 1 | prompt chaining | `step` `llm.call` | 指令遵循 | ≈N×（N=链长） | `no_checkpoint_between_steps` `no_schema_retry` |
| 2 | routing | `step` `llm.call` | 分类可靠性 | ≈1.1× | `ambiguous_class_boundary` |
| 3 | parallelization | `step` `llm.call` | — | ≈K×（K=分支） | `hidden_branch_dependency` |
| 4 | orchestrator-workers | `handoff` `step` `llm.call` | 规划能力 | ≈5–15× | `unplannable_subtasks` |
| 5 | evaluator-optimizer | `step` `llm.call` `note` | **可验证裁判信号** | ≈3–10× | `same_source_judge_no_signal` `no_termination_condition` |
| 6 | ReAct（工具循环） | `tool.call` `tool.result` `step` | function calling | ≈3–10× | `unverifiable_tool_result` `no_termination_condition` |
| 7 | 结构化输出 | `llm.call` `guard.block` | 格式约束 | ≈1.2× | `no_schema_retry` |
| 8 | 记忆（写/读） | `memory.write` `memory.read` | 检索质量 | ≈+1× 写 / +1× 读 | `no_eviction_policy` |
| 9 | 护栏 / 守卫 | `guard.block` `note` | — | ≈0 | `stale_rule_definition` |
| 10 | HITL | `hitl.ask` `hitl.answer` | — | 人时 | `approval_fatigue` |

## 2. 组合 / 进阶（6 页，必须建立在核心页之上）

| # | 模式 | 事件类型 | 关键前提 | fails_when 标签 |
|---|---|---|---|---|
| 11 | supervisor | `handoff` `step` | 子 agent 边界清晰 | `no_termination_condition` |
| 12 | reflection | `step` `note` | **必须与 #5 同页对照**：有外部信号 vs 无 | `same_source_judge_no_signal` |
| 13 | self-consistency | `step` `llm.call` | 采样真独立 | `correlated_samples` |
| 14 | RAG | `tool.call` `tool.result` `note` | 检索命中率可测 | `unsupported_by_retrieval` |
| 15 | durable run | `run.start` `run.end` `step` | 崩溃可恢复 | `non_resumable_state` |
| 16 | 成本/延迟预算 | `llm.call` `llm.result` `note` | 需 `llm.result.outputChars` | `unmeasured_cost` |

## 3. fails_when 受控词表（新增标签要改本节）

`no_checkpoint_between_steps` `ambiguous_class_boundary` `hidden_branch_dependency`
`unplannable_subtasks` `same_source_judge_no_signal` `unverifiable_tool_result`
`no_schema_retry` `no_eviction_policy` `stale_rule_definition` `approval_fatigue`
`no_termination_condition` `correlated_samples` `unsupported_by_retrieval`
`non_resumable_state` `unmeasured_cost`

**变更记录**

- 2026-11-08（PM 签）：新增 `no_termination_condition`，同时移除 `unclear_agent_boundary`。
  理由：supervisor 页唯一可触发的 fail 是**永不终止 → `steps-over-max:40`**（`src/scenarios/orchestration/supervisor/fixtures.ts` 的
  `expect.marker` 即此值），`unclear_agent_boundary` 描述的是设计期属性，页面上无法被 fixture 触发，
  与本节的硬约束自相矛盾。若将来确有页面能演示"边界不清"，必须**带 fail fixture 一起**重新加回。
  词表总数保持 15。

**硬约束**：每个标签必须在**该页 fixture 表**里有至少一个可触发的 `fail` fixture，
其事件流出现与标签对应的证据（`terminatedBy != completed`，或 `guard.block`，或该页专属 `note`）。
只有字段、没有 fail fixture 的页，等于只声明"我知道它会坏"，没有演示它会坏。

## 4. 契约缺口与注入语义

1. **`llm.result{model, outputChars}`**（已签）：`outputChars: null` 合法，拿不到 usage 时禁止估算。
2. **mock 全局关键词桩 → 场景自带 fixture 表**（已签）：门 2b 只查 happy path marker 不够，
   应扩为 **`ok` / `fail` 两态**（见 §3 硬约束），否则"同一种绿"只是从 5/5 挪到 20/20。
3. **注入环境语义**（门 5 形参遮蔽的代价，需进 design）：
   - `fakeMath` / `fakeDate` **必须先 spread 真对象再覆盖** `random` / `now`。已实测：
     最小实现 `{ now: () => T }` 会让用户代码 `new Date()` 抛 `Date is not a constructor`，
     页面红的原因与确定性无关，排查方向被带偏。
   - 遮蔽只覆盖 `Date` / `Math`。已实测 `performance.now()` **穿透**（两轮 65.07 / 34.95，真墙钟），
     `crypto.getRandomValues` 也可达。门定义必须写明覆盖范围是"Date/Math 两类随机源"，或一并遮蔽——
     否则门名（`determinism`）证明的比它名字小。
   - `injected_globals:` 逐页写进 front-matter：学习者写的 `Date` 是形参，不是全局。

## 5. 明确不写页的模式（理由留档，勿重新提议）

- **agent 自主进化 / 自改 prompt**：没有可证伪的成功判据。判"更好"需要一个与生成同源又不依赖
  人审的信号，两者互斥，所以演示里的"进化"必然是造出来的。
- **多 agent 自由对话直到收敛**：无外部信号的收敛不可判定，页面上只能写死一个"收敛了"的假事件。
- **只有真模型才看得出差别的模式**（采样多样性、指令遵循退化等）：mock 档讲不了，
  等 proxy 档接真模型、有实测数据后按数据开页；现在开页等于教一个没有证据的结论。

## 6. 框架栏适用性（决定哪几页值得上框架，以及框架栏的硬约束）

**判定判据**（不是"行数少"）：手写时，"状态 + 恢复 + 并发归并 + 中断"的易错点是否随状态数、
分支数、中断点**超线性增长**。是 → 框架栏有教学价值；否 → 框架只增加适配层，
页面变成"框架语法课"，反而遮住机制。

| # | 模式 | 手写有效行 | 框架业务行 | 含接入成本 | 框架栏 | 依据 |
|---|---|---|---|---|---|---|
| 11 | supervisor | 9（TM 实测） | 15 | 37（+22 适配） | 建议有 | 图定义承担分派正确性 |
| 10 | HITL | 待测 | 待测 | 待测 | 建议有 | `interrupt()`/resume 手写要状态机 |
| 15 | durable run | 待测 | 待测 | 待测 | 建议有 | checkpointer 是这类模式的全部内容 |
| 3 | parallelization | 待测 | 待测 | 待测 | 建议有 | 并发归并顺序与错误传播易错 |
| 1/2/6/7 | chaining / routing / ReAct / 结构化 | 待测 | 待测 | 待测 | 建议无 | 原语级，框架更长 |
| 其余 | — | 待测 | 待测 | 待测 | 待定 | 按上面判据逐页定 |

**三条硬约束（框架栏必须满足，否则不算教学，算演示）**：

1. **框架栏走同一事件契约出流**，不另开一套。适配层拿不到的语义（TM 实测：`handoff` 的
   `from/to` 退化成 `step`）必须在页面上**显式标注"框架侧未观测到"**，不允许静默降级——
   静默降级会让事件流变成一句假话，而这个教程的整个价值就建立在事件流是真的。
2. **框架页确定性专项门** `framework:no_retry_no_jitter`：断言框架配置重试次数 = 1、
   provider = mock。框架自带 backoff/jitter 是确定性门的第二个随机源，靠遮蔽全局挡不住
   （V1 已踩过一次同类坑：门名比它证明的东西大）。框架升级引入的新重试默认值必须被这条门拦住。
3. **延迟/成本教学靠注入，不靠网络。** `latencyMs` 进 fixture，可控、可复现、可进快照；
   拿"网络往返"当教具既不可复现，又会污染确定性与耗时门。后端方案丢掉的"手感"是产品问题，
   不是教学问题——教学要的是**显式的 800ms**，不是碰巧的 50ms。

**行数不是决策指标。** 框架省的不是 LOC，是把状态交给运行时。用 LOC 比较会得出
"框架没用"（37 > 9）和"框架全面更好"两种相反的错误结论。列进本表只为对照真实成本，
决策看上面那条判据。

## 7. 数字口径（页面展示任何数字都受这一节约束）

**7.1 分母（成本倍数的基准）**：`ratio = Σ(本次 run 的 promptChars + outputChars) / (同任务单次直调的字符和)`。
分母必须写进页面，且**只有分母相同的两个倍数可以比较**。catalog §1 那些 3–10× / 5–15×
分母各不相同，**不许在页面上横向比较**（"orchestrator 比 ReAct 贵 1.5 倍"这种句子是错的）。

**7.2 字符比不是 token 比**。CJK 与拉丁文本的 char→token 换算率差一个量级，用字符比冒充
token 倍数会系统性地把中文页面高估或低估。mock 阶段一律称"字符比"；要称"token 倍数"
必须有真模型 usage，且页面标 `cost_measured: true`。

**7.3 成本必须可复算**：页面渲染的倍数只能由事件流算出，实现只有一个函数 `costRatio(events)`，
页面与测试共用同一个实现。测试里另写一份复算 = 两份实现漂移，测的只是它自己。

**7.4 单一展示元组**：页面上每个数字都是 `{value | [lo, hi], unit, measured: bool, source}`。
合法性：
- `measured: true` → 允许单值，`source` 必须是事件流/usage；
- `measured: false` → **只允许区间**，`source` 必填（如 `catalog-v1` / `pypi-metadata`）。
  **区间不算"具体倍数"**——它不承诺精度，且必须能被追到出处；单值才暗示"测过"。
  这是 `cost_measured: false` 那条门在数字层面的落地口径。

**7.5 模拟值必须在字段名上暴露**：`latencyMs` → `simulatedLatencyMs`（改字段名，不改注释）。
注释会腐烂，字段名不会；`note: latency=120ms` 现在读起来像实测。

**7.6 三个数必须分开命名，不许用一个"倍数"混装**（实测后新增）：

| 名字 | 公式 | 回答的问题 |
|---|---|---|
| `stepRatio` | Σ(字符) / 本页**第一次调用**的字符和 | 这个模式内部越走越贵吗（步进放大） |
| `premiumRatio` | Σ(字符) / **同任务单次直调**的字符和 | 用它比不用它贵几倍（该不该用） |
| `workRatio` | 事件数（或 handoff 次数）/ 节点数 | 它有没有在空转 |

现状：`cost.ts` 里的 `charRatio` 用的是第一行公式，却叫"成本倍数"——**名字大于内容**，
和门 5、`limit-not-overridden` 是同一个病。要教"该不该用这个模式"，必须由 fixture 声明
`oneshot: { promptChars, outputChars }` 才有 `premiumRatio`；没有 `oneshot` 的页面
只能显示 `stepRatio` 并**必须标成"步进放大"，不许出现"比单次调用贵 N 倍"的措辞**。

`workRatio` 的来源：实测 supervisor fail 态 `stepRatio = 1.0×`（18 次 handoff、40 事件、
仅 1 次模型调用——`researcher` 自环不调模型）。**零成本的空转是成本口径看不见的一类失败**，
而它恰恰是 supervisor 最典型的坏法。成本 ≠ 工作量，这条必须在页面上显式教。

**7.7 等值不变式要比原始字符和，不比取整后的比值**。`charRatio` 保留一位小数；
"框架页与手写页同 fixture 成本相等"这类断言必须比 `promptChars` / `outputChars` 原始和，
否则 2.24 vs 2.26 取整成 2.2 vs 2.3，门会假红。

## 8. fail 态必须区分"机制失效"与"模型抽风"

这是 §3 「fail fixture」的教学前提，也是我唯一要求加严的地方：

| 类型 | 例子 | 教给学习者 | 结论 |
|---|---|---|---|
| 机制失效 | supervisor 子任务边界重叠 → 重复分派 | 何时**不该用**这个模式 | ✅ 要的 |
| 模型抽风 | 模型返回空 JSON / 超时 / 输出乱码 | 加 try-catch 重试 | ❌ 只会教出防御性垃圾代码 |

规则：**fail 态的输入与任务都必须合法**，失败必须来自"这个模式不适配这个任务"，
而不是"输入坏了"。例外只有一类：该模式的核心失败模式**就是**模型不确定性
（如 self-consistency 的相关采样、ReAct 的可疑工具返回），此类须在 `doc.md` 明写
"本页 fail 演示的是模型侧不确定性，不是模式误用"。

框架页的 `params` 预设遵守同一规则：`fail` 预设的参数必须**schema 合法**，
失败来自图结构/任务形态不适配，不是来自塞一个空字符串。

## 9. fail_kind 三值 + `spinRatio` 定义（PM 签此节）

**9.1 三值**（不是两值）：

| fail_kind | terminatedBy | 事件证据 | 教什么 |
|---|---|---|---|
| `mechanism` | `error` / `timeout` / `aborted` | `guard.block{rule:'steps-over-max'}` 等 | 何时不该用这个模式 |
| `model-flake` | `error` | 模型侧错误 note | 模型不可靠，需校验/重试 |
| **`silent`** | **`completed`** | `guard.block{rule:'quality-gate:<tag>'}` | **没报错，但结果是错的** |

`silent` 是这套契约的系统性盲区：`terminatedBy` 四个值表达不了"完成了但做错了"。
而生产里最常见的一类 agent 故障恰恰不是崩溃，是安静地做错——routing 走错类、reflection 把稿改差、
RAG 检索为空照常作答，全部 `completed`。学习者若只看 `terminatedBy` 干净，会得出"跑通=对"的结论。

用 `guard.block{rule:'quality-gate:*'}` 表达，**零 schema 变更**（`guard.block` 已在白名单）。
每页至少声明一个主 `fail_kind`；标 `silent` 的页必须有 quality-gate fixture。

**§9.1 修订（2026-11-08，PM 签）**：页 1 由单纯 `mechanism` 改为 `mechanism + silent`。依据 dt-aim 的变异实验（E2）：删掉 `scenario.ts:18` 的校验点后，该页的真实失效形态是 `terminatedBy=completed` + 输出章节漂移（`silent`），而原 fixture 演示的是"校验点生效、把跑偏拦下"（`mechanism`）——即这页在教"何时不该用"时，演的是模式**工作正常**；真正的失效只活在 `doc.md:40` 的一句散文里，没有可验证据。门当时全绿是因为门只验形态。

**§9.1 第二标签（v5.13，PM 签，U12 收口）**：本表里**多 `fail_kind` 的页**，catalog §1 行必须列 ≥2 个 `fails_when` 标签
（`checkKinds` 互斥 + A11 对称覆盖要求每个 `fail_kind` 值至少有一条标签归属该档）。第二个标签一律**取自 §3 现有 15 条词表**
（零新增词），语义必须对应**第二个 `fail_kind`**：

- **页 1**：`silent` 侧 = `no_checkpoint_between_steps`（`completed` + `guard.block{rule:'quality-gate:chapters-drift'}`），
  `mechanism` 侧 = **`no_schema_retry`**（步间交接只靠自由文本、无 schema 校验与重试 → 校验点直接失败
  `guard.block{rule:'checkpoint-failed'}`）。
- **页 5**：`silent` 侧 = `same_source_judge_no_signal`（改差），`mechanism` 侧 = **`no_termination_condition`**
  （终止条件全挂在裁判身上 → 撞 `steps-over-max`，由预算拦住）。
- 页 6 已于 v5.12 补齐（`no_termination_condition`）。
- **v5.14（batch-2）四页均为单档，不需要第二标签**：页 4 orchestrator-workers（`mechanism`，`unplannable_subtasks`）、页 8 memory（`silent`，`no_eviction_policy`）、页 9 guardrails（`mechanism`，`stale_rule_definition`）、页 10 hitl（`silent`，`approval_fatigue`）——每页 `doc.md` 的 `fail_kind` 只有一个值，A11 对称覆盖自然满足；catalog §1 行 4/8/9/10 的标签数保持 1，**词表零新增**。
- **页 12（reflection）尚未建页：建页时适用同一规则**——第二标签同样只能从 §3 取、语义对应第二个 `fail_kind`，不许自造新词。

词表总数仍 **15 条**。门 6 的 `fixtures=` 分子按**声明标签总数**计（v5.14 现值：**12 页共 15 条**；页 13 补 `silent` 侧后为 16 条），不按 fixture 数计。

| 页 | fail_kind |
|---|---|
| 1 prompt chaining | mechanism + **silent**（抽掉校验点后 `completed` + 章节漂移；dt-aim 变异实验证实，原登记漏了后半） |
| 2 routing | **silent**（走错类无报错） |
| 3 parallelization | mechanism |
| 4 orchestrator-workers | mechanism |
| 5 evaluator-optimizer | **silent**（改差）+ mechanism |
| 6 ReAct | model-flake + mechanism |
| 7 结构化输出 | model-flake |
| 8 记忆 | **silent**（污染累积） |
| 9 护栏 | mechanism |
| 10 HITL | **silent**（审批疲劳=全过） |
| 11 supervisor | mechanism（已落） |
| 12 reflection | **silent** + mechanism |
| 13 self-consistency | model-flake |
| 14 RAG | **silent**（无据作答） |
| 15 durable run | mechanism |
| 16 成本预算 | **silent**（贵了但跑通） |

**9.2 `spinRatio`（`workRatio` 的实现口径，比"事件数/节点数"可解释）**：

```
spinRatio = handoff 次数 / max(1, llm.call 次数)
```

含义：每花一次模型调用，状态机空转了几次。实测两例（探针已删）：
supervisor ok = 2 handoff / 2 调用 = **1.0**；supervisor fail = 18 handoff / 1 调用 = **18.0**。
判据：健康值 ≈1；≥3 视为空转，页面必须把"分派 N 次 / 模型调用 M 次"分开显示。
原定义（事件数/节点数）在循环图上恒等于事件数，解释不了"空转"，改为上式。

**9.3 `task_id`**：只在**确实存在同任务两栏**（手写 vs 框架）的页上写，其余留空。
当前没有这样的页（手写 supervisor 未落地），所以 catalog 全部留空；手写 supervisor 上线后
两页同写 `task_id: supervisor-v1`，此时 3.4 vs 2.2 那类对比才有资格出现在页面上。