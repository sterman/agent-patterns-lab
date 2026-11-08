---
title: 提示链 prompt chaining
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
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
