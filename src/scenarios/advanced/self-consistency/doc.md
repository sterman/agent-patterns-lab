---
title: 自一致性 self-consistency
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [correlated_samples] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: model-flake # 采样是否互相独立由模型侧决定（catalog §9.1）
injected_globals: [] # 采样序号写进 prompt，不用 Date / Math
cost:
  unit: char-ratio
  measured: false
  range: [2, 3] # mock 实测：ok 2.0（两票一致早停）/ fail 3.0（三票后分裂），口径见 src/runtime/cost.ts，非 token 倍数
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

## 何时失效

**本页 fail 演示的是模型侧不确定性，不是输入坏了**（catalog §8 例外条款）：同一份问题，
这次第 2 票给了另一个答案 → 三票 2:1 分裂 → 投票不收敛，结论由先抽到的那一票决定。
对照档每次都给同一答案 → 前两票一致、2 次采样就早停 —— 两档的差异正好是这页最该被看见的数字：
**采样次数**（`event-count:llm.call` 3 vs 2）与早停与否。

> 说明（登记项 U13）：self-consistency 最要命的失效其实是「相关样本一致 → 假的自信」：
> 所有票都说同一个错答案，流程 `completed`、只有质量门看得见（属 `silent`）。那需要第二个标签，
> 是 catalog 层面的决定（PM 裁），本页按已签的 `model-flake` 形态给，不擅自改判。