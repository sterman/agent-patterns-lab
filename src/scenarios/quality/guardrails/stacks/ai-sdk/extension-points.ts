// 扩展点预留（只声明、不实现）— quality/guardrails × ai-sdk
//
// 本文件是**注释 + 类型声明**，没有任何实现逻辑，也**不被任何模块 import**：
//   · 零 `import`（一个都不许有）；接口只用 TS 原生类型，不引用本仓任何模块；
//   · 守卫：`tests/extension-points.test.ts` 逐条核对 id、接口名、零 import、零引用。
// 矩阵与落地口径：`docs/extension-points.md`。
//
// 本页三个块**同属「③ 安全守卫」**，但本栈的锚点和 langgraph 栈不一样：本栈不持有图、不持有 state，
// 业务编排在页面根 `src/scenarios/quality/guardrails/scenario.ts`（`run` 在 `:17`，规则闸门在 `:25`
// 的 `ORDER_ID_RULE.test(id)`）。所以这里三块讲的都是**适配层出入口与页面根闸门之间的缝**：
//   · 1 = 输入侧（模型进）   · 2 = 输出侧（模型出）   · 3 = 动作授权（页面根闸门之外的那半）

// @extension-point EP-guardrails-ai-sdk-1 | 主题：③安全守卫（输入侧 / preModel）
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `stacks/ai-sdk/scenario.ts:40` 的 `const text = await ctx.llm(prompt)` —— 适配层把模型输入交给
// 注入通道的唯一一行。`prompt` 是 `:37`–`:39` 把 `PromptMessage[]` 拍平后的整段文本（工单正文就在里面）。
// 输入侧守卫只能插在这两行之间：拍平之后再判，判的是模型真正看到的那个字符串。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 拍平后的 prompt 原样交给 `ctx.llm`：没有注入检测、没有长度/字符集约束、没有敏感词表。
// 本栈也**不复制**页面根那道规则闸门 —— 它只把 `ctx.llm` 换成 AI SDK 的 `generateText`（`:56`），
// 闸门仍在页面根 `scenario.ts:25`。所以「本栈安全了吗」这个问题的答案是：和页面根一样，只有订单号格式一条。
// ── 为什么现在不做 ──────────────────────────────────────────
// 同页 langgraph 栈的理由：本页教学点是「规则过期 → 误杀」，接分类器/词表要新增 rule 命名空间，
// 撞上门 6 冻结的词表口径；两栈各实现一遍等于同一个机制两个真源。
// ── 接口定义（只声明，不实现）──────────────────────────────
export type GuardVerdict = { allow: true } | { allow: false; rule: string; detail?: string }

export interface InputGuard {
  check(input: { text: string; source: 'user' | 'tool' }): GuardVerdict
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// // doGenerate 内，:40 之前：
// const v = inputGuard.check({ text: prompt, source: 'user' })
// if (!v.allow) {
//   ctx.emit({ type: 'guard.block', rule: v.rule })     // 复用现有事件类型，不新增
//   throw new Error(v.rule)                              // 让本次 doGenerate 明确失败，不静默降级
// }
// const text = await ctx.llm(prompt)
// ```

// @extension-point EP-guardrails-ai-sdk-2 | 主题：③安全守卫（输出侧 / postModel）
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `stacks/ai-sdk/scenario.ts:42` 的 `content: [{ type: 'text' as const, text }]` —— 模型输出被包回
// AI SDK 响应形状的那一行；对页面来说，这个 `text` 就是 `run()`（`:56`）里 `generateText(...).text`
// 的全部来源，也就是后续回执正文的来源。输出过滤/PII 脱敏只能挂在这里。
// ── 本仓当前行为（照实写）───────────────────────────────────
// `text` 原样进 content、原样返回，没有任何输出过滤：没有 PII 识别、没有「回执不得承诺到账时间」
// 的可编程校验（那句约束只在页面根 `receiptPrompt` 的禁止项里，模型不遵守时无人兜住）。
// usage 用 `prompt.length` / `text.length` 充数（`:45`–`:47`），除此之外没有任何对输出的加工。
// ── 为什么现在不做 ──────────────────────────────────────────
// 输出策略要接脱敏器与业务断言，且「回执不得承诺时效」这类规则属于业务口径，不属于教学页演示的
// 「规则过期」这一个失败面；两栈共用页面根编排，输出守卫落一边会造成两栈行为分叉（门 2 双栈骨架
// 一致性会红）。
// ── 接口定义（只声明，不实现）──────────────────────────────
export interface OutputGuard {
  check(output: { text: string; audience: 'user' | 'internal' }): GuardVerdict & { redacted?: string | null }
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// // doGenerate 内，构造返回值之前：
// const v = outputGuard.check({ text, audience: 'user' })
// if (!v.allow) { ctx.emit({ type: 'guard.block', rule: v.rule }); throw new Error(v.rule) }
// const safe = v.redacted ?? text
// return { content: [{ type: 'text' as const, text: safe }], /* ...usage 等保持不变... */ }
// ```

// @extension-point EP-guardrails-ai-sdk-3 | 主题：③安全守卫（动作授权 / authorizeTool）
// ── 插入点（真实位置，不是想象）──────────────────────────────
// 缝的位置是 `stacks/ai-sdk/scenario.ts:57` 的 `return (runCore as unknown as ...)({ ...ctx, llm })`：
// 适配层在这里把控制权交回页面根，而页面根的闸门（`src/scenarios/quality/guardrails/scenario.ts:25`
// 的 `ORDER_ID_RULE.test(id)`，放行后才在 `:32` 调 `ctx.llm(receiptPrompt(id))` 执行「受理」）在适配层
// **之外**。所以动作授权要么挂在页面根闸门那一行旁边，要么由适配层在 `:57` 之前注入一个带授权面的 ctx
// —— 二者只能选一处，否则同一个动作会被判两次、判据还会漂。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 闸门只覆盖订单号格式这一条规则，且它判的是「单号看起来对不对」，不是「这次受理是否被授权」。
// 四类守卫面在本栈全都没有：输入过滤（-1）、输出过滤（-2）、PII / 敏感数据、工具调用/动作授权（本块）。
// 本栈也不发任何安全事件：`guard.block` 由页面根在 `:28` 发，rule 固定为 `stale-rule:order-id-format`。
// ── 为什么现在不做 ──────────────────────────────────────────
// 动作授权需要身份/额度/幂等这类业务上下文，本仓运行时只注入 `emit` / `llm` / `expect`，没有主体身份；
// 硬造会变成假证据（门 2b 要求每种结局都能红）。
// ── 接口定义（只声明，不实现）──────────────────────────────
export interface ToolAuthorizer {
  authorize(name: string, args: unknown): GuardVerdict
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// // 落点在页面根（不在本文件）：:25 的规则闸门旁边再加一道授权闸门，
// // 适配层只负责把 authorizer 透过 ctx 注入进去（:57 之前）。
// const auth = authorizer.authorize('refund.accept', { orderId: id })
// if (!auth.allow) ctx.emit({ type: 'guard.block', rule: auth.rule })
// // 注意：规则闸门与授权闸门是两道独立判定，禁止合并成一个 test()（否则「格式错」和「无权受理」不可区分）
// ```