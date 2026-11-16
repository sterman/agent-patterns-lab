---
title: 设备报警处置（报警 → 诊断 → 记录 → 恢复 → 调度）
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [non_resumable_state, no_checkpoint_between_steps] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [mechanism, silent] # mechanism = 检查点不可解析 → 抛错；silent = 恢复后重复占用备件但流程 completed
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [1.8, 2.1] # mock 实跑：ok 776/379=2.0 / failSilent 782/379=2.1（fail 694/379=1.8 不进区间：收束方式是 error），可复算依据见「成本口径」
  source: mock-fixtures
sources:
  - url: https://langchain-ai.github.io/langgraph/concepts/persistence/
    kind: official
    assert: ["checkpoint", "resume", "state"]
tools: [] # 本页四个工具由 scenario 声明（device-history / parts-stock / issue-parts / dispatch-work-order），不引第三方库
---

## 这个模式解决什么

凌晨两点，EQ-07 定型机报警：3 号辊异响、张力波动 ±8%、已自动降速。值班 agent 要做四件事——
**诊断**（查设备历史、查备件库存）、**记录**（写维护台账）、**恢复**（换班后从断点继续）、
**调度**（派工单）。这一页把三件事的判据钉死：

- **诊断要真的调工具**（`react`）：`device-history` 与 `parts-stock` 两个工具都发出去，而且
  **返回值要核得动**——页面把回显里的设备号 `EQ-07` 与备件号 `bearing-6204` 跟请求逐字比对，
  核不上就不算诊断（`ctx.expect` 的 `unverifiable-tool-result` 就是这条）。
- **记录与恢复要靠台账**（`memory` + `durable-run`）：领料之后把 `parts:<报警号>` 写进台账；
  换班恢复时**第一件事是读台账**，读完再决定要不要领料。
- **检查点必须是结构**：恢复逻辑只认 `{done, next, ledger_key}` 三个字段，读不出结构就是不可恢复。

三段的分工正好对应三种时间尺度：诊断是秒级、记录是分钟级、恢复是班次级。把它们串起来的关键不是
prompt，而是**台账与检查点是同一份状态的两种视图**——台账回答「做过什么」，检查点回答「做到哪」。

## 什么时候不该用这个组合

- **动作不可逆且没有台账**：领备件、下发工单、停机都是副作用。没有台账的 ReAct 循环重跑一次就多
  占一次备件，此时更该先补台账，而不是先上 agent。
- **检查点只能由模型写**：如果检查点的 schema（done / next / ledger_key）也要模型自己发明，
  恢复逻辑就永远在猜格式。正确做法是由 runtime 落库进度、模型只填值——本页把键写进提示词是
  **演示坏法**，生产里这一步不该过模型的手。
- **故障判据不依赖历史与库存**：单点传感器越限直接联锁停机，不需要诊断 agent；
  把确定性规则交给模型只会引入不确定性。
- **换班频率高到恢复比重跑还贵**：三步以内、无副作用的流程，整轮重跑比维护检查点便宜。

## 何时失效

- **silent 档（恢复后重复占用备件，但流程 completed）**：failSilent 的检查点把台账键写成
  `EQ-07/ALM-2601-0318`，而领料时写的是 `parts:ALM-2601-0318`。恢复时 `memory.read` 读到
  `hit:false`（事件流里看得见），页面判断「备件还没占」→ **又领了一次料**，`issue-parts` 出现两次、
  台账同一个键被写两次，最后照常派工单、`terminatedBy='completed'`。唯一留下证据的是收尾那条
  `guard.block{rule:'quality-gate:duplicate-parts'}`（marker 里 `领料=2 次`）。
  对应词表里的 `no_checkpoint_between_steps`：检查点与台账不是同一份状态的两个视图时，
  「做过没有」这个问题就有了两个不同的答案。
