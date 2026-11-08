# 模式目录 v1.0（AIM 维护；大纲真源）

用途：为 20 页场景提供**大纲真源**。任何一页必须能映射到 `events.schema.json` 的类型白名单；
映射不上的模式不写页，或先改契约。**契约即大纲**，不要先长页面再补事件。

口径（与 `docs/acceptance-gates.md` v2 对齐，冲突以 v2 为准）：

- **成本量级** = 相对**单次模型调用**的 token 放大倍数，**数量级估算**，非实测。
  页面出现倍数受 `cost_measured` 约束：`false` 时只允许写「≈N× 量级（未实测）」区间，
  **禁止单值**；`llm.result.outputChars` 为 `null`（direct 档拿不到 usage）时同样只准写区间。
- **能力依赖** = 该模式成立所需的最低模型能力；达不到就降级到更朴素的方案（规则/模板/单次调用）。
- **fails_when** = 受控词表标签（§3），落成 `doc.md` front-matter 字段，缺则 `docs:frontmatter-schema` 红。

## 1. 核心模式（10 页）

| # | 模式 | 事件类型 | 能力依赖 | 成本量级（未实测） | fails_when 标签 |
|---|---|---|---|---|---|
| 1 | prompt chaining | `step` `llm.call` | 指令遵循 | ≈N×（N=链长） | `no_checkpoint_between_steps` |
| 2 | routing | `step` `llm.call` | 分类可靠性 | ≈1.1× | `ambiguous_class_boundary` |
| 3 | parallelization | `step` `llm.call` | — | ≈K×（K=分支） | `hidden_branch_dependency` |
| 4 | orchestrator-workers | `handoff` `step` `llm.call` | 规划能力 | ≈5–15× | `unplannable_subtasks` |
| 5 | evaluator-optimizer | `step` `llm.call` `note` | **可验证裁判信号** | ≈3–10× | `same_source_judge_no_signal` |
| 6 | ReAct（工具循环） | `tool.call` `tool.result` `step` | function calling | ≈3–10× | `unverifiable_tool_result` |
| 7 | 结构化输出 | `llm.call` `guard.block` | 格式约束 | ≈1.2× | `no_schema_retry` |
| 8 | 记忆（写/读） | `memory.write` `memory.read` | 检索质量 | ≈+1× 写 / +1× 读 | `no_eviction_policy` |
| 9 | 护栏 / 守卫 | `guard.block` `note` | — | ≈0 | `stale_rule_definition` |
| 10 | HITL | `hitl.ask` `hitl.answer` | — | 人时 | `approval_fatigue` |

## 2. 组合 / 进阶（6 页，必须建立在核心页之上）

| # | 模式 | 事件类型 | 关键前提 | fails_when 标签 |
|---|---|---|---|---|
| 11 | supervisor | `handoff` `step` | 子 agent 边界清晰 | `unclear_agent_boundary` |
| 12 | reflection | `step` `note` | **必须与 #5 同页对照**：有外部信号 vs 无 | `same_source_judge_no_signal` |
| 13 | self-consistency | `step` `llm.call` | 采样真独立 | `correlated_samples` |
| 14 | RAG | `tool.call` `tool.result` `note` | 检索命中率可测 | `unsupported_by_retrieval` |
| 15 | durable run | `run.start` `run.end` `step` | 崩溃可恢复 | `non_resumable_state` |
| 16 | 成本/延迟预算 | `llm.call` `llm.result` `note` | 需 `llm.result.outputChars` | `unmeasured_cost` |

## 3. fails_when 受控词表（新增标签要改本节）

`no_checkpoint_between_steps` `ambiguous_class_boundary` `hidden_branch_dependency`
`unplannable_subtasks` `same_source_judge_no_signal` `unverifiable_tool_result`
`no_schema_retry` `no_eviction_policy` `stale_rule_definition` `approval_fatigue`
`unclear_agent_boundary` `correlated_samples` `unsupported_by_retrieval`
`non_resumable_state` `unmeasured_cost`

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