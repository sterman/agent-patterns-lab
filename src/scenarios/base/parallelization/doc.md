---
title: 并行化 parallelization
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [hidden_branch_dependency]
fail_kind: mechanism # 机制失效：分支之间有隐藏依赖，并行把它打断（catalog §9）
injected_globals: [] # 本页不用 Date / Math
cost:
  unit: char-ratio
  measured: false
  range: [3.1, 3.8] # mock 实测：fail 3.1 / ok 3.8（src/runtime/cost.ts 唯一实现，数值升序），非 token 比
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["parallelization", "sectioning"]
tools: []
---

## 这个模式解决什么

把一件任务切成**若干互不依赖**的分支，同时跑，最后归并成一份结果：墙钟从「分支耗时之和」变成「最慢那一支」，
归并点则成了唯一需要检查一致性的地方。本页三个分支是：收集事实、写导语、写配图说明。

**分支独立性是前提，不是实现细节。** 三个分支之所以能同时起跑，是因为谁都不用读谁的输出。
这条前提在代码里不会留下痕迹——`Promise.all([a(), b(), c()])` 对「a 与 b 有依赖」和「a 与 b 独立」写出来一模一样，
差别只在于跑起来之后，有依赖的那一支会不会少了自己要的输入。

## 其他可选做法

| 做法 | 优势 | 备注 |
|---|---|---|
| 手写 `Promise.all`（本页） | 零依赖，并发与归并全在眼前 | 教学首选；分支数固定时够用 |
| 串行链 | 分支间的依赖天然满足，不需要证明独立性 | 墙钟是各步之和；需要并发时改造成本高 |
| 任务队列（worker pool） | 有界并发、失败重试、背压 | 要引入队列基建；把注意力从「依赖」挪到「调度」 |

## 何时不该用

明确地说，下面两种情形不该并行：

- **分支之间存在数据依赖。** 比如「写导语」需要「收集事实」的输出。并行时那一支拿不到上游输入，
  但不会报错——它只是安静地用自己那份不完整的上下文把活干完。
- **归并顺序有语义要求。** 章节、步骤、因果链这类结果对顺序敏感；并发返回的顺序不由你决定，
  强行并行会把「顺序」这件事外包给调度器。

## 失效演示

本页 `fail` 档与 `ok` 档拿到的是**同一份任务**、同样三个分支，输入完全合法：

- 事实分支返回 `fact:复购率 42%`；
- 导语分支返回 `导语：本期表现不错` —— 一句格式合法、但**不含事实串**的导语（它没拿到上游事实）。

归并校验要求「导语必须建立在事实上」（`lead.includes(fact)`），于是：

1. `guard.block{rule:'hidden-branch-dependency'}` 进入事件流；
2. 抛错，整条流水线以 `terminatedBy = error` 收场，错误 note 里带着同一个规则名。

这正是并行化最难自查的地方：**并行不会报依赖错，它只是安静地少了一份输入，错误在归并处才出现。**
三个分支各自的输出单看都合法，坏掉的是它们之间的关系——而关系只有归并点看得见。

`ok` 档的差别只有一处：那一档的导语里自带事实串，归并校验通过，事件流里没有任何 `guard.block`。
两档共用同一段页面代码，所以「过 / 不过」的差别来自分支内容，不来自页面逻辑。

## 成本

口径是**步进放大（字符比）**：Σ(promptChars + outputChars) ÷ 分母，分母钉死为本页第一次调用的
`promptChars + outputChars`（`src/runtime/cost.ts` 的唯一实现）。本页 3 个分支 = 3 次调用，
mock 实测 ok 3.8、fail 3.1，区间 [3.1, 3.8]。两档的调用次数与分母都相同（第一次调用都是「收集事实」），
所以这两个数可以并列看；差别只来自导语分支的输出长短。跨页的字符比不能横向比较。
