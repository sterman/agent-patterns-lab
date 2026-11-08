---
title: 反思 reflection
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [same_source_judge_no_signal, no_termination_condition] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [silent, mechanism] # 判据无效但跑完（silent）+ 没有终止条件撞预算（mechanism），catalog §9.1
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [2.1, 9.3] # mock 实跑：silent 2.1 / ok 2.2 / mechanism 9.3，区间取三档 [min, max]，可复算依据见「成本口径」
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
| **本页 反思** | 同上，多一步「先选尺子」 | **外部校验 或 同源自评** | 同源自评时判据无效（silent）；自评永不判通过时循环没有终点、撞步数预算（mechanism） | `same_source_judge_no_signal` + `no_termination_condition` |

两页共用同一个标签，含义恰好互补：页 5 证明「同源裁判会给出噪音」，本页把**噪音的来源**指出来 ——
缺少外部判据时，reflection 的「评」这一步没有任何独立信息可加，它只是把初稿又复述了一遍。
页 5 的 ok/fail 都走同源自评，本页的 ok 换成外部校验，所以两页并排读时能看出：**换的不是轮次，是裁判的信号源**。

## 何时失效

唯一前提是「裁判能给出可验证、且与生成器独立的信号」。本页三档各站一边：ok 档是这个前提成立的样子，
另外两档是它不成立时的两种坏法 —— 判据没有信息（silent），或者连「什么时候停」都挂在裁判身上（mechanism）。

- **ok 档（外部校验）**：任务卡带可核验判据，页内规则函数数出「缺 监控」→ 改写补上 → 校验通过 → `completed`。
  规则函数不调模型，所以它与生成器天然独立，这一票是**信息**。
- **failSilent 档（同源自评）**：模型对「任务卡有没有外部判据」答「没有」，循环落到自评。
  自评第一次就给 `score=10`，稿子却仍缺「监控」一项 —— 流程 `completed`，`terminatedBy` 干净，
  分数是满分。指出问题的只有末尾那条质量门：
  `terminatedBy='completed'` + `guard.block{rule:'quality-gate:self-judge-no-signal'}` + `note{marker:reflection 同源自评 轮=0}`。
- **fail 档（同源自评 + 永不判通过）**：同一个场景、同一份任务卡，只把自评换成每次只给 `score=4` ——
  它既没有外部事实可核对，也给不出「够了」的判据。循环的唯一出口是裁判判通过（这里没有「最多改 N 轮」的兜底），
  于是改写没有终点：事件数撞上运行时上限 40，由预算强制收尾，`terminatedBy='error'`。
  这不是崩溃 —— 收尾前 runtime 先落一条类型化证据 `guard.block{rule:'steps-over-max'}`，
  紧跟其后才是 `note{text:'error: steps-over-max:40'}` 与 `run.end`（门 1 §1.1）。
  它读作「这个循环没有终止条件」：换同样的任务再跑一次，它照样停不下来。

后两条是两种不同的病：silent 坏在**判据没有信息**，mechanism 坏在**终止条件挂在裁判身上**。
正解要分开做 —— **换尺子**（把外部判据 测试 / 规则 / 人 接进循环）治前者；
再给循环一个**不依赖裁判**的业务停止条件（最大轮次 / 预算 / 超时）治后者。
运行时那条 40 事件的预算只是兜底，不该算设计的一部分：它拦得住失控，
但拦不住「烧掉 16 次调用才停」这件事本身（见「成本口径」）。
没有外部判据的任务，reflection 只是把同一份偏见抄两遍。

## 为什么 silent 档只能靠质量门，而 mechanism 档有类型化证据

`terminatedBy` 四个值表达不了「跑完了但做错了」。本页 failSilent 档的每个字段都是干净的：
三次调用都返回、自评给了满分、没有异常、没有超时。坏的东西不在事件流的「状态」里，而在**判据的独立性**里。
所以证据必须是质量门那条 `guard.block`：它读作「这一次的评没有外部信息可依」，
不是「模型这一次抽风了」——同类任务再跑一次，它还会给满分。

fail 档正好反过来：它坏在**过程**上，事件流里有类型化的账 —— `guard.block{rule:'steps-over-max'}`
紧贴 runtime 的 error note 之前落，`terminatedBy` 也不再是干净值。两档的差别就是「坏在结果」与「坏在过程」：
silent 要另立一条质量门才看得见，mechanism 本来就会在预算上留下痕迹。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（`任务卡：…`）的字符和，分子是整轮 run 的字符和总和，
由 `costRatio(events)` 唯一实现、可由事件流复算（`llm.call.promptChars` 与 `llm.result.outputChars` 各自求和）。

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 首次调用的字符和 |
|---|---|---|---|---|---|
| ok | 3 | 90 | 24 | 114 | 114 ÷ 51 = 2.2 |
| failSilent | 3 | 90 | 19 | 109 | 109 ÷ 52 = 2.1 |
| fail（mechanism） | 16 | 330 | 156 | 486 | 486 ÷ 52 = 9.3 |

区间写 `[2.1, 9.3]`，因为三个档的成本形状本来就不同：ok / failSilent 都在 3 次调用上下 ——
silent 这一档的坏法**不是靠烧预算烧出来的**，是判据无效；fail 档则是 16 次调用、9.3×，
它不是「有点贵」，是**停不下来**，一直烧到撞 40 事件上限才被预算截停。
这也正是把两档并排放的原因：同一份代码、同一个任务，只换裁判的输出，成本就差出一个数量级。
它仍然**不回答**「比单次直调贵几倍」（本页没有 `oneshot` 基线）。