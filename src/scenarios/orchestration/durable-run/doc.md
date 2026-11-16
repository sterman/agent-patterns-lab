---
title: 持久运行 durable run（框架栏）
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [non_resumable_state] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: mechanism # 检查点复原不出进度 → 只能整轮重跑 → 本次运行以 error 收尾（catalog §9）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [5, 6.1] # mock 实跑：ok 1631/327=5.0 / fail 1838/303=6.1，区间取两档 [min, max]，可复算依据见「成本口径」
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

版本 REL-2026.11.3 的发布说明由一条流水线整理：`fetch` 拉 JIRA 变更单与灰度结果（打外部接口，有副作用）、
`draft` 写正文、`review` 校对。这条流水线跑在三台部署机上，随时可能被滚动重启替换 ——
durable run 的做法是**每步之后留检查点**：中断之后读回最后一个检查点，从断点续跑，
而不是把已经付过代价的步骤（比如拉变更单）重做一遍。

这一页用框架的 checkpointer（`MemorySaver` + `thread_id`）承担状态；页面只负责一件事 ——
把「复原得出进度」的判据写出来：检查点必须能反序列化成 `{done: [...], next: "..."}`，
`done` 只能取 `fetch` / `draft` / `review`，`next` 写下一步或 `end`。复原不出来，就不是「恢复得慢」，而是**状态不可恢复**。

不这么做会怎样：检查点里存一句「fetch 已完成」就下班了。框架原样把这句话交回来，恢复逻辑解析不出「已完成哪几步」，
只能整轮重跑 —— 变更单接口被再拉一遍、对外通知可能发第二次，而这些代价都发生在「看起来恢复成功」之后。

## 什么时候会失败

前提是「状态可恢复」。这条不成立时框架并不报错 —— 它把最后一个检查点原样交回来，**能不能用是页面的事**：

| 档 | 检查点里存了什么 | 事件流里看得到什么 | 业务上读作 |
|---|---|---|---|
| `ok` | `{"done":["fetch"],"next":"draft"}` | `marker:durable-run 复原 fetch 续跑至 fetch/draft/review` → `completed`，`fetch` **不重跑** | 从断点续跑，副作用的步骤只做了一次 |
| `fail` | 一句自由文本「fetch 已完成」 | `step fetch` 出现两次（重跑的直接证据）+ `note{marker:durable-run 检查点不可解析 重跑 3 步}` + `terminatedBy='error'` | 状态不可恢复：整轮重做，fetch 的副作用再来一遍 |

**自由文本检查点是这页最该被看见的坏法**：它看起来「存了」，实际什么都没存 ——
因为复原的消费者是机器，不是读日志的人。写「已完成 fetch」和写「已完成」在人类读者眼里差不多，
在复原逻辑里都是 `undefined`。

这一档不以 `completed` 收尾（没恢复出来的一次运行不能算成功），所以它是 `mechanism` 而不是 `silent`；
坏的东西在**检查点的形状**里，两次 `llm` 调用其实都正常返回了。

## 怎么扩展

- **检查点落外部存储**：把 `MemorySaver` 换成 SQLite / Redis / Postgres 的 checkpointer，
  进程换机器也能续跑；`thread_id` 用变更单号（`REL-2026.11.3`），重启后拾回同一个 thread。
- **给检查点加版本号与步骤白名单**：`{"v":2,"done":[...],"next":"..."}`，
  schema 变更时旧检查点直接判不可恢复并报警，而不是让恢复逻辑半信半疑地跑下去。
- **有副作用的步骤配幂等键**：拉变更单这类动作带 `idempotency_key=变更单号+步骤名`，
  即使真的重跑，外部系统也只生效一次 —— 这是「不可恢复」的最后一道保险。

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
| ok | 6 | 1472 | 159 | 1631 | 1631 ÷ 327 = 5.0 |
| fail | 7 | 1766 | 72 | 1838 | 1838 ÷ 303 = 6.1 |

区间写 `[5, 6.1]`：`fail` 更贵，是因为它把整轮重跑了一遍（7 次调用 / 5 个 `step`），
而这正是「不可恢复」的价格 —— 检查点存错的代价不是少存了一个字段，是重做全部步骤。
两个倍数的分母不同，**不许横向比较**（catalog §7.1）。