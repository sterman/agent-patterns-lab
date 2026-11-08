---
title: 自一致性 self-consistency
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [correlated_samples, same_source_judge_no_signal] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [model-flake, silent] # 面一分票可见（模型侧抖动）；面二相关样本一致 → 假共识（catalog §9.1）
injected_globals: [] # 采样序号写进 prompt，不用 Date / Math
cost:
  unit: char-ratio
  measured: false
  range: [2, 3] # mock 实跑：ok 2.0（两票一致早停）/ fail 3.0（三票后分裂），口径见 src/runtime/cost.ts，非 token 倍数
  source: mock-fixtures
sources:
  - url: https://www.promptingguide.ai/techniques/consistency
    kind: official
    assert: ["self-consistency", "sample"]
tools: [] # 不引第三方库
---

## 这个模式解决什么

同一问题采样多次，用「多数票」当答案：单次采样会抖，多次独立采样的共识更稳。
前提是**采样真独立** —— 一旦相关，多数票只是把同一个偏见数了三遍。

## 何时失效：两个面

### 面一：分票（`model-flake`，本页主档）

**本页 fail 演示的是模型侧不确定性，不是输入坏了**（catalog §8 例外条款）：同一份问题，
这次第 2 票给了另一个答案 → 三票 2:1 分裂 → 投票不收敛，结论由先抽到的那一票决定。
对照档每次都给同一答案 → 前两票一致、2 次采样就早停 —— 两档的差异正好是这页最该被看见的数字：
**采样次数**（`event-count:llm.call` 3 vs 2）与早停与否。

### 面二：全票一致但错（`silent`，第二条标签 `same_source_judge_no_signal`）

**不一致 ≠ 不正确，一致也 ≠ 正确。** 投票器能回答的只有「这几票一样吗」，它**不回答**「这个答案对吗」。
样本相关时（同一个模型、同一种提问方式、同一条上下文），一个错答案会被原样复述几遍：
三票全 `17` → 前两票一致 → 早停 → `votes.every(...)` 通过 → 流程 `completed`，
事件流里**没有** `vote-disagreement`。这就是 `silent` 侧：跑完了，交付的是错的。

为什么这比面一更危险：

- **面一有声音**。2:1 分裂会留 `guard.block{rule:'vote-disagreement'}`，`terminatedBy` 也不是 `completed`，
  任何人看事件流都知道「这次结论不可靠」。
- **面二没有声音**。票越齐，越像「模型很确定」；而高度一致的票恰恰在提示**样本不独立** ——
  「共识」证明的是采样相关，不是答案正确。坏掉的证据长得像好证据，这是所有 `silent` 失效的共同形状。

所以本页在投票之后加了一道**不依赖模型**的质量门：用算式复算「库存 120 件、每天卖 7 件，
第几天第一次低于 10 件」（`firstDayBelow()`，纯算术，不投票、不问模型）。共识答案对不上算式时，
页面照常收尾（`terminatedBy: completed`），并留下类型化证据
`guard.block{rule:'quality-gate:unverified-consensus'}` —— 这就是本页 `silent` 档被质量门拦下的形态。

结论：self-consistency 必须配一道独立校验（算式、外部检索、人类判据都行）。
没有它，一致性只能证明「同一个偏见被数了几遍」。