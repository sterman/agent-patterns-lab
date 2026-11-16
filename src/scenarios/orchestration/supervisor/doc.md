---
title: 监督者 supervisor（框架栏）
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_termination_condition] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: mechanism # 机制失效：终止条件依赖模型输出 → 永不终止（catalog §9）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [1, 1.6] # mock 实跑：ok 398/247=1.6 / fail 242/242=1.0（fail 态 19 次分派只花 1 次模型调用，见 §9.2 spinRatio）
  source: mock-fixtures
sources:
  - url: https://langchain-ai.github.io/langgraph/
    kind: official
    assert: ["StateGraph", "conditional"]
tools:
  - name: "@langchain/langgraph"
    license: MIT
    license_source: package.json
---

## 这个模式解决什么

渠道运营部投一个城商行的标：`planner` 按需求文档 RFP-2026-0912 列章节要点、`researcher` 补内部资料、
`writer` 成稿。三个角色固定，但**什么时候从「补资料」转到「成稿」不能写死** —— 资料够了就该交棒。
supervisor 把这件事交给状态机的条件边：谁下一个由运行时按状态判定，而不是在主函数里手写一串 if。

不这么做会怎样：条件边写成「要点里出现「· 足够」就去写」，而模型从来不肯说够了 ——
researcher 与条件边来回空转，一直转到运行时的步数预算把它掐停。没有人收到报错，
看到的是「这个任务跑得很久」，实际上它一个字的正文都没写。

## 什么时候会失败

supervisor 的失效不在模型聪明不聪明，在**终止条件挂在谁的输出上**：条件边读的是模型产出（`足够`），
模型不吐这两个字，分派就永不结束。两档的代码、输入、图结构完全一样，只换模型的回答：

| 档 | planner 的要点末尾 | 事件流里看得到什么 | 业务上读作 |
|---|---|---|---|
| `ok` | 带「· 足够」 | `marker:终稿 turns=2` → `completed`（planner → researcher → writer） | 资料够了，正常交棒成稿 |
| `fail` | 没有「足够」 | 19 次 handoff / 45 条事件、只花了 1 次模型调用（`planner`）就被拦：`guard.block{rule:'steps-over-max'}` + `note{text:'error: steps-over-max:40'}`，`terminatedBy='error'` | 无限分派：评审材料永远出不来，钱花在空转上 |

看到那条 `guard.block` 就该读出「被预算拦住」，而不是「这个模式自己失败了」。
`terminatedBy` 仍是 `error`（枚举没为预算单开一档），把「预算耗尽」和「用户代码真的失败」分开的
是那条类型化证据，不是 `error` 这个词。

## 怎么扩展

- **把终止条件从模型话术挪到状态字段**：让 planner 输出结构化字段（`{"chapters":[...],"enough":true}`），
  条件边读布尔字段而不是在文本里找「足够」——模型换个措辞不至于让流程永远不结束。
- **给分派加业务上限**：同一章节补资料最多 2 轮，超了就带当前资料交人（`escalate` 节点），
  预算只是兜底，业务上限才是设计的一部分。
- **节点间加校验点**：researcher 交棒前校验「资料条数 ≥ 评分项数」，不满足就不许进 writer ——
  把「够不够」变成一个可数的判据，而不是模型的一句评价。

## 框架栏与本页的约定

- 节点用 `ctx.node(name, fn)` 包装：进入时发 `step`，有上一节点时发 `handoff{from,to}`——**from/to 是真实节点名，不做静默降级**
- 模型调用仍走 `ctx.llm`（mock provider，无重试、无网络），所以事件流可复现

## 成本口径

口径是**步进放大（字符比）**：分母钉死为第一次调用（`列出要点`）的字符和，分子是整轮 run 的字符和总和，
由 `costRatio(events)` 唯一实现、可由事件流复算。

| 档 | 调用数 | promptChars | outputChars | 合计 | 字符比 = 合计 ÷ 首次调用的字符和 |
|---|---|---|---|---|---|
| ok | 2 | 383 | 15 | 398 | 398 ÷ 247 = 1.6 |
| fail | 1 | 234 | 8 | 242 | 242 ÷ 242 = 1.0 |

`fail` 的字符比是 **1.0**，看起来最便宜 —— 因为它的十九次分派一次模型都没调（researcher 只是往状态里拼字符串）。
这正是 catalog §9.2 `spinRatio` 要单列的原因：**字符比量不出空转**，流程烧的是步数与时间，不是 token。
本页没有 `oneshot` 基线，所以不报「比单次直调贵几倍」；跨页的字符比也不许横向比较（catalog §7.1）。