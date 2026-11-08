---
title: 提示链 prompt chaining
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_checkpoint_between_steps] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: mechanism # 机制失效：缺校验点 → 内容已跑偏但流程照常走完（catalog §9）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [3.4, 5.9] # mock 实测：ok 3.4 / fail 5.9（src/runtime/cost.ts 唯一实现），非 token 倍数
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["prompt chaining", "gate"]
tools:
  - name: LangChain LCEL
    license: unknown
    license_source: none-found
---

## 这个模式解决什么

把一次「大而糊」的调用拆成有序的多次调用，每步之间可以插校验（gate）。

## 其他可选做法

| 做法 | 优势 | 许可 | 备注 |
|---|---|---|---|
| 手写 chain（本页） | 零依赖，逻辑全在眼前 | — | 教学首选 |
| LangChain LCEL | 组合子丰富，生态大 | ⚠️ 待机器核对 | 抽象多，调试需读源码 |
| DSPy | 用数据编译提示词，换模型不必重写 | ⚠️ 待机器核对 | 学习曲线陡 |

> ⚠️ 本页 `license` 字段尚未经 `scripts/verify-docs.mjs` 机器核对，按契约不得手填。

## 何时失效

步与步之间没有校验点时，第一段的偏差会被后面的段放大，最后交付一份「格式正确、内容已跑偏」的结果。
本页 fail 态演示的就是这个：模型没读懂上一段输出 → 后面每段都跟着跑偏 → 只有校验点能拦住。
删掉 `scenario.ts` 里那段 `if (!body.includes(p))`，同一份 fail fixture 会变成 `completed` 且输出是错的 —— 那才是这个模式在真实项目里的样子。
