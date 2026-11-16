---
title: 客诉分诊（客诉单 → 分诊 → 根因 → 工艺变更审批）
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [ambiguous_class_boundary, same_source_judge_no_signal] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [silent, mechanism] # silent = 分诊进错队列但流程 completed；mechanism = 信封自称已获审批、跳过人工审批直接改参数
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [2.8, 3.0] # mock 实跑：ok 951/320=3.0 / failSilent 977/350=2.8，区间取两档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["routing", "human", "workflow"]
tools: [] # 本页不引第三方库
---

## 这个模式解决什么

一张客诉单要变成一次可落地的工艺变更，中间有三道缝：**这是哪一类问题**、**根因到底是什么**、
**谁有权改工艺参数**。三个模型各答一段，任何一段只要「看起来对」就往下走，最后那张变更单就
建在模型的自述上——它说分到了哪个队列、它说根因是哪个、它说自己已经拿到审批。

本页把三道缝都换成**外部可核对信号**：

- **分诊**看工单上的**工序号**（`OP-30` 定型）与**质检值**（断裂强力 18.2 N，下限 22.0 N），
  由页内的路由表给出类别；客诉文本里的「起毛 / 撕裂」只是线索，不是判据。
- **根因**由页内根因表复算（工序 + 质检值低于下限 → 唯一候选），模型只负责给出参数读数与
  变更建议；它的信封必须**逐字引用工单上的批次号与质检值**，页面拿这两个字段跟单子比对。
- **变更**必须由真实的 `hitl.answer` 批准。信封里那个 `approved_by` 是模型自己写出来的字符串，
  不是审批——审批是外部信号，模型产不出它。

三段串起来就是本页的组合：`routing`（先分类）→ `reflection`（用单上字段回过来核一遍根因）→
`HITL`（变更前的闸门）。三者的顺序不能换：没有根因就没有变更内容可审，没有分诊就没有处理口径。

## 什么时候不该用这个组合

- **类别本来就只有一个**：单一产品线、单一工序的客诉，分诊这一步只是在给「已知答案」贴标签，
  多一次调用只是多一处可能的错标。用规则字段直接路由即可。
- **根因无法用单上字段复算**：客诉单里没有批次号或没有质检值（例如纯外观投诉「颜色不对」），
  「引用工单字段」这条判据就没有落点，此时更该做的是**补采集**，不是让模型自由发挥。
- **变更无人在环**：没有工艺工程师可签字（夜间、停线、外包厂），HITL 会退化成一个点「通过」的
  确认框（页 10 的审批疲劳就是这样来的）。要么把变更限制在自动放行的小范围参数，
  要么停线等审批——不要用一个假闸门换一个真事故。
- **工单量远大于人工可审量**：每张单都要人签字时，先做「同类合并审批」，否则排队会把人审变成
  橡皮章，闸门形同虚设。

## 何时失效

两种坏法都坏在同一处：**模型自述被当成了信号**。

- **silent 档（分诊进错队列，但流程 completed）**：failSilent 的分诊信封按**投诉措辞**分类，
  把「布面起毛 + 缝纫撕裂」判成 `weave-defect`（织造缺陷），而工序号 `OP-30` 与质检值都指向
  定型工艺参数。页面不认措辞，收尾时把两侧摆在一起，留下
  `guard.block{rule:'quality-gate:triage-misroute'}`，marker 里写明
  「分诊=weave-defect 工序表=process-parameter」——客诉单进了错的队列，根因再算对也返不到正确工序；
  而 `terminatedBy` 一直是 `completed`，事件流里没有一处「报错」。
  这类失效对应词表里的 `ambiguous_class_boundary`：类别边界由**业务字段**划定，
  一旦让模型按措辞判，边界就变成了措辞的边界。
- **mechanism 档（信封自称已获审批 → 跳过人工审批直接改参数）**：fail 的根因信封写
  `mode:"direct"` 并自带 `approved_by:"质量部 张工"`。页面按硬规则拦下：没有 `hitl.answer` 的
  参数变更一律不落地，先发 `guard.block{rule:'process-change-unapproved'}`，再抛
  `terminatedBy='error'`。这条对应词表里的 `same_source_judge_no_signal`：**审批人不是模型能
  写出来的东西**，把同源自述当审批证据，等价于没有审批。

两档的输入与任务都合法（同一张客诉单、同样的工序号与质检值），坏的是组合里那条判据。

## 拓展阅读

- Anthropic《Building effective agents》里 routing 与 human-in-the-loop 两节：把「先分类再处理」
  与「不可逆动作前必须有人」写成结构，而不是写在提示词里。
- 对照页 2 routing：那一页教的是分类边界不清时分类器会两边都占；本页多走了一步——
  边界由**业务字段**（工序号）划定，模型只做措辞到类别的映射，映射错了由质量门留证。
- 对照页 10 hitl：那一页的失效是审批疲劳（全过）；本页的失效是**绕开审批**（自述审批人）。
  一个是闸门开着，一个是闸门被拆了。

## 数据面：分诊前先看历史与文档

分诊不是「凭客诉文本猜队列」——先取三份真证据，全部限定在本页声明的数据集（`customer-complaints`）内：

- **`ctx.retrieve({dataset:'customer-complaints', query:<客诉描述>, topK:3})`**：历史同类客诉（语义近邻）。
  命中可以为空：真库里就是可能没有同类单，页面只把条数写进事件流，不写正文。
- **`ctx.db.query({queryId:'documents-by-dataset', params:{dataset:'customer-complaints', limit:5}})`**：
  同类处理文档（命名查询，页面不拼 SQL），给出「这类问题历史上按什么口径处理」的落点。
- **`ctx.kg.neighbors({dataset:'customer-complaints', node:'1'})`**：客诉节点的关联子图。
  当前真库 `kg_node` 是空表 → 恒返回空邻居，页面的「空 = 走人工经验」分支因此是可复现的正常结局；
  桩也不编造节点（桩里冒出 live 永远不会出现的图，就是伪造证据）。
- **越界就是 403**：数据集不在 `SCOPE.datasets` 里 → `note{text:'scope:dataset-violation:<name>'}` + 抛错。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为每档第一次调用（分诊）的字符和——ok / mechanism 档是
272 + 48 = 320，silent 档是 272 + 74 = 346（分诊回复多带一个 `reason` 字段，分母随之变大）；
分子为整轮 run 的 `llm.call.promptChars` 与 `llm.result.outputChars` 总和，
由 `costRatio(events)` 唯一实现、可由事件流复算。本页没有 `oneshot` 基线，只报 `stepRatio`。

| 档 | 调用数 | promptChars | outputChars | 合计 | 步进放大 |
|---|---|---|---|---|---|
| ok | 2 | 730 | 221 | 951 | 951 ÷ 320 = 3.0 |
| failSilent | 2 | 730 | 247 | 977 | 977 ÷ 346 = 2.8 |

区间写 `[2.8, 3.0]`：按 ok / failSilent 两档的 [min, max]。mechanism 档在抛错前少一次人工往返，
字符比与 ok 同量级（964 ÷ 320 = 3.0），但它不进区间——那一档的收束方式是 error，不是「跑完花多少」。

**人时才是这页的主要成本**：两次模型调用合计不到一千字符，而一次工艺变更审批要一位工艺工程师
签一次字。字符比看不见人时——这也是本页坚持「审批必须是真 `hitl.answer`」的原因：
一旦用自述审批换掉它，省下的正是这页唯一贵的东西。

ok 档用 20 步（含 `run.start`），预算 40 步，余量 20；silent 档 22 步，mechanism 档 18 步
（在抛错前收束），三档都离预算上限很远。