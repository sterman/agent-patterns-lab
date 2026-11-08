---
title: 记忆 memory（写/读）
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_eviction_policy] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 跑完了、但答案落在旧记忆上，只有质量门看得见（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math，轮次写进 key
cost:
  unit: char-ratio
  measured: false
  range: [3.6, 3.9] # mock 实测（src/runtime/cost.ts 唯一实现）：ok 3.9（4 次调用）/ failSilent 3.6（6 次调用），非 token 倍数
  source: mock-fixtures
sources:
  - url: https://langchain-ai.github.io/langgraph/concepts/memory/
    kind: official
    assert: ["memory", "short-term"]
tools: []
---

## 这个模式解决什么

把对话里的事实**写**进记忆库，回答时再**读**回来，让跨轮次的信息不必挤在一次上下文里。
写与读是一对：`memory.write{key}` 记下「写了哪一条」，`memory.read{key, hit}` 记下「读了哪一条、读没读到」。
本页这两类事件都是真的发出来的，所以「读到的不是当下需要的」这件事能直接从事件流上看出来。

## 记忆策略里真正难的那一半

写入本身不难，难的是**什么该被忘掉**：

| 策略 | 什么时候该用 | 没它会怎样 |
|---|---|---|
| 容量上限 / 淘汰最旧（LRU、TTL） | 会话会长期累积事实 | 库只长不缩，读窗口里全是旧条目 |
| 按主题覆盖（key 稳定） | 同一件事反复更新（偏好、项目） | 同一主题写 N 份，读回来互相矛盾 |
| 按相关性检索 | 事实量大、问题各不相同 | 只能按写入顺序取，取到的与问题无关 |

本页只演示第一行的缺失：**没有淘汰策略**。写入按轮次追加、永不淘汰，读取又固定取前 2 条，
于是每一次写都在把读窗口往旧的方向推。

## 何时不该用

- **会话会长期累积事实、又没有淘汰/排序策略。** 记忆越多，读窗口越容易被旧条目占满。
  失败不表现为异常，而是「答案很流畅，但答的不是当下这个问题」。
- **事实会互相更新（偏好、额度、地址）。** 追加式写入会让新旧版本同时存在，读哪一条取决于顺序。
  这类数据该用稳定 key 覆盖，而不是 `turn-N`。
- **只需要一次上下文就够的任务。** 加一层记忆库只是把同一份信息多搬一次，没有收益。

## 失效演示

两档拿到的是**同样合法**的对话历史，差别只在长度（catalog §8：输入不坏，是模式不适配）：

| 档 | 会话 | 事件流里看得到什么 |
|---|---|---|
| `ok` | 2 轮（含退货政策） | `memory.write` ×2 → `memory.read{hit:true}` ×2 → 答案含「7 天」→ `completed`，无质量门 |
| `failSilent` | 4 轮（退货政策在第 4 轮） | `memory.write` ×4 → 读窗口仍是 `turn-1/turn-2`（`hit:true`），`memory.read{turn-4, hit:false}` → 答案落在旧偏好上 → **`terminatedBy=completed`** + `guard.block{rule:'quality-gate:stale-memory'}` |

`failSilent` 这档最容易被漏掉：`terminatedBy` 是干净的 `completed`，页面上没有任何异常，
唯一的结构化证据是那条 `hit:false` 和质量门事件。生产里「agent 答得很顺但答错了」多半长这样。

## 成本口径

口径是**步进放大（字符比）**：Σ(promptChars + outputChars) ÷ 分母（本页第一次调用，即「切分对话历史」）。
mock 实跑：`ok` 4 次调用、3.9；`failSilent` 6 次调用、3.6，区间 [3.6, 3.9]。

catalog §1 行 8 给的是**增量**口径：每次写 ≈+1× 调用、每次读 ≈+1× 调用（`catalog-v1`，未实测）；
本页的数字是 mock fixture 实跑的字符比，两档调用数差别（4 vs 6）就来自写入条数，因此只报区间、
不报单值，也不是 token 倍数。跨页的字符比不能横向比较。