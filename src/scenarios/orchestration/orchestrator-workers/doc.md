---
title: 编排-工作者 orchestrator-workers（框架栏）
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [unplannable_subtasks] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: mechanism # 机制失效：子任务之间的依赖在分派前拆不清，只能归并时返工（catalog §9）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [3.3, 3.4] # mock 实跑 ok / fail 都是 3.3；上界 3.4 只表示「未观测到放大」，不是另一档的实测值（src/runtime/cost.ts 唯一实现，4 次调用）
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["orchestrator-workers", "subtasks"]
tools:
  - name: "@langchain/langgraph"
    license: MIT
    license_source: package.json
---

## 这个模式解决什么

周会上要交一份「会员复购率为什么从 45% 掉到 42%」的复盘。标准做法是三段：现象、原因、行动。
运营总监的助理不会自己写完，而是先把这三段拆出来，再分给三个人并行写，最后合并成一页纪要 ——
这就是编排-工作者：**主 agent 决定拆成哪几块**，worker 各写一块，归并节点收口。

它和并行化的区别在职责：并行化里「哪几个分支」是写代码的人定死的；这里「拆成哪几块」是主 agent 定的，
所以拆解质量直接决定下游能不能做对。本页的拆解输入是周报摘要（字段：指标 / 本周 / 上周）：
复购率 42%（上周 45%）、平均交付时长 6.2 天（上周 4.8 天）、客诉率 1.1%（上周 0.9%）。

**前提是子任务边界在分派前就能确定。** 这条前提在代码里同样不留痕迹：
`addEdge('orchestrator', 'worker-action')` 对「行动段不依赖原因段」和「行动段依赖原因段」写出来一模一样。
差别只在跑起来之后 —— 依赖被并行打断时，worker 不会报错，它只是安静地写了一段**没有上游输入**的内容，
问题要到归并点才暴露。

## 框架栏与本页的约定

- 扇出用图的拓扑表达：`orchestrator` 一次连出三条边，三个 worker 落在同一个 superstep，状态用 reducer 归并
- 每个 worker 进入时发 `handoff{from:'orchestrator', to:<worker>}`，做完再发 `handoff{from:<worker>, to:'merger'}`
  —— **from/to 都是真实节点名**。扇出的 `from` 必须显式写：适配层的 `node()` 只跟踪单链，
  遇到扇出会把三个 worker 串成一条假链，事件流就会变成一句假话（catalog §6 硬约束 1）
- 模型调用走 `ctx.llm`（mock provider，无重试、无网络），延迟由 fixture 注入，所以事件流可复现

## 其他可选做法

| 做法 | 优势 | 备注 |
|---|---|---|
| 框架图扇出（本页） | 并发、归并、谁下一个都交给运行时 | 拓扑要先定好；动态子任务数要另配 map-reduce |
| 手写 `Promise.all` + 归并校验 | 零依赖，分派与归并全在眼前 | 子任务数固定时够用；归并与失败传播要自己写 |
| 单个 worker 串行做完 | 依赖天然满足，不需要证明子任务独立 | 墙钟是各步之和；没有并行收益 |

## 何时不该用

- **子任务之间的依赖要跑了才知道。** 典型是「行动」必须建立在「原因」的结论上：分派时这条依赖还没被发现，
  worker 拿不到上游输出，只能各写各的（行动段于是写成「加强沟通」），归并时返工。
  返工的成本不是一次调用，是**已经付过的所有并行调用**。
- **子任务数与边界由数据决定。** 拓扑需要预先写死节点时，动态拆解只能在节点内部再实现一遍调度，
  框架层反而成了适配负担。
- **子任务之间有严格顺序或共享中间状态。** 这类活该用提示链，不是编排。

## 失效演示

本页 `ok` 与 `fail` 拿到的是**同一份任务**（复购率下滑的三段式复盘）、同一份拆解结果（现象 / 原因 / 行动），
输入完全合法（catalog §8）。差别只在「行动」段的输出：

- `ok`：行动段写「针对交付慢 提速」，用上了原因段的结论 → 归并契约通过 → `completed`；
- `fail`：行动段写「加强沟通」——格式合法、内容也像样，但它与原因段脱节。归并校验要求
  「行动段必须包含原因段的结论」，于是事件流里依次出现：

1. `note{text:'marker:返工 1 个子任务…'}`——返工发生在归并，不在分派；
2. `guard.block{rule:'unplannable-subtasks'}`——类型化证据；
3. `terminatedBy = error`（`run.end` 精确值）。

这正是编排最难自查的地方：**worker 各自都做对了自己的那一段，坏掉的是子任务之间的关系**，
而关系只有归并点看得见。想让它不坏，要么在分派前把依赖拆出来（行动段必须等原因段），
要么就别用这个模式。

## 成本口径

口径是**步进放大（字符比）**：Σ(promptChars + outputChars) ÷ 分母，分母钉死为本页**第一次调用**
（orchestrator 的拆解）的 `promptChars + outputChars`，实现只有 `src/runtime/cost.ts` 一处。
本页 4 次调用（1 次拆解 + 3 个 worker），mock 实跑 ok 与 fail 都是 **3.3**，区间写 [3.3, 3.4]：
两档的拆解结果与调用次数都相同，差别只在「行动」段那句话的长短，观测不到放大，
所以上界只比 mock 实跑值高 0.1，表示「没有更大的值出现过」。

catalog §1 行 4 给的是未实测量级 **≈5–15×**（`catalog-v1`）；本页这两个数来自 mock fixture 的
**实跑**，因此 `measured: false`，只报区间、不报单值，也不是 token 倍数。
跨页的字符比不能横向比较：分母（第一次调用）各页不同。子任务越多、每个子任务越长，这个比值越大 ——
它量的是「并行放大的字符规模」，不是价格。