---
title: 结构化输出
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [no_schema_retry] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: model-flake # 格式漂移来自模型侧；本页的失效是「没有校验/重试」，catalog §9.1
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [1, 1.1] # mock 实测：ok / fail / failDrift 都是 1.0（单次调用，分母即本次调用，不存在步进放大）；§6.1 禁 measured:false 写单值，故给区间，上界只表示「未观测到放大」
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["structured output", "format"]
tools: [] # 只用 JSON.parse，不引 schema 校验库
---

## 这个模式解决什么

招聘系统要往 ATS 的候选人表里落一行记录：姓名、工作年限、技能标签。简历是一段自由格式的文字
（一行一段经历、末尾一行「技能：…」），而候选人表要的是三个固定字段 —— 中间这一步就是结构化输出：
调一次模型 → `JSON.parse` → 字段校验 → 写库。

本页的 schema 写死在 prompt 里：`{"name": string, "years": number, "skills": string[]}`，
键名全小写、不许增删。形状就是契约的一部分：下游拿到的是能直接插表的三列，不是一段「候选人看起来不错」的散文。

## 何时失效

**本页 fail 演示的是模型侧不确定性，不是输入坏了**（catalog §8 例外条款）：同一份 prompt，
模型这次先客套一句「好的，候选人档案如下：」，再套一层 ` ```json ` 围栏 ——
`JSON.parse` 当场抛错，页面没有任何东西接住它。
这页故意**不做**校验/重试，所以两种漂法各落一层：

- 语法层（主档）：围栏与客套话让 `JSON.parse` 抛错，直接崩，连 `guard.block` 都没有；
  事件流里只剩 runtime 收尾写的那条 `error: json-parse-failed: …`；
- 语义层（对照档）：能 parse，但键名首字母大写（`Name` / `Skills`），被字段校验拦下，
  证据是 `guard.block{rule:'schema-mismatch'}`。

两档的 `terminatedBy` **相同**（都是 `error`），差异只在「坏在哪一层」。
所以这页也是 A13 存在的理由之一：只看 `terminatedBy` 的判据会把这对合法对照误判成「没有差异」——
一个死在解析、一个死在字段名，修法是两件事（一个要喂干净的 JSON，一个要钉死键名或加一层映射）。
「只做 `JSON.parse` 不算校验，盲目重试只会换一种漂法」—— 这是本页要教的那条线。