- **mechanism 档（检查点不可解析 → 抛错）**：fail 的检查点是一句人话
  「已完成 报警接入、诊断、领料，下一步记录」。`parseCheckpoint` 解析不出 `done` / `next` /
  `ledger_key`，页面先发 `guard.block{rule:'checkpoint-unparsable'}`，再抛
  `terminatedBy='error'`，错误文本以 `error: non-resumable-state:` 开头。对应词表里的
  `non_resumable_state`：**「已完成领料」这句话里没有恢复逻辑要的东西**——它可以被人读懂，
  但读不懂「备件占了没有」，于是恢复路径根本不存在。

两档的输入与任务都合法（同一份报警、同样的工具与备件），坏的是组合里那条状态的一致性。

## 拓展阅读

- LangGraph Persistence：checkpoint 是**可反序列化的进度快照**，resume 是「从检查点继续」而不是
  「从头重放」。本页的 mechanism 档正是把这两个词反过来做——检查点过模型的手，退化成一句人话。
- 对照页 6 react：那一页教「工具结果不可核验」与「循环没有终止条件」；本页把工具回显真的核了一遍
  （设备号 / 备件号逐字比对），并把循环的出口钉在「检查点可解析 + 台账读过」这两件事上。
- 对照页 8 memory：那一页讲写读与淘汰；本页更进一层——台账的**键**必须由写方与读方共用同一套
  命名，否则读到的 miss 会把「已经做过」读成「还没做」。
- 对照页 15 durable-run：同一类检查点，那一页的坏法是「整轮重跑」，本页的坏法更隐蔽——
  重跑的是恢复分支里那一次领料，其余步骤都「看起来」没重跑。

## 数据面：历史工单与样本台账真读哪里

报警接入之后先取**真证据**，三条都限定在本页声明的数据集内：

- **`ctx.retrieve({dataset:'samples', query:<报警文本>, topK:3})`**：找相似历史工单。种子四集里没有设备台账域，
  `samples` 是唯一**可写**的演示集（增量导入能上传自己的设备资料），所以本页读它；命中为空 = 这台设备没有历史，
  走「无历史处理记录」分支，**不编造**（空结果分支在 live 档可复现）。
- **`ctx.db.query({queryId:'documents-by-dataset', params:{dataset:'samples', limit:5}})`**：列样本台账里已经导入的
  设备/工单文档（命名查询，页面不拼 SQL）。
- **工具白名单**：诊断信封里的 `lookup` 由模型点名要查哪个历史工具，但页面只认 `SCOPE.tools` 里的名字 ——
  未声明 → `guard.block{rule:'scope:tool-not-allowed:<name>'}` + 终止。「模型点名了一个页面没有的能力」
  必须变成类型化证据，而不是一次普通工具异常。
- **dataset 越界** → `note{text:'scope:dataset-violation:<name>'}` + 抛错（服务端同码 403）。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（诊断）的字符和 297 + 82 = 379，
分子为整轮 run 的 `llm.call.promptChars` 与 `llm.result.outputChars` 总和，
由 `costRatio(events)` 唯一实现、可由事件流复算。本页没有 `oneshot` 基线，只报 `stepRatio`。

| 档 | 调用数 | promptChars | outputChars | 合计 | 步进放大 |
|---|---|---|---|---|---|
| ok | 2 | 585 | 191 | 776 | 776 ÷ 379 = 2.0 |
| failSilent | 2 | 585 | 197 | 782 | 782 ÷ 379 = 2.1 |

区间写 `[1.8, 2.1]`：按 ok / failSilent 两档的 [min, max]。mechanism 档（检查点写成一句人话）
更短，字符比 694 ÷ 379 = 1.8，不进区间——那一档的收束方式是 error。

**这页的成本主要不在模型**：两次调用合计不到七百字符，而一次重复领料占的是库存与产线时间。
silent 档比 ok 多出来的不是字符（只多 6 个），是**一次真实的副作用**——字符比看不见副作用。

ok 档用 27 步（含 `run.start`），预算 40 步，余量 13；silent 档 31 步（多一次领料与一次台账写），
mechanism 档 18 步（在检查点处收束）。三档都还在预算之内，但 silent 档已经用掉三分之二——
副作用重放的次数再翻一倍就会撞上限。