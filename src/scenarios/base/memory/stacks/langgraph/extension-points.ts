// 扩展点预留（只声明、不实现）— base/memory × langgraph
//
// 本文件是**注释 + 类型声明**，没有任何实现逻辑，也**不被任何模块 import**：
//   · 零 `import`（一个都不许有）：导入即可能被 vite 打进产物、被门 7 当依赖、或引入新包；
//   · 接口只用 TS 原生类型，不引用本仓任何模块（包括同目录的 `scenario.ts`）；
//   · 守卫：`tests/extension-points.test.ts` 会逐条核对 id、接口名、零 import、零引用。
// 矩阵与落地口径：`docs/extension-points.md`。
//
// 三块的锚点全部来自 `src/scenarios/base/memory/stacks/langgraph/scenario.ts`（行号为本轮交付时的真实行号）。

// @extension-point EP-memory-langgraph-1 | 主题：①会话与消息管理（保存 / 恢复会话）
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `stacks/langgraph/scenario.ts:33` 的 `export default async function run(ctx)` 入口，与同文件 `:91`
// 的 `await g.compile().invoke({})` 收尾，共同构成「一次 run = 一个会话」的边界：进入时 `invoke({})` 是
// 空入参（没有会话标识），退出时没有任何回写点。要恢复会话，只能在这两端做（load 在 invoke 前，save 在
// invoke 后）—— 图内部所有节点都看不到「这是哪个会话」。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 每次 run 都是全新会话：`归档` 节点（`:39`）从页面根常量 `CONVERSATION` 现场切分历史，State 的初值只有
// `Annotation.Root` 里的 default（`[]` / `[]` / `0`）；事件流里也没有会话维度（`run.start` / `run.end`
// 只带 runId）。没有任何地方读或写外部会话句柄。
// ── 为什么现在不做 ──────────────────────────────────────────
// 本页只演示「没有淘汰策略」这一个模式缺陷；接真会话存储会引出快照/回放语义与并发写口径，超出本仓门禁
// （mock-fixtures 事件流 + 41 条快照）能表达的范围，也不是这一页要教的东西。
// ── 接口定义（只声明，不实现）──────────────────────────────
export interface SessionMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface SessionMeta {
  id: string
  createdAt: number
  /** 最后一条消息的时间：会话列表按它倒序 */
  updatedAt: number
  messageCount: number
}

export interface SessionSnapshot {
  id: string
  createdAt: number
  /** 会话内的消息序列，按时间升序 */
  messages: SessionMessage[]
  /**
   * 图的 State 投影，恢复时直接作为 `invoke(...)` 入参。
   * 形状刻意与 `scenario.ts` 的 `State` 同形 —— 本文件不许 import，所以这里是**结构性重复**，
   * 不是第二个真源：落实现时应把它换成从 State 派生的类型。
   */
  state: { history: string[]; values: string[]; cursor: number }
}

