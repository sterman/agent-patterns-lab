---
title: 成本预算 cost-budget
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [unmeasured_cost] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 预算没被拦住、流程 completed，只有末尾审计看得见超支（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [4.2, 4.7] # mock 实跑：ok 4.7 / failSilent 4.2，区间取两档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
  oneshot: # 同任务单次直调基线（§6.1 规则 2）：由 fixtures.ts 声明，不是测量值；premiumRatio 的分母 = 17 + 100
    promptChars: 17
    outputChars: 100
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["agent", "cost", "simplicity"]
tools: [] # 本页不引第三方库
---

## 这个模式解决什么

给 run 设一个**成本预算**，每步之后记账，撞线就停。它不是「省钱」，而是把「这次要不要继续花」变成一个
可观测、可复现的判据：预算是一个数，不是一个感觉。

这一页把「量什么」写成代码，因为**记账口径决定能不能停**：

- 循环里的刹车只记输入字符（`promptChars`）；
- 输出字符（`llm.result.outputChars`）只在末尾审计里出现。

漏掉输出那一半，预算就几乎永远不会被触发 —— 而它看起来一直在「正常记账」。

## 三个数分开命名（catalog §7.6 / 门 3 的 `data-ratio` 契约）

页面上的比值元素按名字分开标注，不许用一个「倍数」混装三件事：

| 元素 `data-ratio` | 名字 | 分母 | 回答的问题 | 本页 ok / fail |
|---|---|---|---|---|
| `step` | `stepRatio` | 本页**第一次调用**的字符和 | 这个模式内部越走越贵吗 | 4.7 / 4.2 |
| `premium` | `premiumRatio` | `fixture.oneshot`（同任务单次直调 17 + 100 字符） | 用它比不用它贵几倍 | 1.2 / 4.0 |
| `work` | `workRatio` | 模型调用次数（`handoff / max(1, calls)`） | 它有没有在空转 | 0 / 0 |

三个分母各不相同，**不许横向比较**。`data-task-id` 本页留空：集里没有「同任务双栏（手写 vs 框架）」的页，
按 catalog §9.3 不写 `task_id`，页面元素仍带该属性（门 3 读它判「能不能比」）。

## 为什么 `stepRatio` 看不见超支 —— 本页最重要的一行

`failSilent` 档的 `stepRatio` 是 **4.2**，比 ok 档的 4.7 **更低**，可它花了 **468** 字符、ok 只花 **140**。
原因只有一个：`stepRatio` 的分母是**本页第一次调用**，输出变长时分母跟着变大，比值反而是平的。

这就是「一个数装不下三件事」的现场证据：

- `stepRatio` 4.2 vs 4.7 → 看起来「越跑越省」，实际上超支 168 字符；
- `premiumRatio` 1.2 vs 4.0 → 这才是「这次比单次直调贵了几倍」；
- 预算 300 是个**绝对值**，只有把 `promptChars + outputChars` 加起来才撞得到它。

## 何时失效

- **ok 档**：五段都写得很短，输入 86 + 输出 54 = **140**，在 300 以内 → `terminatedBy='completed'`，
  marker 记 `合计=140`，没有 guard。注意：ok 档并没有「因为量得对才停住」，
  它是**输出短所以没超**——这正是半截记账的危险之处：它在 ok 样本上永远看起来是对的。
- **failSilent 档**：五段都写得长，输入 86 + 输出 **382** = **468**，超预算 168 字符。
  循环里的刹车只看输入（86 / 300），一次都没撞线，五段全部跑完，流程 `completed`。
  指出问题的只有末尾审计那条 `guard.block{rule:'quality-gate:unmeasured-cost'}` 与
  `note{marker:成本口径 输入=86 输出=382 合计=468 预算=300 段=5}`。

**这一档的坏法不是超支本身，而是超支没有被拦住**：预算的价值在于「在花之前停」，不在于「花完之后知道花了多少」。
把 outputChars 漏出记账口径，预算就退化成一个事后报表。

## 为什么这一档是 silent

两次档都是 `completed`：五段都成功返回、没有超时、没有异常，预算数字也一直在打印。
坏的东西在**记账口径**里，不在执行状态里 —— `terminatedBy` 干净，读者要看的只有审计那条 `guard.block`。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用的字符和，分子是整轮 run 的字符和总和，
由 `costRatio(events)` 唯一实现、可由事件流复算（`llm.call.promptChars` 与 `llm.result.outputChars` 各自求和）。
`premiumRatio` 用 `fixture.oneshot` 声明的同任务单次直调基线（17 + 100 = 117 字符）。
基线同时写在本页 front-matter 的 `cost.oneshot` 里：门 6 拿它与 `fixtures.ts` 的声明逐项对账
（有基线才准报倍数；两处不等、或基线与 fixture 分家，都红）。

| 档 | 调用数 | promptChars | outputChars | 合计 | `stepRatio` = 合计 ÷ 首次调用 | `premiumRatio` = 合计 ÷ 117 | 预算判定 |
|---|---|---|---|---|---|---|---|
| ok | 5 | 86 | 54 | 140 | 140 ÷ 30 = 4.7 | 1.2 | 预算内 |
| failSilent | 5 | 86 | 382 | 468 | 468 ÷ 112 = 4.2 | 4.0 | 超 168 字符（只在审计里可见） |

区间写 `[4.2, 4.7]`：按 `stepRatio` 取两档的 [min, max]。这两个数**都不能用来说明超支** ——
超支是绝对值 468 > 300，不是比值。倍数只回答「越走越贵吗」，预算回答「还能不能继续花」。