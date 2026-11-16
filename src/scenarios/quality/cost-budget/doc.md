---
title: 成本预算 cost-budget
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [unmeasured_cost] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 预算没被拦住、流程 completed，只有末尾审计看得见超支（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [4.5, 4.7] # mock 实跑：ok 4.7 / failSilent 4.5，区间取两档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
  oneshot: # 同任务单次直调基线（§6.1 规则 2）：由 fixtures.ts 声明，不是测量值；premiumRatio 的分母 = 101 + 100
    promptChars: 101
    outputChars: 100
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["agent", "cost", "simplicity"]
tools: [] # 本页不引第三方库
---

## 这个模式解决什么

发布管理系统（Release Portal）里给版本 REL-2026.11.3 写五节发布说明：背景、改动、风险、回滚、时间线，
每节一次模型调用。给这次生成设一个**成本预算**（1500 字符），每写完一节记账，撞线就停手等人工接手 ——
它不是「省钱」，而是把「这次还要不要继续花」变成一个可观测、可复现的判据：预算是一个数，不是一个感觉。

这一页把「量什么」写成代码，因为**记账口径决定能不能停**：

- 循环里的刹车只记输入字符（`promptChars`）；
- 输出字符（`llm.result.outputChars`）只在末尾审计里出现。

不这么做会怎样：五节都写得又长又全，输入累到 1298、输出再压 382，合计 1680 已经超出预算 180 字符，
而循环里的刹车只看着 `1298 / 1500` 一路绿灯，五节全部跑完才由审计发现超支 —— 钱已经花掉了。

## 什么时候会失败

两档的输入、提示词、代码完全一样，只换模型返回的长短：

| 档 | 五节正文 | 事件流里看得到什么 | 业务上读作 |
|---|---|---|---|
| `ok` | 写得短：输入 1298 + 输出 54 = 1352 | `marker:成本口径 输入=1298 输出=54 合计=1352 预算=1500 段=5` → `completed`，无 `guard.block` | 在预算内，正常出稿 |
| `failSilent` | 写得很长：输入 1298 + 输出 382 = 1680 | `terminatedBy='completed'` + `guard.block{rule:'quality-gate:unmeasured-cost'}` + `marker:成本口径 输入=1298 输出=382 合计=1680 预算=1500 段=5` | 超支 180 字符，但**没有一步拦住它**，只有事后审计看得见 |

**这一档的坏法不是超支本身，而是超支没有被拦住**：预算的价值在于「在花之前停」，不在于「花完之后知道花了多少」。
把 outputChars 漏出记账口径，预算就退化成一个事后报表。注意 `ok` 档也并没有「因为量得对才停住」——
它是**输出短所以没超**，半截记账在 ok 样本上永远看起来是对的。

两档都是 `completed`：五节都成功返回、没有超时、没有异常、预算数字一直在打印。
坏的东西在**记账口径**里，不在执行状态里 —— `terminatedBy` 干净，读者要看的只有审计那条 `guard.block`。
这就是 `silent`：跑完了，交付了一份超支的报告，而流程说一切正常。

## 怎么扩展

- **记账口径与计费口径对齐**：真实账单按 token 算，这里按字符算只是便于复算；上线时把 `promptChars / outputChars`
  换成 provider 返回的 `usage`，否则「预算内」和「账单内」会是两件事。
- **分段预算 + 全局预算两层**：单节超过 400 字符就重写（把钱花在还短的节上），全局 1500 一次性兜底；
  只有全局预算时，某一节写崩了要等整篇跑完才发现。
- **撞线后降级而不是静默继续**：预算撞线时把剩下的节交给模板填充（固定句式 + 已知字段），
  并在发布单上标注「本节由模板生成，待人工补全」—— 预算的意义是改变行为，不是打一行日志。

## 三个数分开命名（catalog §7.6 / 门 3 的 `data-ratio` 契约）

页面上的比值元素按名字分开标注，不许用一个「倍数」混装三件事：

| 元素 `data-ratio` | 名字 | 分母 | 回答的问题 | 本页 ok / failSilent |
|---|---|---|---|---|
| `step` | `stepRatio` | 本页**第一次调用**的字符和 | 这个模式内部越走越贵吗 | 4.7 / 4.5 |
| `premium` | `premiumRatio` | `fixture.oneshot`（同任务单次直调 101 + 100 字符） | 用它比不用它贵几倍 | 6.7 / 8.4 |
| `work` | `workRatio` | 模型调用次数（`handoff / max(1, calls)`） | 它有没有在空转 | 0 / 0 |

三个分母各不相同，**不许横向比较**。`failSilent` 的 `stepRatio` 是 **4.5**，比 ok 的 4.7 **更低**，
可它多花了 328 字符：`stepRatio` 的分母是**本页第一次调用**，输出变长时分母跟着变大，比值反而是平的。
这就是「一个数装不下三件事」的现场证据 —— 只有把 `promptChars + outputChars` 加起来，才撞得到预算这个绝对值。

`data-task-id` 本页留空：集里没有「同任务双栏（手写 vs 框架）」的页，按 catalog §9.3 不写 `task_id`，
页面元素仍带该属性（门 3 读它判「能不能比」）。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用的字符和，分子是整轮 run 的字符和总和，
由 `costRatio(events)` 唯一实现、可由事件流复算（`llm.call.promptChars` 与 `llm.result.outputChars` 各自求和）。
`premiumRatio` 用 `fixture.oneshot` 声明的同任务单次直调基线（101 + 100 = 201 字符）。
基线同时写在本页 front-matter 的 `cost.oneshot` 里：门 6 拿它与 `fixtures.ts` 的声明逐项对账
（有基线才准报倍数；两处不等、或基线与 fixture 分家，都红）。

| 档 | 调用数 | promptChars | outputChars | 合计 | `stepRatio` = 合计 ÷ 首次调用 | `premiumRatio` = 合计 ÷ 201 | 预算判定 |
|---|---|---|---|---|---|---|---|
| ok | 5 | 1298 | 54 | 1352 | 1352 ÷ 290 = 4.7 | 6.7 | 预算内 |
| failSilent | 5 | 1298 | 382 | 1680 | 1680 ÷ 372 = 4.5 | 8.4 | 超 180 字符（只在审计里可见） |

区间写 `[4.5, 4.7]`：按 `stepRatio` 取两档的 [min, max]。这两个数**都不能用来说明超支** ——
超支是绝对值 1680 > 1500，不是比值。倍数只回答「越走越贵吗」，预算回答「还能不能继续花」。