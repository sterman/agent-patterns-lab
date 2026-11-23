// 扩展点预留（只声明、不实现）— base/memory × ai-sdk
//
// 本文件是**注释 + 类型声明**，没有任何实现逻辑，也**不被任何模块 import**：
//   · 零 `import`（一个都不许有）；接口只用 TS 原生类型，不引用本仓任何模块；
//   · 守卫：`tests/extension-points.test.ts` 逐条核对 id、接口名、零 import、零引用。
// 矩阵与落地口径：`docs/extension-points.md`。
//
// ⚠ 本栈的诚实前提：**它不持有 State**。业务编排在页面根 `src/scenarios/base/memory/scenario.ts`
// （:`45` 的 `run`），本文件描述的适配层 `stacks/ai-sdk/scenario.ts` 只把 `ctx.llm` 换成 AI SDK 的
// `generateText`（`:56`）。所以下面 ①② 两块只能写成**说明性锚点**（真实落点在页面根入参与宿主
// harness），不编造一个本栈里并不存在的 state —— 这是本文件最容易写错的地方。

// @extension-point EP-memory-ai-sdk-1 | 主题：①会话与消息管理（保存 / 恢复会话）
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `stacks/ai-sdk/scenario.ts:57` 那句 `return (runCore as unknown as ...)({ ...ctx, llm })` —— 适配层
// 把控制权交回页面根编排的**唯一**一点。会话的 load/save 不在这里发生：它发生在页面根 `run(ctx)` 的
// 入参（`src/scenarios/base/memory/scenario.ts:45`）与宿主 harness（`tests/helpers.ts` 的 runScenario /
// `src/runtime`）之间。本栈能提供的位置只是「把会话历史映射成 `PromptMessage[]` 的地方」。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 本栈无会话概念、无状态容器：`import runCore from '../../scenario'`（`:12`）只是复用页面根的业务核心；
// 每次 run 的历史来自页面根的 `CONVERSATION` 常量（由 `splitPrompt()` 送进模型），run 结束不落任何快照。
// `doGenerate` 收到的 `options.prompt` 是 AI SDK 现场组装的单轮消息，拍平后立刻丢弃（`:37`–`:39`）。
// ── 为什么现在不做 ──────────────────────────────────────────
// 会话恢复要动的是页面根入参与 harness（宿主层），不是适配层；本卡禁改 `src/runtime/**` 与页面根业务
// 核心，且教学页只演示「没有淘汰策略」这一模式缺陷 —— 在这里塞一个会话库只会让「本栈无状态」这个事实
// 变得含糊。
// ── 接口定义（只声明，不实现）──────────────────────────────
export interface SessionMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface SessionMeta {
  id: string
  createdAt: number
  updatedAt: number
  messageCount: number
}

export interface SessionSnapshot {
  id: string
  createdAt: number
  /** 会话内的消息序列，按时间升序；恢复时映射成 `PromptMessage[]` 再喂给适配层 */
  messages: SessionMessage[]
  /**
   * 页面根编排的可恢复输入（本栈没有 State 对象，所以这里存的是**页面根的入参**：
   * 会话原文与已提炼的记忆片段），与 langgraph 栈同名字段的语义刻意不同，落实现时二选一即可。
   */
  input: { conversation: string; memories: string[] }
}

