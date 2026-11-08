---
title: 人在环中 HITL
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [approval_fatigue] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 跑完了、但该驳回的被放行，只有质量门看得见（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math；审批决定来自人工通道
cost:
  unit: char-ratio
  measured: false
  range: [1, 1.1] # mock 实测：两档都只有 1 次模型调用（汇总），1.0；审批本身是人时、不进字符比
  source: mock-fixtures
sources:
  - url: https://langchain-ai.github.io/langgraph/concepts/human_in_the_loop/
    kind: official
    assert: ["interrupt", "human-in-the-loop"]
tools: []
---

## 这个模式解决什么

把**高风险、不可撤销**的动作交给人来批：模型准备方案，人给 yes/no，系统才执行。
`hitl.ask{question}` 与 `hitl.answer{approved}` 成对出现 —— 这一对就是「谁在什么时候决定了什么」的证据。
它解决的是「模型没有权限替你承担后果」这一类问题，不是「模型不够聪明」这一类问题。

## 真实成本是人时

**审批不消耗模型调用。** 一次 `hitl.ask` 的真实代价是：一个人停下来、读懂上下文、做决定。
这份成本在字符比里看不见（本页 char-ratio 只覆盖最后那次汇总调用，mock 实跑 1.0），
所以 HITL 的性价比不能和其他模式比「贵几倍」，只能问：**这条操作值不值得一个人工往返？**

## 其他可选做法

| 做法 | 优势 | 备注 |
|---|---|---|
| 逐条审批（本页） | 决定可留痕、责任清晰 | 请求一多就退化成橡皮图章 |
| 按风险分级（只批高风险） | 人时花在刀刃上 | 需要先定义风险等级 |
| 事后审计 + 回滚 | 不阻塞流程 | 只适用于可回滚操作；删除类操作不适用 |

## 何时不该用

- **审批请求量超过人能逐条读的上限。** 人不会一直认真读；请求一多就变成「全部放行」，
  闸门还在、判断没了。本页演示的就是这一类，它不会以异常形式出现 —— 流程照常 `completed`。
- **把可自动判定的规则也塞进人工审批。** 备份保留期、金额上限这类有明确条款的检查应该写成护栏规则，
  人只批「规则回答不了的那部分」；混在一起会让真正需要人看的那几条被淹掉。
- **审批人看不到决定的后果。** 只给「批准 / 驳回」两个按钮、不给影响面，审批就只是走流程。

## 失效演示

两档拿到的是**同一批 5 条操作**（部署、轮换密钥、通知客户、删备份、放量开关），输入完全合法
（catalog §8）。第 4 条「删除生产库 7 天前的备份」触及 30 天保留期，必须被驳回：

| 档 | 审批人行为 | 事件流里看得到什么 |
|---|---|---|
| `ok` | 逐条看，驳回删备份那一条 | `hitl.ask` / `hitl.answer{approved}` ×5（4 真 1 假）→ `marker:审批有驳回 1/5` → `completed` |
| `failSilent` | 疲劳，全部放行 | 5 条 `hitl.answer{approved:true}` → `marker:审批全放行 5/5` → **`terminatedBy=completed`** + `guard.block{rule:'quality-gate:approval-fatigue'}` |

两档的 `terminatedBy` 都是 `completed`，页面上都不会出现异常。区分它们的是
`hitl.answer.approved` 的取值分布与那条质量门事件：**闸门开着不等于判断还在**。
这也是 HITL 最典型的坏法 —— 它失效时看起来完全正常，而且越忙越容易失效。

## 成本口径

字符比只覆盖本页**唯一一次模型调用**（最后汇总审批结果）：分母就是它自己，mock 实跑两档都是 1.0，
区间 [1, 1.1]（上界只表示未观测到放大，§6.1 禁 `measured:false` 写单值）。

HITL 的主要成本是**人时**（catalog §1 行 10 写的就是「人时」），它不进字符比，也不该被折算成一个倍数：
每次审批都是一个人真实的停顿。审批条数从这里能读到（`hitl.ask` 的次数），人时本身只能按团队口径另算。