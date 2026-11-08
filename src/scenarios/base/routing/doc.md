---
title: 路由 routing
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [ambiguous_class_boundary] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: silent # 跑完了、但类分错，只有结果形状质量门看得见（catalog §9.1）
injected_globals: [] # 本页不用 Date / Math
cost:
  unit: char-ratio
  measured: false
  range: [2.0, 2.5] # mock 实测：ok 2.0 / failSilent 2.5（src/runtime/cost.ts 唯一实现），非 token 倍数
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["routing", "classifier"]
tools: []
---

## 这个模式解决什么

先把混合进来的请求**分一次类**，再交给专门处理这一类事情的处理器（各自的提示词、工具、校验）。
它的价值全押在「分类对不对」上：分类对，后面每一步都面对自己那套约束；分类错，后面每一步都在为错的类别服务，
而且**从头到尾不会有任何报错** —— 处理器尽职地办了一件你没让它办的事。

本页的最小形态：一次分类调用 + 两个处理器（账单 / 客服），分类结果直接决定走哪条分支。

## 其他可选做法

| 做法 | 优势 | 备注 |
|---|---|---|
| 手写分类（本页） | 分支全在代码里、每一步都能加校验，零依赖 | 类别越多，分支与处理器要一对一维护 |
| 规则匹配（关键词 / 正则 / 枚举字段） | 判定信号明确，同输入必同输出，可测可留痕 | 只在「请求里真有那个信号」时成立；口语化描述常常没有 |
| 由模型直答（不分类） | 少一次调用，不用维护类别表 | 每类专属的约束（如账单必须开工单）没有落点，答得对不对只能靠结果形状兜 |

## 何时不该用

**类别边界模糊、且没有可验证的判定信号时，不该用。**
这时分类器只能猜：它能给出一个很像样的标签，却没有任何东西能证明这个标签对，错了也不会响。

**错分的代价远高于多一次分类时，也不该用。**
退款、销账、医疗分诊这类一旦走错通道就要人工返工的场景，要么在分类后加一次人工确认，
要么让下游处理器自己校验「输入是否属于我这一类」。本页的 `failSilent` 档演示了不加这两样的下场。

## 失效演示

本页两档都真跑：

- **ok 档**：分类返回 `billing` → 走账单处理器 → 事件流里有 step `路由：billing`、note 含 `[marker:路由完成]`，
  `terminatedBy = completed`，**没有** `guard.block`。
- **silent 档 = `failSilent`**：分类返回 `support`，于是「重复扣款怎么退」被交给客服处理器，回一句常见问题答复（不含工单号）→
  `terminatedBy` 仍然是 `completed`，但事件流里恰有一条 `guard.block{rule:'quality-gate:misrouted'}`。
  交付物答非所问，流程却是绿的 —— 只看 `terminatedBy` 的学习者会把它当成成功。

质量门检查的是**结果形状**（账单类请求的答复必须带 `ticket=`），不是分类器自己说它几分。
所以它既能在分类器自信地判错时响，也不会因为分类器「措辞很像」就放行；
反过来，只要答复的形状对了（真带了工单号），门就不会仅凭「分类标签看着可疑」去拦 ——
这条门证明的是「结果对不对」，不是「分类过程可不可信」。

## 成本口径

步进放大（字符比）：本页每档 2 次模型调用（一次分类 + 一次处理器），`charRatio` 的分母钉死为第一次调用，
所以它只回答「这一档总共搬了多少字符」，不回答「比单次调用便宜还是贵」。
数字见 front-matter 的 `range`，来源是 mock fixture 实跑，不是真模型计费。