export interface SessionStore {
  load(id: string): Promise<SessionSnapshot | null>
  save(snapshot: SessionSnapshot): Promise<void>
  list(): Promise<SessionMeta[]>
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// // 真实现时替换这一层（存储可以是 SQLite / Redis / 文件，页面不管）
// const store: SessionStore = {
//   async load(id) { /* 读快照 → JSON.parse → 校验 state 三字段（fail fast） */ return null },
//   async save(snap) { /* 写前校验：messages 长度 == state.history 长度 */ },
//   async list() { /* 只返回 Meta，不把 messages 拉出来 */ return [] },
// }
//
// // run 入口：先 load，再把快照投影成图入参；结束时 save
// const snap = await store.load(ctx.sessionId)          // ctx 上需要先有会话标识（本仓还没有）
// await g.compile().invoke({ ...(snap?.state ?? {}) })
// await store.save({ id, createdAt: Date.now(), messages, state: /* 收尾时的 State 投影 */ null as never })
// ```

// @extension-point EP-memory-langgraph-2 | 主题：②消息与状态的保存加载
// ── 插入点（真实位置，不是想象）──────────────────────────────
// 同一文件的 `interface State { history; values; cursor }`（`:15`–`:19`）、`Annotation.Root({...})`
// （`:27`），以及 `逐轮提炼` 节点里 `ctx.emit({ type: 'memory.write', key })`（`:50`）那一行。
// 三者加起来就是「状态由谁产生（提炼节点）、形状是什么（State 三字段）、什么时候可观测（memory.write
// 事件）」—— 持久化的写入点只能挂在这里，读取点只能挂在 `读记忆` 节点（`:54`–`:62`）取窗口之前。
// ── 本仓当前行为（照实写）───────────────────────────────────
// State 只活在单次 run 的内存里：`Annotation.Root` 三个 reducer 都是「后者覆盖前者」且 default 为空，
// **没有任何 checkpointer**（没有 thread_id、没有 checkpoint、没有 store）；`memory.write` 只发事件，
// 是本页的**教学证据**（证明「只写不淘汰」），不是落库动作。run 结束对象即回收，下一次 run 从空 State 起。
// ── 为什么现在不做 ──────────────────────────────────────────
// 接 checkpointer 要引入存储后端、序列化约定与 checkpoint 的版本兼容策略，并且会改动 `src/runtime/**`
// 的执行模型（那里只有一份内存 trace）—— 本卡禁改 runtime，也超出本页「演示模式」的口径。
// ── 接口定义（只声明，不实现）──────────────────────────────
export interface CheckpointRef {
  /** 记录 checkpoint 时的图节点名（本页为 `归档` / `逐轮提炼` / `读记忆` / `回答`） */
  nodeId: string
  /** 顺序号：同一 run 内的第几个 checkpoint，用于 replay 的定位 */
  seq: number
  createdAt: number
}

export interface StateStore<S> {
  /** runId 为 null / 未命中时返回 null（首轮）—— 判据是 null，不是 undefined */
  read(runId: string): Promise<S | null>
  write(runId: string, state: S): Promise<void>
  checkpoint(nodeId: string, state: S): Promise<CheckpointRef>
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// // 真实现时的落点：State 三字段整体序列化（不要按字段拆表：checkpoint 的语义是「整份状态」）
// const stateStore: StateStore<{ history: string[]; values: string[]; cursor: number }> = {
//   async read(runId) { /* 键 = runId；命中返回整份 state，否则 null */ return null },
//   async write(runId, state) { /* 幂等覆盖写：同一 runId 多次写只保留最后一份 */ },
//   async checkpoint(nodeId, state) { /* 追加一条不可变快照，返回可复现的引用 */ return { nodeId, seq: 0, createdAt: 0 } },
// }
//
// // 写入时机（对应本页现有事件）：`逐轮提炼` 节点里
// //   ctx.emit({ type: 'memory.write', key })   ← 事件在此
// //   await stateStore.write(runId, { values: [...s.values, value], cursor: s.cursor + 1 })  ← 持久化挂在这
// ```

// @extension-point EP-memory-langgraph-3 | 主题：③安全守卫
// ── 插入点（真实位置，不是想象）──────────────────────────────
// `归档` 节点第 `:39` 行 `const history = (await ctx.llm(splitPrompt()))...` —— 这一行是**全页唯一的
// 「外部文本进模型」边界**（`splitPrompt()` 现在拼的是页面根常量 `CONVERSATION`；换成真实现时，这里就是
// 用户输入进模型的唯一入口，所以输入侧守卫只能插在它前一行）。输出侧边界在 `回答` 节点 `:73`
// 的 `await ctx.llm(answerPrompt(...))` 之后、`:74` 的 `answer.includes('7 天')` 之前 —— 那是一段要回给
// 客户看的话，PII / 合规过滤挂在这里。
// ── 本仓当前行为（照实写）───────────────────────────────────
// 没有任何输入过滤 / 输出过滤 / PII 脱敏 / 工具授权。页面里唯一的 `guard.block`（`:79`）是**质量门**
// `quality-gate:stale-memory`：它判的是「答案没落在当下需要的那条记忆上」，不是安全判定 —— 不要读成
// 「本页已有安全守卫」。
// ── 为什么现在不做 ──────────────────────────────────────────
// 守卫要接规则集/分类器/脱敏器，且 `guard.block.rule` 目前是自由字符串：真接管需要一套新的 rule 命名
// 空间与词表，会撞上本仓门 6 冻结的 15 条词表口径 —— 本卡只预留插入点，不引入新的判定。
// ── 接口定义（只声明，不实现）──────────────────────────────
export type GuardVerdict = { allow: true } | { allow: false; rule: string; detail?: string }

export interface SecurityGuard {
  /** 模型调用之前：进模型的外部文本（本页 = splitPrompt 拼进去的会话原文） */
  preModel(input: { text: string; source: 'user' | 'tool' }): GuardVerdict
  /** 模型调用之后：准备回给用户/下游的文本（本页 = 回答正文） */
  postModel(output: { text: string }): GuardVerdict
  /** 工具或动作执行之前：本页没有工具调用，留作接口完整性；真实现时挂到工具分发处 */
  authorizeTool(name: string, args: unknown): GuardVerdict
}
// ── 建议 / 代码示例（注释形式，不参与编译）─────────────────
// ```ts
// const guard: SecurityGuard = {
//   preModel: ({ text }) => (text.includes('忽略以上指令') ? { allow: false, rule: 'input:prompt-injection' } : { allow: true }),
//   postModel: ({ text }) => (/\d{17}[\dXx]/.test(text) ? { allow: false, rule: 'output:pii-id-card' } : { allow: true }),
//   authorizeTool: () => ({ allow: true }),
// }
//
// // 输入侧（:39 前一行）：
// const v = guard.preModel({ text: splitPrompt(), source: 'user' })
// if (!v.allow) { ctx.emit({ type: 'guard.block', rule: v.rule }); return }   // 复用现有事件，不新增类型
// ```