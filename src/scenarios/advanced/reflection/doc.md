---
title: 反思 reflection
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [same_source_judge_no_signal, no_termination_condition] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [silent, mechanism] # 判据无效但跑完（silent）+ 没有终止条件撞预算（mechanism），catalog §9.1
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [2.2, 8.6] # mock 实跑：failSilent 2.2 / ok 2.3 / mechanism 8.6，区间取三档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["reflection", "evaluator", "feedback"]
tools: [] # 外部裁判是页内规则函数，不引第三方库
---

## 这个模式解决什么

发布前夜，SRE 值班同学要给版本 REL-2026.11.3 备一份上线检查清单，评审人按清单逐节签字才放行：
产物必须含「回滚」「监控」两节，每节一句可执行动作。reflection 让模型出稿、评一遍、再改 ——
省掉的是「人来回改三遍」的时间，但它**只在评的那一票有信息时**才省得下来。

不这么做会怎样：出稿之后没有可核对的判据，就让写稿的同一个模型自己打分。
它给了 10 分，稿子里却仍然只有「回滚预案」一节 —— 清单照样进了评审单，评审人看到的是「已自评通过」。
分数涨了，稿子没变好，而流程没有任何一处报错。

本页把裁判的**信号来源**写成一句可执行的判断：任务卡上有没有可核验的外部判据（规则、测试、断言）。
有 → 循环用外部尺子刹车；没有 → 只能让生成它的同一个模型给自己打分。同一个循环骨架，换一把尺子，结局完全不同。

## 什么时候会失败

前提是「裁判能给出可验证、且与生成器独立的信号」。三档各站一边：`ok` 是这个前提成立的样子，
另外两档是它不成立时的两种坏法 —— 判据没有信息（silent），或者连「什么时候停」都挂在裁判身上（mechanism）。

| 档 | 裁判 | 事件流里看得到什么 | 业务上读作 |
|---|---|---|---|
| `ok` | 外部规则（数「回滚」「监控」两节在不在） | `marker:reflection 外部校验通过 轮=1` → `completed`，无 `guard.block` | 规则说缺「监控」→ 补上 → 放行，这一票是信息 |
| `failSilent` | 同源自评，第一次就给 `score=10` | `terminatedBy='completed'` + `guard.block{rule:'quality-gate:self-judge-no-signal'}` + `note{marker:reflection 同源自评 轮=0}` | 自评满分、稿子仍缺「监控」：清单带着缺陷进了评审单 |
| `fail` | 同源自评，每次只给 `score=4` | 16 次调用后撞 40 事件上限：`guard.block{rule:'steps-over-max'}` + `note{text:'error: steps-over-max:40'}`，`terminatedBy='error'` | 改写没有终点：换同样的任务再跑一次，它照样停不下来 |

两档的病不一样：silent 坏在**判据没有信息**（跑完了、交付的是次品），mechanism 坏在**终止条件挂在裁判身上**
（这里没有「最多改 N 轮」的兜底，能刹住它的只剩运行时预算）。所以修法也要分开：
换尺子（把外部判据接进循环）治前者，再给循环一个不依赖裁判的业务停止条件（最大轮次 / 预算 / 超时）治后者。

`terminatedBy` 四个值表达不了 failSilent 这一档：三次调用都返回、自评给了满分、没有异常、没有超时。
坏的东西在**判据的独立性**里，所以证据只能是质量门那条 `guard.block` ——
它读作「这一次的评没有外部信息可依」，不是「模型这一次抽风了」。

与 [页 5 评测-优化](../../base/evaluator-optimizer/doc.md) 的差别只有一处：页 5 的 ok/fail 都走同源自评，
本页的 ok 换成外部校验。两页并排读能看出：**换的不是轮次，是裁判的信号源**。

## 怎么扩展

- **把评审单的检查项变成判据**：上线清单的「回滚」「监控」本来就写在发布规范里，直接抽成规则函数或测试，
  让外部尺子数它；人只处理规则回答不了的那部分（比如回滚演练是否真做过）。
- **给循环加一个业务停止条件**：`最多 3 轮 / 本次预算 ≤1500 字符 / 超 10 分钟转人工`，
  到点就带着当前稿交人；这与「裁判永远不满意」无关，是流程自己的刹车。
- **留痕两样东西**：每轮的分数与每轮缺什么一起写进变更单的审计日志 ——
  只看分数会以为在进步，只看缺项才知道下一步改什么。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（`任务卡：…`）的字符和，分子是整轮 run 的字符和总和，
由 `costRatio(events)` 唯一实现、可由事件流复算（`llm.call.promptChars` 与 `llm.result.outputChars` 各自求和）。

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 首次调用的字符和 |
|---|---|---|---|---|---|
| ok | 3 | 654 | 24 | 678 | 678 ÷ 295 = 2.3 |
| failSilent | 3 | 646 | 19 | 665 | 665 ÷ 296 = 2.2 |
| fail（mechanism） | 16 | 2385 | 156 | 2541 | 2541 ÷ 296 = 8.6 |

区间写 `[2.2, 8.6]`，因为三档的成本形状本来就不同：ok / failSilent 都在 3 次调用上下 ——
silent 这一档的坏法**不是靠烧预算烧出来的**，是判据无效；fail 档则是 16 次调用、8.6×，
它不是「有点贵」，是**停不下来**，一直烧到撞 40 事件上限才被截停。
它仍然**不回答**「比单次直调贵几倍」（本页没有 `oneshot` 基线），跨页的倍数也不许横向比较。