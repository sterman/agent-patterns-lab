---
title: 自一致性 self-consistency
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [correlated_samples, same_source_judge_no_signal] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [model-flake, silent] # 面一分票可见（模型侧抖动）；面二相关样本一致 → 假共识（catalog §9.1）
injected_globals: [] # 采样序号写进 prompt，不用 Date / Math
cost:
  unit: char-ratio
  measured: false
  range: [2, 3] # mock 实跑：ok 552/276=2.0（两票一致早停）/ fail 828/276=3.0（三票后分裂），口径见 src/runtime/cost.ts，非 token 倍数
  source: mock-fixtures
sources:
  - url: https://www.promptingguide.ai/techniques/consistency
    kind: official
    assert: ["self-consistency", "sample"]
tools: [] # 不引第三方库
---

## 这个模式解决什么

区域补货看板要回答一个具体的数：SKU 10086（华东-2 号仓，可用 120 件，日均 7 件/天）
第几天会跌破 10 件 —— 计划员按这个数字排补货单，早一天是压库存，晚一天是断货。
单次采样会抖，同一套代码同一份输入，隔一分钟再问就可能换个答案；所以同一问题独立采样三次再投票，
票一致才算数，票一分裂就转人工。前提是**采样真独立** —— 一旦相关，多数票只是把同一个偏见数了三遍。

不这么做会怎样：三票都答「17 天」，投票器看到「全票一致」就收工，计划员按 17 天排单，
实际第 16 天就跌破阈值 —— 流程 completed、没有一条告警，补货单晚了整整一天。

## 什么时候会失败

失效有两个面，本页各绑一档；两档的输入与代码完全一样，差别只在模型给的票。

| 档 | 场景 | 事件流里看得到什么 | 业务上读作 |
|---|---|---|---|
| `ok` | 三票都是 16（前两票一致就早停） | `marker:self-consistency 票=16×2` → `completed`，无 `guard.block` | 共识与算式一致，结论可用 |
| `fail` | 第 2 票给 17（主档，`model-flake`） | 三票 2:1 → `guard.block{rule:'vote-disagreement'}` + `terminatedBy='error'`，采样 3 次而非 2 次 | 结论由先抽到的那一票决定，不由证据决定 → 转人工 |
| `failSilent` | 三票都答 17（相关样本，`silent`） | `terminatedBy='completed'`，**没有** `vote-disagreement`；只有 `guard.block{rule:'quality-gate:unverified-consensus'}` 与 `note{marker:自一致但算错 票=17×2 正确=16}` | 假共识：票越齐越像「模型很确定」，其实是同一个偏见被数了几遍 |

**不一致 ≠ 不正确，一致也 ≠ 正确。** 投票器能回答的只有「这几票一样吗」，它不回答「这个答案对吗」。
所以本页在投票之后加了一道**不依赖模型**的质量门：用算式复算「库存 120、日销 7、阈值 10，第几天第一次低于 10 件」
（`firstDayBelow()`，纯算术，不投票、不问模型）。共识答案对不上算式时页面照常收尾，
只留那条质量门 —— 这就是 silent 档的形态：坏掉的证据长得像好证据。

面一至少还有声音（分裂会留 `vote-disagreement`，`terminatedBy` 也不是 `completed`）；
面二崩都不崩，交付的是错的，这是所有 `silent` 失效的共同形状。

## 怎么扩展

- **投票之外必须配一道独立校验**：算式的、外部检索的、或者人类判据都行 ——
  有独立信号，共识才有意义；没有它，一致性只能证明「同一个偏见被数了几遍」。
- **把采样差异当信号上报**：票型（2:1 / 3:0）与每票的答案一起写进补货单，
  运营看到 3:0 但复算不符时能立刻判断是「样本相关」而不是「库存算错」。
- **让采样真独立**：不同温度、不同的提问顺序、必要时换一个供应商的模型；
  同一 prompt 连发的三次几乎不是三次独立采样。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为第一次抽样调用（`采样 #1/3：…`）的字符和，
分子是整轮 run 的字符和总和，由 `costRatio(events)` 唯一实现、可由事件流复算。

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 首次调用的字符和 |
|---|---|---|---|---|---|
| ok | 2 | 548 | 4 | 552 | 552 ÷ 276 = 2.0 |
| fail | 3 | 822 | 6 | 828 | 828 ÷ 276 = 3.0 |
| failSilent | 2 | 548 | 4 | 552 | 552 ÷ 276 = 2.0 |

区间写 `[2, 3]`：多采一次就多一份成本，早停与否直接体现在调用次数上（2 vs 3）。
注意 `failSilent` 与 `ok` 的成本一模一样 —— **便宜的假共识和便宜的正确答案，在成本上看不出区别**，
分辨它们只能靠那道独立算式。跨页的字符比不许横向比较（catalog §7.1）。