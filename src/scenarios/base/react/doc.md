---
title: ReAct（工具循环）
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [unverifiable_tool_result, no_termination_condition] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [model-flake, mechanism] # 模型这次选了个不可核验的工具（flake）／循环本身没有收敛判据（mechanism，catalog §9.1）
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [1, 19.9] # mock 实测（src/runtime/cost.ts 唯一实现）：ok 1.0 / fail 1.0 / failLoop 19.9（撞预算跑了 20 次调用），非 token 倍数
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["tool", "agent"]
tools: [] # 本页工具是 scenario 里声明的 lookup / calculator，不引第三方库
---

## 这个模式解决什么

一个问题交给模型一步步决定「调哪个工具、拿到结果后下一步做什么」，直到它能给出结论。
模型负责选路，代码负责执行工具，把「想」和「做」交替起来。

## 何时失效

**本页 fail 演示的是模型侧不确定性，不是输入坏了**（catalog §8 例外条款）：同一个问题、同一份代码，
模型这次选了 `calculator` —— 它返回的结果没有来源字段，无法核验，只能被校验点拦下；换一次选择
（`lookup`，结果带来源）就顺利收尾。这页的两档对照就是用来把「抖动」变成可看的东西：
两档差异只有 `terminatedBy`、`guard.block.rule`、`guard.block` 次数与输出字符数。

第二档讲的是**机制**失效（不是模型抽风）：ReAct 循环没有「工具名不认识就收敛」的判据，
模型一直给不出合法工具名时，循环只能撞运行时的步数上限（`steps-over-max:40`）。
被预算拦住时事件流里会先落一条 `guard.block{rule:'steps-over-max'}`，再收尾 —— 那条证据读作"被预算拦住"，
不是"代码抛异常"。
终止由预算拦住、不是业务判据 —— 这就是为什么这页同时登记 `no_termination_condition`。