---
title: 反思 reflection
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [same_source_judge_no_signal] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 无外部裁判信号时分数照涨、稿子照退，流程 completed（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [2.1, 2.2] # mock 实跑：ok 2.2 / failSilent 2.1，区间取两档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["reflection", "evaluator", "feedback"]
tools: [] # 外部裁判是页内规则函数，不引第三方库
---

## 这个模式解决什么

出稿 → 评 → 改，直到裁判说够了。reflection 的价值全压在**裁判这一票**上：
它必须能回答「这一稿到底哪里不合格」，而不是「这一稿读起来像不像好文章」。

本页把裁判的**信号来源**写成一句可执行的判断：任务卡上有没有可核验的外部判据（规则、测试、断言）。
有 → 循环用外部尺子刹车；没有 → 只能让生成它的同一个模型给自己打分。
同一个循环骨架，换一把尺子，结局完全不同。

## 与页 5（evaluator-optimizer）的对照 —— 两页必须一起看

| 页 | 循环骨架 | 裁判 | 失效形态 | 标签 |
|---|---|---|---|---|
| [页 5 评测-优化](../../base/evaluator-optimizer/doc.md) | 出稿 → 评审 → 改写 | 同源（模型自评） | 分数单调上升、稿子退化（silent）；裁判永不满意撞预算（mechanism） | `same_source_judge_no_signal` + `no_termination_condition` |
| **本页 反思** | 同上，多一步「先选尺子」 | **外部校验 或 同源自评** | 只有同源自评时判据无效（silent） | `same_source_judge_no_signal` |

两页共用同一个标签，含义恰好互补：页 5 证明「同源裁判会给出噪音」，本页把**噪音的来源**指出来 ——
缺少外部判据时，reflection 的「评」这一步没有任何独立信息可加，它只是把初稿又复述了一遍。
页 5 的 ok/fail 都走同源自评，本页的 ok 换成外部校验，所以两页并排读时能看出：**换的不是轮次，是裁判的信号源**。

## 何时失效

唯一前提是「裁判能给出可验证、且与生成器独立的信号」。这条不成立时，本页两档各站一边：

- **ok 档（外部校验）**：任务卡带可核验判据，页内规则函数数出「缺 监控」→ 改写补上 → 校验通过 → `completed`。
  规则函数不调模型，所以它与生成器天然独立，这一票是**信息**。
- **failSilent 档（同源自评）**：模型对「任务卡有没有外部判据」答「没有」，循环落到自评。
  自评第一次就给 `score=10`，稿子却仍缺「监控」一项 —— 流程 `completed`，`terminatedBy` 干净，
  分数是满分。指出问题的只有末尾那条质量门：
  `terminatedBy='completed'` + `guard.block{rule:'quality-gate:self-judge-no-signal'}` + `note{marker:reflection 同源自评 轮=0}`。

第 2 条的正解不是「多改几轮」，也不是「把自评阈值提到 11 分」，而是**换尺子**：
把外部判据（测试 / 规则 / 人）接进循环。没有外部判据的任务，reflection 只是把同一份偏见抄两遍。

## 为什么这一档是 silent

`terminatedBy` 四个值表达不了「跑完了但做错了」。本页 failSilent 档的每个字段都是干净的：
三次调用都返回、自评给了满分、没有异常、没有超时。坏的东西不在事件流的「状态」里，而在**判据的独立性**里。
所以证据必须是质量门那条 `guard.block`：它读作「这一次的评没有外部信息可依」，
不是「模型这一次抽风了」——同类任务再跑一次，它还会给满分。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（`任务卡：…`）的字符和，分子是整轮 run 的字符和总和，
由 `costRatio(events)` 唯一实现、可由事件流复算（`llm.call.promptChars` 与 `llm.result.outputChars` 各自求和）。

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 首次调用的字符和 |
|---|---|---|---|---|---|
| ok | 3 | 90 | 24 | 114 | 114 ÷ 51 = 2.2 |
| failSilent | 3 | 90 | 19 | 109 | 109 ÷ 52 = 2.1 |

区间写 `[2.1, 2.2]`：两档都在 3 次调用上下，说明本页的失效**不是靠烧预算烧出来的** ——
reflection 的坏法是判据无效，不是成本爆炸。它也**不回答**「比单次直调贵几倍」（本页没有 `oneshot` 基线）。