export interface SessionStore {
  load(id: string): Promise<SessionSnapshot | null>
  save(snapshot: SessionSnapshot): Promise<void>
  list(): Promise<SessionMeta[]>
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// const store: SessionStore = {
//   async load(id) { /* 读快照 → 校验 input 两字段 → null 表示新会话 */ return null },
//   async save(snap) { /* 只写 messages + input；别把 PromptMessage[] 原样存库（那是 SDK 形状） */ },
//   async list() { return [] },
// }
//
// // 真正的接线点在页面根（不是本文件）：run(ctx) 进入时 load，把 input 拼进 splitPrompt 的入参
// const snap = await store.load(sessionId)
// const history = await ctx.llm(splitPrompt(snap?.input.conversation))
// ```

// @extension-point EP-memory-ai-sdk-2 | 主题：②消息与状态的保存加载
// ── 插入点（真实位置，不是想象）──────────────────────────────
// 适配层的两个面：`doGenerate(options)`（`:36`，AI SDK 把消息交进来的入口，`:37`–`:39` 把
// `PromptMessage[]` 拍平成纯文本）与 `run()` 里包装 `ctx.llm` 的那一行（`:56`）。若将来要用 AI SDK 的
// 消息数组承载历史，**写入口只能是 `options.prompt`、读出口只能是返回的 `content`**（`:42`）——
// 这两处之外没有第二份消息真相。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 本栈没有 state、没有 checkpointer、没有消息持久化：`doGenerate` 拿到 prompt 后拍平、调用、返回，
// usage 用 `prompt.length` / `text.length` 充数（`:45`–`:47`），不保留任何跨调用状态。状态类事件
// （`memory.write`）由页面根发，适配层只透传，因此「保存加载」在本栈里**没有**可挂的落点。
// ── 为什么现在不做 ──────────────────────────────────────────
// AI SDK 的持久化要落到 provider 或宿主层；本仓的 model 对象是现场包出来的假 model
// （`provider: 'ap-lab'`、`modelId: 'ctx-llm'`），接真实现等于换掉宿主注入通道，而门 7 的
// `dependencies` 白名单是冻结的（不许新增依赖）。
// ── 接口定义（只声明，不实现）──────────────────────────────
export interface CheckpointRef {
  /** 记录 checkpoint 时的位置标识：本栈无图节点，用页面根的步骤名（如 `归档` / `回答`） */
  stepId: string
  seq: number
  createdAt: number
}

export interface StateStore<S> {
  read(runId: string): Promise<S | null>
  write(runId: string, state: S): Promise<void>
  checkpoint(stepId: string, state: S): Promise<CheckpointRef>
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// // 真实现时：S 就是页面根的入参投影（conversation + memories），不是 SDK 的 PromptMessage[]
// const stateStore: StateStore<{ conversation: string; memories: string[] }> = {
//   async read(runId) { return null },              // 未命中一律 null
//   async write(runId, state) { /* 幂等覆盖：同 runId 后写覆盖前写 */ },
//   async checkpoint(stepId, state) { return { stepId, seq: 0, createdAt: 0 } },
// }
//
// // 挂在 doGenerate 前后（本栈唯一的「消息进出」面）：
// //   const state = await stateStore.read(runId) ?? { conversation: '', memories: [] }
// //   const text = await ctx.llm(prompt)
// //   await stateStore.write(runId, { ...state, conversation: `${state.conversation}\n${prompt}` })
// ```

// @extension-point EP-memory-ai-sdk-3 | 主题：③安全守卫
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `doGenerate` 里 `const text = await ctx.llm(prompt)`（`:40`）的**前后**：前一行是模型输入
// （`:37`–`:39` 拍平后的整段 prompt），后一行是模型输出（`:42` 的 `content: [{ type: 'text', text }]`）。
// 模型出入口只有这一处，输入过滤 / 输出过滤 / PII 脱敏都只能挂在这里。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 拍平后的 prompt 原样交给 `ctx.llm`，返回的 `text` 原样塞进 content —— 没有任何内容过滤、PII 检查或
// 工具授权判定。`maxRetries: 0`（`:56`）保证「一次失败即停」，但那是确定性口径，不是安全能力。本栈
// 一条安全事件都不发（页面里唯一的 `guard.block` 来自页面根的质量门）。
// ── 为什么现在不做 ──────────────────────────────────────────
// 守卫要引入规则集/脱敏器/分类器与 rule 命名空间，会撞上门 6 冻结的词表口径；本页的教学点是
// 「没有淘汰策略」，安全守卫在 `quality/guardrails` 页另有预留（见 `docs/extension-points.md`）——
// 在这里实现一遍等于把同一个机制写两个真源。
// ── 接口定义（只声明，不实现）──────────────────────────────
export type GuardVerdict = { allow: true } | { allow: false; rule: string; detail?: string }

export interface SecurityGuard {
  preModel(input: { text: string; source: 'user' | 'tool' }): GuardVerdict
  postModel(output: { text: string }): GuardVerdict
  authorizeTool(name: string, args: unknown): GuardVerdict
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// // doGenerate 内，两行之间：
// const pre = guard.preModel({ text: prompt, source: 'user' })
// if (!pre.allow) { ctx.emit({ type: 'guard.block', rule: pre.rule }); throw new Error(pre.rule) }
// const text = await ctx.llm(prompt)
// const post = guard.postModel({ text })
// if (!post.allow) { ctx.emit({ type: 'guard.block', rule: post.rule }); throw new Error(post.rule) }
// ```