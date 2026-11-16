---
title: 检索增强生成 RAG
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [unsupported_by_retrieval] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 检索不支持结论、答案照写，流程 completed（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [2, 2.1] # mock 实跑：ok 648/322=2.0、failSilent 628/312=2.0；§6.1 禁 measured:false 写单值，上界只表示「未观测到放大」
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/contextual-retrieval
    kind: official
    assert: ["retrieval", "context", "grounding"]
tools: [] # 本页不声明工具：检索走数据面 ctx.retrieve（真服务），不是「声明一个假工具再回显参数」
---

## 这个模式解决什么

员工在自助门户问一句「差旅报销的提交时限是多少？」，这句话要变成工单回复框里的一句话答案 ——
中间的机器人在《差旅管理办法》里检索，把命中的条款片段交给模型，模型照着片段写结论。
RAG 的承诺不是「答得更好」，而是**答案能被材料核对**：回复发出去以后，客服拿着同样的知识库能逐字核对这个「30 天」是从哪条制度里来的。

不这么做会怎样：知识库当天没命中（改写的检索词是「差旅报销」，片段里一个数字没有），
模型照样凭参数记忆写下「30 天内提交」。工单回了、客户信了、没有任何报错 ——
而换一份知识库、换一个季度，它给出的还是同样自信的「30 天」。这不是答错了，是**这条答案不可核对**。

本页把「能被材料核对」落成一条可机器判的判据：答案里出现的每个数字，都必须在检索结果里出现过。

## 什么时候会失败

只要「检索命中率可测」这个前提不成立，RAG 就会**安静地**失效：不报错、不超时、状态干净。
两档用的代码和问题完全一样，差别只在检索计划的改写结果（查哪个库、拿什么词去查）：

| 档 | 检索计划 | 命中情况 | 事件流里看得到什么 |
|---|---|---|---|
| `ok` | `{"dataset":"contract-review","query":"差旅报销 提交时限"}` | 命中种子条款，片段里没有回答里的任何数字（回答不带数字） | `marker:RAG 有据作答 数字=-` → `completed`，无 `guard.block` |
| `failSilent` | `{"dataset":"contract-review","query":"差旅报销"}` | 片段里同样没有「30」，答案却仍写「30 天」 | `guard.block{rule:'quality-gate:unsupported-by-retrieval'}` + `note{marker:RAG 无据作答 数字=30}`，`terminatedBy` 仍是 `completed` |

`terminatedBy` 表达不了这一档：两次调用都成功、检索正常返回、没有异常。
坏的东西在**依据链**里，不在执行状态里 —— 所以判据只能是把答案里的数字逐个拿回检索结果里数一遍，
这正是 catalog §9.1 说的那类「安静地做错」。

## 怎么扩展

- **检索空就转人工，而不是让模型开口**：把「答案必须落在检索片段内」这条判据前移成分支 ——
  片段为空时直接回「未检索到，已转人工（工单 CS-88213）」，让模型没有机会用先验知识补数字。
- **把「有据」从数字升级到引用**：要求答案带上片段 id 与条款号（`依据：《差旅管理办法》第 4.2 条`），
  工单详情页可以点开原文；数字核对照旧当机器判据，引用让人工复核有落点。
- **知识库带生效日期，检索按 as_of 过滤**：制度改版后旧条款还在索引里，按 `as_of=工单创建时间` 过滤，
  避免「答案有据，但依据的是已经作废的版本」。

## 数据面：检索真连哪里

检索**不是**页内工具，而是 runtime 注入的数据面 `ctx.retrieve({dataset, query, topK})`：

- **真服务**：live 档打到 K6 的检索路由（pg + 向量服务，K5 种子语料四集：`contract-review` /
  `customer-complaints` / `procurement` / `samples`）；mock 档走同一形状的确定性桩（块文本固定、query 只回声），
  所以结构快照钉得住，而「桩不是检索器」这句话写在了 runtime 里。
- **dataset 映射**：本页问的是制度条款（《员工手册》《差旅管理办法》），四集里唯一的条款/制度文本形态是
  `contract-review`，于是把「政策条款库」映射到它；生产换自己的制度库时改 `scenario.ts` 的 `SCOPE.datasets`
  一处，`registry.datasets` 与它是同一份（双向闭合测试钉着）。
- **越界就是 403**：检索库不在 `SCOPE.datasets` 里 → 先发 `note{text:'scope:dataset-violation:<name>'}`
  再抛 `dataset-not-allowed`（live 档服务端同码 403），不把它当成「空结果」静默放过。
- **命中为空走缺证据分支**：片段为空时不问模型，直接回「未检索到相关条款」，让模型没有机会用先验知识补数字
  （这条分支只能在真库空结果时走到 —— 桩的块池永远非空，这正是 mock 与 live 的差别所在）。
- **字符预算**：片段 + 回答的总字符超过 `SCOPE.charBudget` 时发 `note{text:'scope:budget:tokens'}` 后继续 ——
  预算告警是成本口径的一部分，不是失效。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为本页第一次调用（`把问题改写成检索计划`）的字符和，
分子是整轮 run 的字符和总和（`llm.call.promptChars` + `llm.result.outputChars`），由 `costRatio(events)` 唯一实现。
检索调用不产生字符，不进分子 —— 这是本页与「多调几次模型」那类失效的区别。

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 首次调用的字符和 |
|---|---|---|---|---|---|
| ok | 2 | 807 | 60 | 867 | 867 ÷ (359+49) = 2.1 |
| failSilent | 2 | 807 | 55 | 862 | 862 ÷ (359+44) = 2.1 |

两档的字符比几乎一样（都是 2 次调用、提示词同构），区间写 `[2, 2.1]`（§6.1 禁 `measured: false` 写单值）。
**这正是本页要提醒的地方：字符比看不见「有没有依据」。** 检索空不省钱，它只是让人以为答对了 ——
成本指标再平静，也和这条答案能不能用无关。跨页的字符比不许横向比较（catalog §7.1）。