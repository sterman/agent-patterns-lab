---
title: 持久运行 durable run（框架栏）
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [non_resumable_state] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: mechanism # 检查点复原不出进度 → 只能整轮重跑 → 本次运行以 error 收尾（catalog §9）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [5.5, 7.8] # mock 实跑：ok 5.5 / fail 7.8，区间取两档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
sources:
  - url: https://langchain-ai.github.io/langgraph/concepts/persistence/
    kind: official
    assert: ["checkpointer", "thread", "resume"]
tools:
  - name: "@langchain/langgraph"
    license: MIT
    license_source: package.json
---

## 这个模式解决什么

长跑任务的每一步都可能被替换、被限流、被重启打断。durable run 的做法是**每步之后留检查点**：
中断发生后，运行时读回最后一个检查点，从断点续跑，而不是把已经付过代价的步骤重做一遍。

这一页用框架的 checkpointer（`MemorySaver` + `thread_id`）承担状态；页面只负责一件事 ——
**把「复原得出进度」的判据写出来**：检查点必须能反序列化成 `{done: [...], next: "..."}`。
复原不出来，就不是「恢复得慢」，而是**状态不可恢复**。

## 事件流

| 阶段 | 事件 | 说明 |
|---|---|---|
| 运行开始 / 结束 | `run.start` / `run.end` | 由 runtime 发；`run.end.terminatedBy` 是本页的判据之一 |
| 每一步 | `step{name}` | `fetch` / `draft` / `review`，节点进入时发 |
| 检查点 | `note{检查点原文：…}` | 框架交回的检查点原文，原样打印 |
| 判据 | `note{marker:durable-run …}` | 复原成功写「复原 X 续跑至 …」；复原失败写「检查点不可解析 重跑 N 步」 |

## 何时失效

前提是「状态可恢复」。这条不成立时，框架并不报错 —— 它把最后一个检查点原样交回来，**能不能用是页面的事**：

- **ok 档**：`fetch` 之后检查点写成 `{"done":["fetch"],"next":"draft"}` → 复原判据通过 →
  `app.invoke(null, thread)` 从断点续跑，`draft` 与 `review` 各跑一次，`fetch` **不重跑**。
  `terminatedBy='completed'`，marker 写 `复原 fetch 续跑至 fetch/draft/review`。
- **fail 档**：检查点写成一句自由文本「fetch 已完成」——人读得懂，机器复原不出。
  页面拿不到已完成步骤集合，只能整轮重跑（事件流里 `step fetch` 出现两次，这是重跑的直接证据），
  重跑会把 `fetch` 这个有副作用的步骤再做一遍。这一次运行以 `terminatedBy='error'` 收尾，
  定位证据是 `note{marker:durable-run 检查点不可解析 重跑 3 步}`。

**自由文本检查点是这页最该被看见的坏法**：它看起来「存了」，实际什么都没存 ——
因为复原的消费者是机器，不是读日志的人。检查点里写「已完成 fetch」和写「已完成」在人类读者眼里差不多，
在复原逻辑里都是 `undefined`。

## 为什么这一档是 mechanism 而不是 silent

这一档不以 `completed` 收尾：没恢复出来的一次运行不能算成功，页面显式停手（`terminatedBy='error'`），
并留下上面那条定位证据。它不是模型抽风（两次 `llm` 调用都正常返回），也不是输入坏了 ——
坏在**检查点的形状**：存的是给人看的摘要，不是给复原逻辑读的结构化进度。

## 框架栏与本页的约定

- 框架走同一事件契约出流：本页节点自己发 `step{name}`，不另开一套事件。
- 本页没有 `handoff`：三个节点是固定边（`fetch → draft → review`），不涉及节点分派，
  所以适配层的 `from/to` 语义在这里用不上 —— 这是**没有发生**，不是「框架侧未观测到」。
- 模型调用走 `ctx.llm`（mock provider，无重试、无网络），所以事件流可复现；
  检查点是 `MemorySaver`（进程内），不是外部存储 —— 复现性优先。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（`检查点：已完成 。…`）的字符和，
分子是整轮 run 的字符和总和（`llm.call.promptChars` + `llm.result.outputChars`），由 `costRatio(events)` 唯一实现。

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 首次调用的字符和 |
|---|---|---|---|---|---|
| ok | 6 | 121 | 159 | 280 | 280 ÷ 51 = 5.5 |
| fail | 7 | 139 | 72 | 211 | 211 ÷ 27 = 7.8 |

区间写 `[5.5, 7.8]`：`fail` 更贵，是因为它把整轮重跑了一遍（7 次调用 / 6 个 `step`），
而这正是「不可恢复」的价格 —— 检查点存错的代价不是少存了一个字段，是重做全部步骤。
两个倍数的分母不同，**不许横向比较**（catalog §7.1）。