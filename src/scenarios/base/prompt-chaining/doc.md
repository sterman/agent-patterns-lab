---
title: 提示链 prompt chaining
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_checkpoint_between_steps, no_schema_retry] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [mechanism, silent] # fail 档验机制失效（校验点直接失败），failSilent 档验安静失效（跑通了但内容是错的）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [2.4, 2.6] # mock 实跑：ok 2.6 / fail 与 failSilent 都是 2.4（src/runtime/cost.ts 唯一实现），非 token 倍数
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

采购部审一版供应商框架合同（CT-2026-118）：这一步要的是「哪几条该送法务」，下一步要的是
「每条怎么改」，最后每条意见还要按条号回填进合同批注系统。三件事对输出形状的要求不一样，
一次问完只会得到一段既没有条号、也没有条目边界、回填不进去的散文。

提示链把它拆成有序的两次调用：第一条 prompt 只做条款盘点，输出 3 行「条款名｜条号」；
第二条 prompt 逐条写审阅意见，必须以自己的条款名开头、带「——要点说明：」、合计不超过 80 字。
上一步的输出就是下一步的输入，每一步都小到能被单独检查 —— 才轮得到在步间插校验点。

代价是**误差会沿链传导**：盘点少了一条，后面就少一条意见；审阅跑偏了，回填进系统的就是错意见。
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
  盘点那一步少写一个条号，审阅那一步就没法把意见挂回条款，而链上没有地方能重来 ——
  只能带着破格式一路跑到底，最后一步才失败，那时每一步的钱都已经付了。
- **只做格式校验、不校验内容的链**：格式门能告诉你「三条意见都写了」，不能告诉你「三条写的是同一条款」。
  内容漂移在只有格式校验时会**安静地交付**：`terminatedBy=completed`，页面上没有任何红。
- **步数固定的短链**：合同里只有一条要送法务，拆成两次调用只为了「看起来像 agent」，
  不如一次调用加一次校验，调用次数更少、错误面更小。

## 两档失效各演示什么

本页 fixture 表里有两档 fail，演示的是同一个模式的两类真实故障，别混为一谈：

| 档 | fail_kind / 标签 | fixture 干的事 | 你会看到什么 |
|---|---|---|---|
| `fail` | `mechanism` / `no_schema_retry` | 审阅那一步返回格式完全合法、但没挂到条款名上的一段话（「这份合同整体风险可控…」），且没有 schema 校验与重试 | 意见不以自己的条款名开头 → 校验点直接失败：`terminatedBy=error` + `guard.block{rule:'checkpoint-failed'}`，note 里是 `error: checkpoint-failed: 3/3 段跑偏` |
| `failSilent` | `silent` / `no_checkpoint_between_steps` | 审阅那一步返回 `<条款名>——同一段话反复出现，但格式完全正确。`：每条都以条款名开头，内容却是复读 | 结构契约全过 → `terminatedBy=completed`，全程唯一证据是 `guard.block{rule:'quality-gate:chapters-drift'}` |

两档的差别就是这页要教的东西：**`terminatedBy` 干净不等于做对了**。
`fail` 那档至少还会崩给你看；`failSilent` 那档崩都不崩，页面上只有一个质量门事件，
剩下的全靠你去读那三条意见 —— 生产里最常见的正是后一种：批注都回填成功，内容彼此雷同。

把 `scenario.ts:18` 那行质量门删掉，同一份 `failSilent` 就变成 `completed` 且**没有任何拦阻证据**
（`guard.block` 为空），门 6 会立刻红：它按映射表要 `guard.block{rule:'quality-gate:chapters-drift'}`，拿不到就开火。

## 成本口径

成本只能按「步进放大（字符比）」读：本页是 4 次调用（1 次条款盘点 + 3 次条款审阅），
`charRatio` 的分母钉死为第一次调用的 `promptChars + outputChars`，再和全过程字符总量相除。
ok 档 2.6、两档 fail 都是 2.4 —— 差异来自审阅意见的长短（ok 那条写了具体改法，更长）；
一次审阅能写多长、链上有几条条款都由你给定，所以这个比值只能在本页内部读，跨页不可横向比较。
它量的是「步进放大的字符规模」，不是价格。