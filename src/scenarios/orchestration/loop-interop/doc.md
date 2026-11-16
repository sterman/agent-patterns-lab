---
title: 跨 loop 交互（工艺报价 ↔ 排产）
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_checkpoint_between_steps, no_termination_condition] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [silent, mechanism] # silent = 重入重复副作用且流程显示成功；mechanism = 回边无上限踢到预算耗尽
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [7.8, 7.9] # mock 实跑：ok 7.9 / failSilent 7.8，区间取两档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
sources:
  - url: https://langchain-ai.github.io/langgraph/concepts/persistence/
    kind: official
    assert: ["checkpoint", "resume", "state"]
tools: [] # 本页不引第三方库
---

## 这个模式解决什么

两个各有终止条件的 loop 之间，光有「上→下」的正向交接不够：下游（车间排产）会发现上游
（工艺报价）的产出与现实冲突——染料缸色差 ΔE 超阈、机台被占、交期不够——而这些参数只有
上游能改。这时需要的是一条**反向回边**：`handoff{from:'schedule', to:'quote'}` 把冲突码带回去，
上游改完工艺卡再正向交接一次。

本页的拓扑是库里唯一一条「下→上且触发重做」的边（现有页的 `handoff` 全是派发或单向交棒），
并且人审（`hitl.ask` / `hitl.answer`）不是站在正向交接的闸门上，而是**站在回边那条边上**：
模型搞不定、需要人拍板的时刻，恰恰是两个 loop 意见不一致的时刻。驳回就不排产——宁可停下，
也不带着色差风险开工。

恢复点也有讲究：回边之后**不是**从 loop 起点重跑，而是从 `card-revise` 重入。
判定标准只有一条——**重入点之前的副作用不许重复（产能锁已锁就不该再锁），重入点之后的
重排是应当的（工艺变了必须重新 schedule）**。所以本页的成对判据是 `schedule-run == 2`（重入
真的发生）对 `capacity-lock == 1`（副作用没被重做），一 2 一 1 才是对的。

## 何时失效

两个失效面坏在同一个地方：**跨 loop 交接的检查点是模型吐出来的信封，页面按「逐字段宽容」复原**。
JSON 解析失败或字段类型不对时不校验、不报错、不抛异常，直接按默认值回退——

- **silent 档（台账读不成数组 → 当成空台账）**：failSilent 里 card-revise 信封把副作用记账写成
  自由文本 `"ops_done": "已锁产能"`。页面复原出一个空台账，重入时产能闸门判「没锁过」，
  `capacity-lock` 与 `reserve-capacity` 各做了**两次**——机台被占了双份。但流程照常领料、
  照常开工单、`terminatedBy='completed'`，只有收尾审计那条
  `guard.block{rule:'quality-gate:reentrant-duplicate'}` 看得见（marker 里写明「产能锁 2 次」）。
  这与页 1 的同名标签同构：**检查点存不出结构化进度，重入就退化成整段重做**，
  而「哪一步做过」恰恰只有结构化台账知道。
- **mechanism 档（attempt 读不回数字 → 当成 0）**：fail 里模型嘴上说改了、卡**仍是 A12**，
  且交接次数写成自由文本 `"attempt": "第 2 次"`。复原读不回数字，回边上限（`attempt ≤ 2` 时
  应发 `guard.block{rule:'loop-pingpong-exhausted'}` 并收束）永远撞不到：冲突永不解决 →
  回边永不设限 → 两个 loop 互相踢皮球，每轮 8 条事件，直到第 40 步预算耗尽，runtime 追加
  `guard.block{rule:'steps-over-max'}`，`terminatedBy='error'`。这与页 11 supervisor 的
  `no_termination_condition` 同构：**没有终止条件的回边 = 两个 loop 都没有终止条件**。

反面教材的解法方向（本页只演示坏法）：交接信封要么由接收方定义 schema 并**校验失败即停**，
要么副作用记账干脆不过模型的手——`ops_done` / `attempt` 这类恢复点状态应该由 runtime 落库，
让模型只改它该改的那张卡。

## 拓展阅读

- LangGraph Persistence（https://langchain-ai.github.io/langgraph/concepts/persistence/ ）：
  官方对 checkpoint / resume / state 的定义——检查点是**结构化、可反序列化**的进度快照，
  恢复 = 从检查点继续而不是从头重放。本页的失效面正是把这三个词反过来做：检查点过模型的手、
  字段读不回就默默用默认值，于是 resume 变成了「带着错误的 state 续跑」。
- 对照本页与页 15 durable-run：durable-run 的 checkpoint 也是「llm 产出、页面 JSON.parse 复原」，
  区别在复原失败时它**抛错走不可恢复分支**，本页读不回来**不报错**、直接当空台账 / 当 0。
  同一手法，一个是 mechanism（知道自己不可恢复），一个是 silent（还以为一切正常）。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（read-order）的字符和
45 + 49 = 94，分子为整轮 run 的 `llm.call.promptChars` 与 `llm.result.outputChars` 总和，
由 `costRatio(events)` 唯一实现、可由事件流复算。本页没有 `oneshot` 基线，只报 `stepRatio`。

| 档 | 调用数 | promptChars | outputChars | 合计 | `stepRatio` |
|---|---|---|---|---|---|
| ok | 3 | 344 | 394 | 738 | 738 ÷ 94 = 7.9 |
| failSilent | 3 | 344 | 385 | 729 | 729 ÷ 94 = 7.8 |
| fail（mechanism） | 5 | 834 | 772 | 1606 | 17.1 |

区间写 `[7.8, 7.9]`：按两档（ok / failSilent）的 [min, max]。mechanism 档的 17.1 是
「回边没有上限时成本会长到多大」的旁证——每多踢一轮多一次改卡调用（prompt 245 + output 186），直到预算闸把它掐断，
它不进区间（那一档的收束方式是 error，不是「跑完花多少」）。
三档的模型调用本身不贵，贵的是**重复的副作用**：silent 档多锁的那一次产能、
mechanism 档每轮重复的人工审批（`hitl.ask` 出现 3 次，第 4 轮问到一半预算闸把它掐断），都不在字符比里——字符比看不见人时。
