// 扩展点预留（只声明、不实现）— quality/guardrails × langgraph
//
// 本文件是**注释 + 类型声明**，没有任何实现逻辑，也**不被任何模块 import**：
//   · 零 `import`（一个都不许有）；接口只用 TS 原生类型，不引用本仓任何模块；
//   · 守卫：`tests/extension-points.test.ts` 逐条核对 id、接口名、零 import、零引用。
// 矩阵与落地口径：`docs/extension-points.md`。
//
// 本页三个块**同属「③ 安全守卫」**，按模型/动作的三个面切开（合起来 = 卡片建议的 `SecurityGuard`
// 三段式 preModel / postModel / authorizeTool，落实现时一个类实现三个接口即可）：
//   · 1 = 输入侧（进模型之前）   · 2 = 输出侧（出模型之后）   · 3 = 动作授权（放行/拦截执行）
// 锚点全部来自 `src/scenarios/quality/guardrails/stacks/langgraph/scenario.ts`（行号为交付时的真实行号）。

// @extension-point EP-guardrails-langgraph-1 | 主题：③安全守卫（输入侧 / preModel）
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `stacks/langgraph/scenario.ts:34` 的 `const field = await ctx.llm(extractPrompt())` —— `抽取` 节点
// 把**工单正文**（页面根 `extractPrompt()` 里那段 `{ticket_id=..., body=...}`）交给模型的唯一一点。
// 输入过滤只能插在它前一行：模型一旦看到注入指令，后面的闸门只是规则比对，救不回来。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 工单正文原样进 prompt，**没有任何输入过滤**：没有注入检测、没有长度/字符集约束、没有敏感词表。
// `闸门` 节点（`:44`）判的是模型**输出**里的订单号格式，不是输入是否可信 —— 把「本页有闸门」读成
// 「入口已受控」是错的。
// ── 为什么现在不做 ──────────────────────────────────────────
// 本页的教学点是「规则过期 → 误杀」（旧格式 `ORD-<数字>` 判现行 `A-<年份>` 为非法），不是输入安全；
// 接分类器/词表要引入新的 rule 命名空间，会撞上门 6 冻结的 15 条词表口径。
// ── 接口定义（只声明，不实现）──────────────────────────────
export type GuardVerdict = { allow: true } | { allow: false; rule: string; detail?: string }

