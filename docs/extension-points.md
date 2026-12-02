# 扩展点预留：会话 / 状态 / 安全守卫（只预留，不实现）

本文件是**扩展点的规格真源**：12 个插入点的 id、位置（file:line）、接口名、落地时要接什么。
`tests/extension-points.test.ts` 会解析本文的矩阵表，与 `src/scenarios/**/stacks/*/extension-points.ts`
里的注释块逐条对齐 —— 删一行、改一个 id、漏一个接口声明，测试都红。

口径（用户 2026-11-23 选定方案 A）：**在两个框架的真实场景里预留逻辑插入点，用注释标注 + 接口定义 +
建议/示例，不做具体实现。** 4 个新文件 × 3 个主题块 = 12 块。

## 1. 矩阵（12 行）

行号是**交付时的真实行号**（`git show <commit>:<file>` 可复现）；符号名是稳定锚，行号会随后续编辑漂移。

| EP id | 页 | 栈 | 插入点（file:anchor） | 接口 | 落地时该接什么 | 状态 |
|---|---|---|---|---|---|---|
| `EP-memory-langgraph-1` | base/memory | langgraph | `src/scenarios/base/memory/stacks/langgraph/scenario.ts:33`（`run(ctx)` 入口）↔ `:91`（`invoke({})` 收尾） | `SessionStore` | 宿主 harness 给出 `sessionId`：`invoke` 前 load 快照并投影成图入参，收尾时 save（一次 run = 一个会话，边界只有这两端） | 预留 |
| `EP-memory-langgraph-2` | base/memory | langgraph | `stacks/langgraph/scenario.ts:15`–`:19`（State 三字段）+ `:27`（`Annotation.Root`）+ `:50`（`memory.write` emit） | `StateStore` | LangGraph checkpointer（`thread_id` + checkpoint）或自建 store；写点与 `memory.write` 同一行，读点在 `读记忆` 取窗口之前 | 预留 |
| `EP-memory-langgraph-3` | base/memory | langgraph | `stacks/langgraph/scenario.ts:39`（`ctx.llm(splitPrompt())` 前一行 = 唯一「外部文本进模型」边界）/ `:73`（回答出模型后） | `SecurityGuard` | 输入侧 / 输出侧各一道，判决复用现有 `guard.block{rule}` 事件，不新增事件类型 | 预留 |
| `EP-memory-ai-sdk-1` | base/memory | ai-sdk | `src/scenarios/base/memory/stacks/ai-sdk/scenario.ts:57`（`runCore({...ctx, llm})` 交还点） | `SessionStore` | **本栈无状态**：恢复点在页面根 `scenario.ts:45` 的 `run` 入参与宿主 harness；adapter 只做 `PromptMessage[]` 映射 | 预留（说明性锚点） |
| `EP-memory-ai-sdk-2` | base/memory | ai-sdk | `stacks/ai-sdk/scenario.ts:36`（`doGenerate`）+ `:37`–`:39`（prompt 拍平）+ `:56`（`ctx.llm` 包装） | `StateStore` | 消息历史若要持久化，落点在 provider / 宿主层；`options.prompt` 是唯一写入口、返回 `content` 是唯一读出口 | 预留（说明性锚点） |
| `EP-memory-ai-sdk-3` | base/memory | ai-sdk | `stacks/ai-sdk/scenario.ts:40`（`await ctx.llm(prompt)` 前后 = 模型出入口） | `SecurityGuard` | 输入 / 输出两侧守卫；本页安全守卫的正式预留落在 `quality/guardrails`，这里是接口同形、位置同构的对照 | 预留 |
| `EP-guardrails-langgraph-1` | quality/guardrails | langgraph | `src/scenarios/quality/guardrails/stacks/langgraph/scenario.ts:34`（`ctx.llm(extractPrompt())` 前一行） | `InputGuard` | 工单正文进模型前的注入检测 / 长度与字符集约束；现在无任何输入过滤 | 预留 |
| `EP-guardrails-langgraph-2` | quality/guardrails | langgraph | `stacks/langgraph/scenario.ts:56`（`reply = ctx.llm(receiptPrompt(id))`）→ `:57`（emit 前） | `OutputGuard` | 回执正文的 PII 脱敏与「不许承诺时效」的可编程校验（现在只写在 prompt 禁止项里，无机制兜底） | 预留 |
| `EP-guardrails-langgraph-3` | quality/guardrails | langgraph | `stacks/langgraph/scenario.ts:44`（`ORDER_ID_RULE.test`）+ `:47`（`guard.block`）+ `:49`（`ctx.expect`） | `ToolAuthorizer` | 动作授权（主体 / 额度 / 幂等）；闸门现在**只覆盖订单号格式**，输入过滤、输出过滤、PII、工具授权四类全无 | 预留 |
| `EP-guardrails-ai-sdk-1` | quality/guardrails | ai-sdk | `src/scenarios/quality/guardrails/stacks/ai-sdk/scenario.ts:40`（拍平后的 prompt 进 `ctx.llm` 之前） | `InputGuard` | 同 langgraph 栈，但判的是「模型真正看到的那个字符串」；两栈共用页面根编排，守卫只能在适配层出入口做 | 预留 |
| `EP-guardrails-ai-sdk-2` | quality/guardrails | ai-sdk | `stacks/ai-sdk/scenario.ts:42`（`content: [{ type:'text', text }]` 返还） | `OutputGuard` | 输出侧过滤 / 脱敏；`text` 是页面侧回执正文的唯一来源 | 预留 |
| `EP-guardrails-ai-sdk-3` | quality/guardrails | ai-sdk | `stacks/ai-sdk/scenario.ts:57`（`runCore` 交还点）＋页面根 `src/scenarios/quality/guardrails/scenario.ts:25`（`ORDER_ID_RULE.test(id)`） | `ToolAuthorizer` | **二选一**：挂页面根闸门旁（`scenario.ts:25`），或由适配层在 `:57` 前注入带授权面的 ctx —— 不许两处都判（同一动作判两次、判据会漂） | 预留 |

