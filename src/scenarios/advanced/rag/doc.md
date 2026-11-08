---
title: 检索增强生成 RAG
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [unsupported_by_retrieval] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 检索不支持结论、答案照写，流程 completed（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [2.6, 2.8] # mock 实跑：ok 2.6 / failSilent 2.8，区间取两档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/contextual-retrieval
    kind: official
    assert: ["retrieval", "context", "grounding"]
tools: [] # 检索工具 search_kb 是 scenario 里声明的页内工具，不引第三方库
---

## 这个模式解决什么

先检索、再作答：把与问题相关的文档片段取回来，让模型**照着材料**写答案，而不是照着参数记忆写。
RAG 的承诺不是「答得更好」，而是「答案能被材料核对」—— 这条承诺一旦不成立，RAG 就退化成一个更贵的对话。

本页把「能被材料核对」落成一条可机器判的判据：答案里出现的每个数字，都必须在检索结果里出现过。

## 事件流

| 阶段 | 事件 | 说明 |
|---|---|---|
| 查询改写 | `llm.call` / `llm.result` + `note{检索词：…}` | 由模型把问题变成检索词 |
| 检索 | `tool.call{tool:'search_kb'}` / `tool.result` + `note{检索结果（N 字符）}` | mock 工具回显参数（与 ReAct 页同一约定），命中片段就在回显里 |
| 作答 | `llm.call` / `llm.result` + `note{回答：…}` | 只允许用检索结果里出现过的数字 |
| 判据 | `note{marker:RAG 有据/无据作答}` +（无据时）`guard.block{quality-gate:unsupported-by-retrieval}` | 有据 / 无据由代码数出来，不由模型自称 |

## 何时失效

唯一前提是「检索命中率可测」，即答案能被检索结果核对。这条不成立时，RAG 的失效**不报错**：

- **ok 档**：改写后的检索词带上「30 天」，检索结果里就有这个数字 → 答案「30 天内提交」有据 →
  `terminatedBy='completed'`，marker 写 `有据作答`，没有 guard。
- **failSilent 档**：检索词只有「差旅报销」，检索结果里**一个数字都没有**；答案却照样写「30 天内提交」——
  这个 30 天不是检索支持的，是先验知识补的。流程照常 `completed`，`terminatedBy` 干净，
  唯一指出问题的是 `guard.block{rule:'quality-gate:unsupported-by-retrieval'}` 与
  `note{marker:RAG 无据作答 数字=30}`。

这一档最容易被误读成「模型很聪明，检索为空也能答」。它不是：这个答案是**不可核对的**，
换一份知识库、换一个季度，它照样会给出同样自信的「30 天」。检索为空时正确的行为是带着「未检索到」回答，
或者直接停下 —— 而不是把先验记忆当成检索结果。

## 为什么这一档是 silent

`terminatedBy` 表达不了「跑完了但结论没有依据」：两次调用都成功、工具返回 `ok:true`、没有超时、没有异常。
坏的东西在**依据链**里，不在执行状态里。所以证据只能是质量门那条 `guard.block` 加上无据标记的 `note`，
不能靠 `terminatedBy` 判断 —— 这正是 catalog §9.1 说的那类「安静地做错」。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（`把问题改写成检索词`）的字符和，
分子是整轮 run 的字符和总和（`llm.call.promptChars` + `llm.result.outputChars`），由 `costRatio(events)` 唯一实现。
工具调用不产生字符，不进分子 —— 这是本页与「多调几次模型」那类失效的区别。

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 首次调用的字符和 |
|---|---|---|---|---|---|
| ok | 2 | 70 | 25 | 95 | 95 ÷ 37 = 2.6 |
| failSilent | 2 | 60 | 15 | 75 | 75 ÷ 27 = 2.8 |

区间写 `[2.6, 2.8]`：两档调用数相同，`failSilent` 反而略高，只是因为它的分母（检索词更短）更小 ——
**分母不同的倍数不许横向比较**（catalog §7.1）。本页的成本与检索质量无关：检索空不省钱，它只是让人以为答对了。