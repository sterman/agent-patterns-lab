---
title: 评测-优化 evaluator-optimizer
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [same_source_judge_no_signal, no_termination_condition] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [silent, mechanism] # 改差（silent）+ 不终止（mechanism）（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math
cost:
  unit: char-ratio
  measured: false
  range: [5.8, 24.3] # mock 实测三档：ok 6.8 / failSilent 5.8 / fail 24.3，区间取 [min, max] —— 下界是 failSilent 不是 ok（D4 补正；可复算依据见「成本口径」一节的字符数表）
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["evaluator", "optimizer", "loop"]
tools: []
---

## 这个模式解决什么

一个生成器反复出稿，一个裁判打分，不达标就改 —— **前提是裁判能给出可验证、且与生成器独立的信号**。

判据不是「裁判说了好」，而是「裁判的好能被外部事实核对」：测试通过、schema 通过、检索命中、断言成立。
裁判与生成器同源时，它评的是「这段文字像不像好文章」，不是「任务要求满足没有」—— 分数会一路涨，稿子可以一路变差。

`scenario.ts` 的循环只有三行骨架：出稿 → 评审取 `score=N` → 不到 10 就改写。全部控制流都挂在裁判的输出上，
所以这一页的两类失效都发生在裁判身上，而不是发生在生成器身上。

## 其他可选做法

| 做法 | 优势 | 备注 |
|---|---|---|
| 手写循环（本页） | 零依赖，终止条件与质量门都写在眼前，事件流即证据 | 教学首选；循环边界要自己守 |
| 单次生成后人工评审 | 评审者是独立信号源，最能判「要点还在不在」 | 人时不可忽略；不能进自动化流水线，也不可复现 |
| 用测试用例当裁判 | 信号可验证、可重复、与生成器天然独立 | 需要先有能表达「好」的用例；覆盖不到的维度照样无人评 |

三种做法的分界不在代码量，而在**裁判信号的独立性**：第三条的信号来自任务侧，第二条来自人，第一条只能借第二条或第三条的裁判，
借不到就退化成「模型给自己打分」。

## 何时不该用

两个前提任一不成立，这个模式就不该用，本页两档 fail 各演示一个：

1. **裁判与生成同源，没有独立信号**：分数单调上升，稿子可以单调退化。这类失效不报错，流程照常 `completed`。
2. **裁判本身不可终止**：终止条件完全交给裁判时，「够了」这件事也只能由模型说了算，循环没有外部刹车。

第 1 条的正解是换裁判（测试 / 规则 / 人），不是加轮次；第 2 条的正解是给循环一个**外部**预算或硬判据，而不是指望裁判良心发现。

## 两档失效各演示什么

**`failSilent` 档 —— 分数涨了，稿子退化了。** 裁判两轮打 9 分、10 分，改写后的稿子却把「要点」弄丢了：

- `terminatedBy='completed'`，`guard.block{rule:'quality-gate:revision-degraded'}`，事件里**只有这一条**指出问题。换句话说：只看 `terminatedBy` 与两轮 `score`（9 → 10），这一档和 ok 档在事件流上无法区分 —— 差别只在这条 guard.block 与稿子里还有没有「要点」。
- 分数字段本身是干净的（`评审 score=9` → `评审 score=10`），所以「看分数有没有涨」这个最自然的监控对这类失效完全无效。
- 质量门的判据是稿子里还在不在「要点」，一条内容断言，不是再调一次模型问它好不好 —— 再问一次同源裁判，只会再得一个 10 分。

**`fail` 档 —— 裁判永不满意，循环被预算拦住。** 裁判永远回 `score=4`，`while (score < 10)` 没有出口：

- 事件数撞到上限 40 时收尾，`terminatedBy='error'`，事件流末尾是 `note{text:'error: steps-over-max:40'}`。
- 这一档的定位证据是**这条 note**，不是 `guard.block`：被预算拦住时没有任何 guard 判定过内容，能指出「怎么坏的」只有「它一直没停」这件事。
- 这不是异常路径：每轮调用和评分都正常返回，坏的是「终止条件只存在于裁判的评分里」这个结构。事件流里 `error` 这个词指的是预算记账，不是抛错。
- 循环自身没有任何出口：`fail` 档里改写已经跑了 7 轮、评审回了 8 次 `score=4`，每一轮都「成功」，循环仍然在等一个不会来的 10 分。停下来的是预算，不是这段代码。
- 本页把上限压成 40 个事件，是为了让「不终止」变成可观测的形态，而不是让它变得可接受 —— 真实环境里同样的结构会一直改写下去。

## 与 supervisor 页共用的标签

`no_termination_condition` 不专属本页：supervisor 页也用它，两页的共同点是**终止条件挂在模型输出上** ——
supervisor 等子 agent 说「足够」，本页等裁判给够分。区别只在谁在说话，不在结构。
所以两页这一档的证据形态也一样：`terminatedBy≠completed` + 含 `steps-over-max` 的 note，没有 `guard.block`。
看到某个循环的出口写成了一个模型判断（`if (score >= 10)`、`if (enough)`），就该先问一句：模型不给这个值时，谁来停？

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（`写草稿`）的字符和，分子是整轮 run 的字符和总和，
由 `costRatio(events)` 唯一实现、可由事件流复算：把 `llm.call.promptChars` 与 `llm.result.outputChars` 各自求和，
再除以「首次 `promptChars 3` + 首次 `outputChars 9` = **12**」。三档实测与复算过程如下（一位小数，`measured: false`）：

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 12 |
|---|---|---|---|---|---|
| ok | 4 | 44 | 38 | 82 | 6.8 |
| failSilent | 4 | 38 | 32 | 70 | 5.8 |
| fail | 16 | 170 | 121 | 291 | 24.3 |

区间写 `[5.8, 24.3]`：取三档的最小到最大，**不是 ok 到 fail** —— `failSilent` 的改写更短，比 ok 反而便宜，
拿 ok 当下界会漏掉本页最便宜的那一档（D4）。
它回答的问题只有一个：**这一页内部越走越贵吗** —— 每多一轮评审 + 改写就多两次调用，16 次调用是「没停下来」的直接后果。
它不回答「比单次直调贵几倍」：那需要 `oneshot` 基线，本页没有，所以不做任何跨页、跨模式的倍数比较。