---
title: 护栏/守卫 guardrails
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [stale_rule_definition] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: mechanism # 机制失效：规则定义过期，把合法输入判成非法（误杀）（catalog §9）
injected_globals: [] # 本页不用 Date / Math
cost:
  unit: char-ratio
  measured: false
  range: [1, 1.5] # mock 实测（src/runtime/cost.ts 唯一实现）：ok 1.5（2 次调用）/ fail 1.0（闸门拦下，1 次调用），非 token 倍数
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["guardrails", "validation"]
tools: []
---

## 这个模式解决什么

在模型调用前后放一道**规则闸门**：输入不合规就别进模型，输出不合规就别交给下游。
它的价值是**确定性**——闸门不依赖模型，规则写对了就一定会拦住、写错了就一定会放行，
所以它既是安全边界，也是一处必须被维护的契约。

## 护栏的成本结构

护栏本身**不调模型**：一次字符串/结构比对而已，成本增量 ≈0（catalog §1 行 9）。
它真正的成本不在算力，在**维护**：规则是一段会过期的业务定义，业务变了规则没变，
闸门就会开始做错事 —— 而且做得非常安静。

## 其他可选做法

| 做法 | 优势 | 备注 |
|---|---|---|
| 手写规则闸门（本页） | 确定性、可解释、零依赖 | 规则要跟着业务改；过期即成误杀 |
| schema 校验（如 JSON Schema） | 结构类约束表达力好 | 管形状不管语义 |
| 模型裁判 | 能判语义 | 不确定、有成本，且与生成同源时没有独立信号 |

## 何时不该用

- **规则定义没有 owner、不做版本化。** 业务升级（订单号格式、金额上限、地区名单）之后规则不更新，
  闸门就会拦合法输入。本页演示的正是这一类：拦截量看起来在正常工作，实际拦下的全是好请求。
- **规则要判断语义。** 「这段话是否合规」不是正则能回答的问题；把语义判断塞进字符串规则，
  过严（误杀）和过松（漏放）会同时发生。
- **需要给规则本身做灰度。** 闸门是硬开关，没有观察期；上线新规则前得能对比放行/拦截的分布，
  否则第一次调整就是全量。

## 失效演示

两档的工单都**合法**（catalog §8：输入不坏，是模式不适配），差别只在订单号用的是哪一代格式：

| 档 | 订单号 | 事件流里看得到什么 |
|---|---|---|
| `ok` | `ORD-1024`（旧系统格式） | 闸门放行 → 受理 → `marker:放行` → `completed`，无 `guard.block` |
| `fail` | `A-2024`（现行格式） | `note{marker:误杀 合法订单号 A-2024}` → `guard.block{rule:'stale-rule:order-id-format'}` → `terminatedBy=error` |

`guard.block` 的 `rule` 就是这条过期规则的名字：它拦住的是**一个完全合法的请求**。
把 `scenario.ts` 里的 `ORDER_ID_RULE` 改成现行格式（`/^A-\d{4}$/`），同一份 `fail` 就会放行 ——
「拦住了」和「拦对了」是两件事，护栏的失效恰恰长得像在工作。

## 成本口径

口径是**步进放大（字符比）**：Σ(promptChars + outputChars) ÷ 分母（本页第一次调用，即抽取工单字段）。
mock 实跑：`ok` 2 次调用、1.5；`fail` 1 次调用、1.0（闸门在第二次调用之前就拦下了），区间 [1, 1.5]。

catalog §1 行 9 给的是**增量**口径 ≈0（`catalog-v1`，未实测）——闸门自己不调模型，
所以它不增加调用次数；本页这两个数只覆盖闸门前后的模型调用，`measured: false` 因而只报区间。
跨页的字符比不能横向比较。