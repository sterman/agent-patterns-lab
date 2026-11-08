---
title: 监督者 supervisor（框架栏）
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_termination_condition] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: mechanism # 机制失效：终止条件依赖模型输出 → 永不终止（catalog §9）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [1, 2.2] # mock 实测：ok 2.2 / fail 1.0（fail 态 18 次分派只花 1 次模型调用，见 §9.2 spinRatio）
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

多个专职节点由状态机决定「谁下一个」，而不是在主函数里手写分支。
框架真正省下样板的地方是**有状态与可恢复**：条件边、状态归并、中断/恢复都由运行时提供。

## 框架栏与本页的约定

- 节点用 `ctx.node(name, fn)` 包装：进入时发 `step`，有上一节点时发 `handoff{from,to}`——**from/to 是真实节点名，不做静默降级**
- 模型调用仍走 `ctx.llm`（mock provider，无重试、无网络），所以事件流可复现

## 何时失效

supervisor 的失效不在模型，在**终止条件**：条件边的判定若依赖模型输出（"够了就去写"），模型永远不说够了，就会无限分派。
本页 fail 态演示这一条：同一份代码、合法输入，只把模型换成"从不说够了"，运行就被**步数预算拦住**（`steps-over-max:40`，19 次 handoff 后终止）。
事件流里这件事是有类型的：收尾前 runtime 先落一条 `guard.block{rule:'steps-over-max'}`，紧跟其后才是 `note{text:'error: steps-over-max:40'}` 与 `run.end`。
看到那条 `guard.block` 就该读出"被预算拦住"，而不是"这个模式自己失败了"。`terminatedBy` 仍是 `error`（枚举没为预算单开一档），
把"预算耗尽"和"用户代码真的失败"分开的是那条类型化证据，不是 `error` 这个词。
