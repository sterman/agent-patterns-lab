---
title: 提示链 prompt chaining
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_checkpoint_between_steps, no_schema_retry] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [mechanism, silent] # fail 档验机制失效（校验点直接失败），failSilent 档验安静失效（跑通了但内容是错的）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [3.4, 5.9] # mock 实测：ok 3.4 / fail 与 failSilent 都是 5.9（src/runtime/cost.ts 唯一实现），非 token 倍数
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

把一次「大而糊」的调用拆成有序的多次调用：上一步的输出就是下一步的输入，
每一步都小到能被单独检查，也就给了你在步间插校验（gate）的位置。

代价是**误差会沿链传导**：链上任何一步跑偏，后面每一步都在错误前提上继续做对格式。
所以这个模式的价值不在「拆开」，而在拆开之后**每步之间的那道门**。

## 其他可选做法

| 做法 | 优势 | 许可 | 备注 |
|---|---|---|---|
| 手写 chain（本页） | 零依赖，逻辑全在眼前 | — | 教学首选 |
| LangChain LCEL | 组合子丰富，生态大 | ⚠️ 待机器核对 | 抽象多，调试需读源码 |
| DSPy | 用数据编译提示词，换模型不必重写 | ⚠️ 待机器核对 | 学习曲线陡 |

> ⚠️ 本页 `license` 字段尚未经 `scripts/verify-docs.mjs` 机器核对，按契约不得手填。

## 何时不该用

- **步间靠自然语言约定、没有 schema 校验与重试的链**：上游输出是自由文本，下游只能「尽力理解」。
  一旦上游格式破了，整条链没有地方能重来，只能带着破格式一路跑到底，最后一步才失败 —— 而那时已经付了每一步的钱。
- **只做格式校验、不校验内容的链**：格式门能告诉你「三段都写了」，不能告诉你「三段写的是同一句话」。
  内容漂移在只有格式校验时会**安静地交付**：`terminatedBy=completed`，页面上没有任何红。
- **步数固定的短链**：拆成两步只为了「看起来像 agent」，不如一次调用加一次校验，调用次数更少、错误面更小。

## 两档失效各演示什么

本页 fixture 表里有两档 fail，演示的是同一个模式的两类真实故障，别混为一谈：

| 档 | fail_kind / 标签 | fixture 干的事 | 你会看到什么 |
|---|---|---|---|
| `fail` | `mechanism` / `no_schema_retry` | 扩写返回格式完全合法、但和要点无关的一段话，且没有 schema 校验与重试 | 章节不以自己的要点开头 → 校验点直接失败：`terminatedBy=error` + `guard.block{rule:'checkpoint-failed'}`，note 里是 `error: checkpoint-failed: 3/3 段跑偏` |
| `failSilent` | `silent` / `no_checkpoint_between_steps` | 扩写返回 `${要点}——同一段话反复出现，但格式完全正确。`：每段都以自己的要点开头，内容却是复读 | 结构契约全过 → `terminatedBy=completed`，全程唯一证据是 `guard.block{rule:'quality-gate:chapters-drift'}` |

两档的差别就是这页要教的东西：**`terminatedBy` 干净不等于做对了**。
`fail` 那档至少还会崩给你看；`failSilent` 那档崩都不崩，页面上只有一个质量门事件，
剩下的全靠你去读章节内容 —— 生产里最常见的就是后一种。

把 `scenario.ts:18` 那行质量门删掉，同一份 `failSilent` 就变成 `completed` 且**没有任何拦阻证据**
（`guard.block` 为空），门 6 会立刻红：它按映射表要 `guard.block{rule:'quality-gate:chapters-drift'}`，拿不到就开火。

## 成本口径

成本只能按「步进放大（字符比）」读：本页是 4 次调用（1 次大纲 + 3 次扩写），
`charRatio` 的分母钉死为第一次调用的 `promptChars + outputChars`，再和全过程字符总量相除。
ok 档 3.4、两档 fail 都是 5.9 —— 差异来自输出长度；
一次调用能写多长、链上有几步都由你给定，所以这个比值只能在本页内部读，跨页不可横向比较。
它量的是「步进放大的字符规模」，不是价格。