## 2. 「只预留不实现」的边界

**为什么不做。** 这 4 个文件是**注释 + 类型声明**，零 `import`、零运行时、不被任何模块引用（进了构建图
就会被 vite 打进产物）。理由三条：

1. 本仓是教学站点：每页要演示**一个**失败面（memory = 没有淘汰策略；guardrails = 规则过期误杀）。
   接真实现会把存储、多进程、回放、身份额度这些口径全拖进来，页面证据就分不清是谁的错。
2. 门禁口径表达不了：门 2 是事件级快照（41 条 + 双栈 20×2）、门 2b 要求「每种结局都能红」、门 6 词表
   15 条冻结。会话恢复 / 状态持久化 / 守卫判决要新增事件类型与词表，属于改契约，不在本轮范围。
3. 运行时只有一份内存 trace（`src/runtime/**`）：没有存储后端、没有 thread/主体身份。真实现必须先在
   运行时立出这些概念，再谈场景接线。

**真实现时要动的层（由上到下）：**

| 层 | 现在 | 接了以后 |
|---|---|---|
| 宿主 harness（`tests/helpers.ts` / `src/runtime`） | 注入 `emit` / `llm` / `expect`，单次内存 trace | + `sessionId`、+ store 注入、+ 恢复入参 |
| 场景栈（本轮的 4 个文件） | 只有注释锚点与接口声明 | 锚点上出现真实调用（load/save、read/write、guard 判决） |
| 事件契约（`src/runtime/events.schema.json`） | 无会话/状态/安全维度 | 需要新的 rule 命名空间或新事件类型（**改契约，需单独立项**） |
| 门禁（`docs/acceptance-gates.md`） | 快照钉事件流 | 会话恢复要新增**回放等价**判据；状态持久化要新增**幂等/多进程**约定 |

## 3. 未来接线清单

真做的时候按这个顺序走，每步单独做一次（都不属于本轮范围）：

1. **会话恢复**：先在运行时立 `sessionId`，再把 `EP-*-1`（两个）接上；新增门禁 = 同一快照 replay 两次
   事件流逐字节相等（当前门 2 只钉「一次 ok 档的事件流」，不钉「从快照恢复后再跑的等价性」）。
2. **状态持久化**：先定 store 接口的幂等语义（同一 `runId` 多次写保留最后一份、checkpoint 追加不可变），
   再接 `EP-*-2`；新增门禁 = 幂等写 + 崩溃点恢复（多进程/超时场景）。
3. **安全守卫**：先在 `quality/guardrails` 页把 `InputGuard` / `OutputGuard` / `ToolAuthorizer` 三个面
   落成一条可红证据（如 `input:prompt-injection` 命中时 `guard.block` 出现），再接 `EP-guardrails-*`；
   门 6 词表要按门的条款扩，不许绕过。
4. **契约收口**：以上任何一步若要新增事件类型或 rule 命名空间，先改 `docs/acceptance-gates.md`（唯一
   真源），再改 schema，再改页面 —— 不许反向。

需要改的文件（真实现时）：`src/runtime/**`（会话/恢复）、`src/runtime/events.schema.json`（契约）、
`docs/acceptance-gates.md`（门）、宿主 harness、以及本轮的 4 个 `extension-points.ts`（锚点上补调用）。

## 4. 守卫：`tests/extension-points.test.ts`

五条，全部对着本文件与源码做交叉核对：

1. 解析本文件第 1 节的表格 → 恰好 **12 行**，id 集合 == 12 个固定 id（`EP-{memory,guardrails}-{langgraph,ai-sdk}-{1,2,3}`）。
2. 每个 id 在**对应**的 `extension-points.ts` 里出现且只出现一次（`@extension-point <id>` 注释）。
3. 每个 `extension-points.ts` **零 import**（`^\s*import\b` 零命中）。
4. 没有任何 `src/**` 的 `.ts` 文件引用这 4 个文件（`from '…/extension-points'` 或 `import('…')` 命中即红）。
5. 每行 `接口` 列的名字，必须能在该文件里找到 `export interface <名>` 或 `export type <名>`。

## 5. 已知偏差（需要维护者裁决，本轮如实记录）

`tests/scenario-gates.test.ts` 的「扫了 N 个页面源码文件 = registry 登记的页根 + 栈文件全集」这条判据
把 `src/scenarios/**` 下所有 `.ts` 当作「必须有实现且必须进 registry」。本轮的 4 个文件按定义**刻意不进
registry**（进了就会被 `?raw` 打进产物，违反「零运行时影响」），于是这条判据必然红 —— 实测证据：
只放一个空壳 `stacks/langgraph/extension-points.ts` 就出

```text
AssertionError: 扫描集合里有 1 个没人登记的文件：多出来的源码 = 有实现没进 registry:
  + [ "base/memory/stacks/langgraph/extension-points.ts" ]
Tests  1 failed | 58 passed (59)
```

处置：在该判据的收集过滤里剔除**这一个文件名**（`!f.endsWith('/extension-points.ts')`），语义不减
——其余任何散落源码照样红，且这 4 个文件由 §4 的五条独立守卫兜住。这是本轮唯一超出「只改 4+4+2 个
文件」清单的改动：`tests/scenario-gates.test.ts` **+5 行注释 / 1 行过滤**（`git show --stat` = `6 +-`）。