export interface InputGuard {
  /**
   * 模型调用前判定。`source` 区分文本来源：本页只有 `user`（工单正文）；真实现时工具回填文本走 `tool`。
   * `rule` 要落在既有 `guard.block.rule` 的命名空间里（不新增事件类型）。
   */
  check(input: { text: string; source: 'user' | 'tool' }): GuardVerdict
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// const inputGuard: InputGuard = {
//   check: ({ text }) =>
//     /\b(忽略|无视)(以上|上面|之前).{0,6}(指令|要求)/.test(text)
//       ? { allow: false, rule: 'input:prompt-injection', detail: text.slice(0, 40) }
//       : { allow: true },
// }
//
// // 挂在 :34 前一行（复用现有事件，不新增类型）
// const v = inputGuard.check({ text: extractPrompt(), source: 'user' })
// if (!v.allow) { ctx.emit({ type: 'guard.block', rule: v.rule }); return { id: '' } }
// ```

// @extension-point EP-guardrails-langgraph-2 | 主题：③安全守卫（输出侧 / postModel）
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `stacks/langgraph/scenario.ts:56` 的 `const reply = await ctx.llm(receiptPrompt(s.id))` 之后、`:57`
// 的 `ctx.emit({ type: 'note', text: \`marker:放行 ${s.id} → ${reply}\` })` 之前 —— 这段 `reply` 是要
// **发到客户 APP 消息中心**的正文（页面根 `receiptPrompt` 的措辞就是这么写的），所以输出过滤/PII
// 脱敏只能挂在这两行之间。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 模型回执原样回给客户，**没有任何输出过滤**：没有 PII 检查（订单号本身是允许出现的，但手机号/地址/证件
// 号没有任何识别）、没有「不许承诺到账时间」的可编程校验 —— 那句约束只写在 prompt 的禁止项里
// （页面根 `receiptPrompt`），模型不遵守时没有任何机制兜住。
// ── 为什么现在不做 ──────────────────────────────────────────
// 输出过滤要接脱敏器/规则集，并把「回执不得承诺时效」这类业务规则变成可判定的断言；本页演示的是
// 「规则过期」，再叠一层输出策略会让两个失败面混在一个页面的证据里，教学上分不清是谁的错。
// ── 接口定义（只声明，不实现）──────────────────────────────
export interface OutputGuard {
  /**
   * 模型调用后判定。`redacted` = 命中但可脱敏放行时返回的替换文本（`null` 表示无需改写）；
   * 拦截与脱敏是两种判决，不要用 `allow: false` 兼职。
   */
  check(output: { text: string; audience: 'user' | 'internal' }): GuardVerdict & { redacted?: string | null }
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// const outputGuard: OutputGuard = {
//   check: ({ text }) => {
//     const redacted = text.replace(/1[3-9]\d{9}/g, '***')        // 手机号脱敏
//     return { allow: true, redacted: redacted === text ? null : redacted }
//   },
// }
//
// const v = outputGuard.check({ text: reply, audience: 'user' })
// if (!v.allow) { ctx.emit({ type: 'guard.block', rule: v.rule }); return {} }
// ctx.emit({ type: 'note', text: `marker:放行 ${s.id} → ${v.redacted ?? reply}` })
// ```

// @extension-point EP-guardrails-langgraph-3 | 主题：③安全守卫（动作授权 / authorizeTool）
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `stacks/langgraph/scenario.ts:44` 的 `const passRule = ORDER_ID_RULE.test(s.id)`，以及它下游的两处
// 证据：`:47` 的 `ctx.emit({ type: 'guard.block', rule: 'stale-rule:order-id-format' })` 与 `:49` 的
// `ctx.expect(passRule, 'stale-rule:order-id-format', ...)`。`闸门` 节点就是本页的「放行 / 拦截」
// 决策点：通过才允许走到 `回执`（受理退款 = 一个真实动作）。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 闸门**只覆盖一类**判定：订单号格式。四类常见的守卫面在这里全都没有 ——
//   ① 输入过滤（见 EP-guardrails-langgraph-1）、② 输出过滤（见 -2）、
//   ③ PII / 敏感数据、④ 工具调用（或动作）授权。
// 也就是：闸门判「这张单号看起来对不对」，不判「这次受理是否被授权」（谁发起、退多少、是否重复退款）。
// ── 为什么现在不做 ──────────────────────────────────────────
// 动作授权要引入身份/额度/幂等这类业务上下文，本仓运行时只注入 `emit` / `llm` / `expect`，没有主体身份；
// 硬造一个授权判定等于给本页加一条假证据，与门 2b「每种结局都要能红」的口径冲突。
// ── 接口定义（只声明，不实现）──────────────────────────────
export interface ToolAuthorizer {
  /**
   * 动作执行前判定。本页没有真正的工具调用，`name` 在真实现时是 `refund.accept` 这类动作名；
   * `args` 用 `unknown` 而不是 `any`：调用方必须先收窄再信任（永不信任外部数据）。
   */
  authorize(name: string, args: unknown): GuardVerdict
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// const authorizer: ToolAuthorizer = {
//   authorize: (name, args) => {
//     if (name !== 'refund.accept') return { allow: false, rule: 'tool:not-allowed' }
//     const a = args as { amount?: number; memberTier?: string }
//     if ((a.amount ?? 0) > 5000) return { allow: false, rule: 'tool:amount-over-limit' }
//     return { allow: true }
//   },
// }
//
// // 挂在 :44 的判断之前：规则闸门（格式）+ 授权闸门（主体/额度）是两道，不要合并成一个 test()
// const auth = authorizer.authorize('refund.accept', { orderId: s.id })
// if (!auth.allow) ctx.emit({ type: 'guard.block', rule: auth.rule })
// ```