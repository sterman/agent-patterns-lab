# 跨 loop 集成与交互：2 页设计方案（v6 · C3a）

状态：**待用户拍板**（本稿只做选题，不写实现代码；拍板后才开 C3b）
规格来源：`docs/proposals/2026-11-11-v6-ui-live-llm.md` §C3a + 用户原话「先出 2 页设计方案（数据流 + 时序图）再定题材」
口径来源：`docs/acceptance-gates.md`（门 1 / 2 / 2b / 3 / 6 / 7）、`docs/pattern-catalog.md`（§3 词表、§7 数字口径、§9 fail_kind）

> 本稿的定位：**选题决策书**，不是实现方案。两份候选各写到「C3b 能照着写、门能照着验」的粒度，
> 但不产出 `src/**`、不改 `tests/**`、不动 registry、不改门与词表。

---

## 0. 结论先行

1. **推荐候选 B**：服装代工（OEM）的「工艺报价 loop ↔ 车间排产 loop」，**反向回边 + 回边处人审**。
2. **一句话理由**：现有 16 页里**没有一条反向 `handoff`**——所有交接都是单向扇出/扇入。B 的两种失效（回边不收敛、重入重复副作用）是这个拓扑独有的；候选 A 只是页 10（HITL）+ 页 15（durable run）的组合。
3. **契约面**：B 需要 **0 个新事件类型、0 个新必填字段、0 条新词条**。落到门上的改动只有「1 页 2 档」：`fixtures 21 → 23`、`docs 16/16 → 17/17`、快照 `17 → 18` 条。
4. **代价**：B 是 16 页里状态最复杂的一页（2 个 loop × 2 轮 × 3 条边）。按设计序列数出来的事件预算：ok 档 **29 / 40**，最坏的 silent 档 **33 / 40**，余量 7 条事件 —— 紧但够（§3.10）。
5. **如果不接受「最复杂一页」这个代价**，回退到 A 也是合格页（预算 22 / 40，余量 18），但它教的东西页 10 + 页 15 已经各教了一半（§2.6）。

---

## 1. 判定口径（我按什么选，以及怎么判「不重复」）

### 1.1 四条否决线先过一遍（两候选都过）

| 关 | 判定 | 依据 |
|---|---|---|
| 数据关 | 过 | 两页都不需要真实数据：全 mock fixture；页面里的订单号、交期、色差 ΔE 都是 **fixture 参数**，不是行业统计（页面文案不得写成「行业平均」） |
| 算力与延迟关 | 过 | 纯前端、离线、确定性；`simulatedLatencyMs` 只进事件流不真 sleep（catalog §6 硬约束 3） |
| 可证伪关 | 过 | 两页的「没重跑已完成部分」都落在**现有事件类型 + 精确字段**上（`step.name` / `tool.call.tool` / `handoff.from,to` / `llm.call.promptHash`），不需要新增契约（§2.9 / §3.9） |
| 可维护关 | 过 | 单页、单文件 `scenario.ts` + `fixtures.ts`，无外部服务、无新依赖（门 7 白名单不变）；两档 fixture 由 `fail-fixtures.json` 登记，门 6 兜底 |

### 1.2 「不重复」的判据不是场景名，是**拓扑 + 失效面**

场景可以换行业、换角色，只要拓扑和失效面在现有页里已经出现过，它就是重复页。所以本稿的对照一律写成
「现有页的拓扑是什么 / 失效长什么样 / 候选页差在哪」，而不是「这个行业没人写过」。

三条加分项（同等条件下优先）：

- **教学增量**：这一页能不能让学习者看见一件别处看不见的事；
- **契约面最小**：新事件 / 新字段 / 新词条各几个 —— 每多一个都要同步门与快照，都是长期维护成本；
- **失效可验**：fail 档的证据能不能用「事件类型 + 精确字段」断言，且**有正控制**（见 §4.3）。

---

## 2. 候选 A：跨境电商售后 —— 判定 loop ↔ 履约 loop（正向交接 + 交接点人审）

### 2.1 业务场景

- **行业与规模**：家居跨境电商自营站，800 SKU，页面参数取「客单价 200–1500 元、月售后工单 1200 单」（fixture 写死）。
- **角色**：售后专员 **王敏**（一天处理 60–80 单，只愿意看卡片和一句话批示，不愿意读 JSON）。
- **系统**：工单系统（含订单、物流查询）+ 仓储 WMS（锁库存、建履约单）。
- **为什么这个场景真的需要两个 loop**：判定要读政策与聊天记录、要能改判；履约要动库存和钱、要幂等。两者的失败代价不同（判错 = 赔错钱，执行错 = 赔两次钱），所以**不能塞进一个 loop**。

### 2.2 两个 loop 的职责边界与终止条件

| | loop 1 `adjudicate`（判定） | loop 2 `fulfill`（履约） |
|---|---|---|
| 职责 | 读工单 → 查订单事实 → 出裁决 `verdict` | 只执行已批准的裁决：锁库存 → 建履约单 → 通知客户 |
| 明确不做 | 不碰库存、不建单、不动钱 | **不重新判定**；库存不足也不许自行改判（改判只能回 loop 1 重走交接） |
| 终止条件（成功） | `verdict` 过三项校验：`decision` ∈ 闭集、`amount_cny ≤ paid_cny`、`reason_code` ∈ 闭集 | 拿到 `fulfillment_id` 且 `ops_done` 覆盖全部副作用步骤 |
| 终止条件（失败） | 补证 2 轮仍不合法 → 终止 `aborted`，交人 | 库存不足 → 终止 `error` + `guard.block{rule:'handoff-rejected'}`，不自行改判 |
| 自己的事件预算 | ≤ 9 个用户事件 | ≤ 9 个用户事件（含人审 2 条） |

> 预算说明：**整条 trace 只有一个 40 事件预算**（`events.schema.json.maxSteps`），没有 per-loop 预算。
> 这就是「跨 loop」的第一个真实约束：loop 1 多花一条事件，loop 2 就少一条。本页把两个 loop 的预算写进 `doc.md` 的表格，让学习者看见这件事。

### 2.3 交接点（谁把什么传给谁）

`loop1 → loop2`：`handoff{from:'adjudicate', to:'fulfill'}`，信封 `VerdictEnvelope`：

| 字段 | 类型 | 谁填 | 用途 |
|---|---|---|---|
| `verdict_id` | string | loop 1 | 幂等键的一半：同一次裁决只准执行一次 |
| `ticket_id` | string | 工单系统 | 追溯；人审卡片标题 |
| `decision` | `refund` \| `reship` \| `reject` | loop 1 | loop 2 的分支 |
| `amount_cny` | int | loop 1 | 人审阈值（> 500 才打断） |
| `reason_code` | 闭集 6 值 | loop 1 | 政策归类，也是改判时的可比字段 |
| `evidence_refs` | string[] | loop 1 | 人审时点开原文（订单 / 物流 / 聊天记录 id） |
| `idempotency_key` | `hash(ticket_id, verdict_id)` | loop 1 | loop 2 执行前查重：命中则整段跳过 |

`loop2 → loop1`（只在改判路径上）：`handoff{from:'fulfill', to:'adjudicate'}`，载荷 `RejectTicket{verdict_id, reject_code: out_of_stock | amount_exceeds_paid, attempt}`。

### 2.4 打断点（用户在哪一步介入、输入形态是什么）

- **位置**：`handoff` 之后、loop 2 的第一次副作用调用（`reserve-stock`）**之前**。位置本身是断言（§2.10 第 4 条）。
- **触发条件**：`amount_cny > 500`（fixture 参数；低于阈值全自动走完，页面同时演示「不是每单都要人」）。
- **输入形态**：
  - 上半屏：裁决卡（`decision` / `amount_cny` / `reason_code` / `evidence_refs` 四条只读渲染 + 原文链接）；
  - 下半屏：一个 ≤200 字的自由文本框 + 三个按钮（批准 / 改判 / 驳回）。
  - 事件层只有两种：`hitl.ask{question}` 与 `hitl.answer{approved}`。**「改判」不是第三种 answer**，它是 `approved=false` 之后 loop 1 重走一次裁决（`attempt=2`），这样事件流里不会出现一个「既不是批准也不是驳回」的空洞。

### 2.5 恢复点（从哪些 state 恢复、怎么证明没重跑）

```
state = {
  attempt: 1 | 2,
  adjudicate_done: ['intake', 'lookup-order', 'adjudicate'],
  envelope: VerdictEnvelope | null,
  ops_done: ['reserve-stock'],          // 副作用步骤记账，恢复的唯一依据
  idempotency_key: string,
  ckpt: { done: string[], next: string } // 机器可解析（学页 15 的判据，不做自由文本摘要）
}
```

- **从哪恢复**：`ops_done` 的最后一个元素之后（不是 loop 起点，也不是 trace 起点）。
- **怎么证明没重跑**：三条断言，全部用现有事件，零新增契约（详见 §2.10）：
  1. `step{name:'adjudicate'}` 恰好 1 次 —— 判定没被重跑；
  2. `tool.call{tool:'reserve-stock'}` 恰好 1 次 —— 副作用没被执行两遍；
  3. 同一 `llm.call.promptHash` 在整条 trace 内**不出现第二次** —— 已完成的模型调用没被重放（`promptHash` 是 v5.16 起的必填字段，门 1 已有断言守它）。

### 2.6 现有 16 页里最接近的是什么、为什么覆盖不了

| 现有页 | 它的拓扑 / 失效 | A 差在哪 |
|---|---|---|
| **页 10 `hitl`** | 单 loop，5 次审批串在循环里；fail = `approval_fatigue`（审批人全放行，`completed` 但错了） | 没有第二个 loop，没有信封跨过去，没有检查点、没有恢复；它教「人会不会认真看」，不教「人批完之后怎么从中间继续」 |
| **页 15 `durable-run`** | 单图 3 节点（`fetch → draft → review`），进程被打断后从 checkpointer 续跑；fail = `non_resumable_state`（检查点不可解析 → 整轮重跑 → `error`） | 没有人在环、没有跨 loop 交接、没有幂等键；它教「同一个 loop 自己怎么续」，不教「两个 loop 之间怎么交接而不重付代价」 |

**A 与它们的关系 = 组合**：页 10 的人审 + 页 15 的检查点，加一个跨 loop 信封。
组合本身有价值（生产里就是组合），但**拓扑没有新东西**：单向交接 + 人在环，两个零件都已在库里。

### 2.7 数据流图

```mermaid
flowchart LR
  subgraph ADJ["loop 1 · adjudicate（判定，≤9 事件）"]
    A1["读工单 + 查订单事实"]
    A2["出裁决 verdict"]
    A3["三项校验：decision / amount / reason_code"]
  end
  subgraph FUL["loop 2 · fulfill（履约，≤9 事件）"]
    F1["锁库存 reserve-stock"]
    F2["建履约单 create-fulfillment"]
    F3["通知客户"]
  end
  H["售后专员 王敏（人审闸门 amount>500）"]
  A1 -->|"工单文本 + order_id"| A2
  A2 -->|"verdict 草稿"| A3
  A3 -->|"VerdictEnvelope（7 字段，含 idempotency_key）"| H
  H -->|"hitl.answer approved=true"| F1
  H -->|"approved=false：二次裁决 attempt=2"| A2
  F1 -->|"ops_done=[reserve-stock]"| F2
  F2 --> F3
  F2 -->|"库存不足：handoff 反向 + reject_code"| A2
```

### 2.8 时序图

```mermaid
sequenceDiagram
  participant TS as "工单系统"
  participant L1 as "loop1 adjudicate"
  participant U as "售后专员 王敏"
  participant L2 as "loop2 fulfill"
  participant WMS as "仓储 WMS"
  TS->>L1: "提交工单 T-1042"
  L1->>L1: "step intake + llm.call"
  L1->>TS: "tool.call lookup-order"
  TS-->>L1: "order 事实 paid_cny=880"
  L1->>L1: "step adjudicate + llm.call"
  L1->>L1: "step validate：三项校验通过"
  L1->>U: "handoff + VerdictEnvelope amount=880 > 500"
  U-->>L1: "hitl.answer approved=true"
  L1->>L2: "handoff adjudicate -> fulfill"
  L2->>WMS: "tool.call reserve-stock idempotency_key=k-1042"
  WMS-->>L2: "ok，ops_done=[reserve-stock]"
  Note over L2: 进程被替换，从 ckpt 恢复（不回到 loop 起点）
  L2->>WMS: "tool.call create-fulfillment"
  L2->>TS: "step notify + 回写工单"
  L2-->>L1: "note marker：reserve-stock 未重跑"
```

### 2.9 契约改动清单（相对当前 `src/runtime/events.schema.json`）

| 项 | 改动 | 说明 |
|---|---|---|
| 事件类型 | **0** | 用到的全是现有类型：`run.start` `step` `llm.call` `llm.result` `tool.call` `tool.result` `handoff` `hitl.ask` `hitl.answer` `note` `guard.block` `run.end` |
| 必填字段 | **0** | 信封字段**不进事件流**：它活在页面 state 里；事件流只记「谁交给谁」（`from`/`to`）与「执行了什么」（`tool`/`argsShape`） |
| 可选字段 | **0（明确不加）** | 曾考虑给 `handoff` 加 `payloadShape` / `attempt`。不加的理由：`validate` 只查必填字段、不拒未知字段，所以加了也不会有任何门读它 —— **没门守的字段等于装饰**（catalog U10 的「死规格源」同一个病）；而现在的信息量够断言（`from`/`to` + 计数即可，见 §2.10） |
| 页面声明 | `agents: ['adjudicate','fulfill']`；`tools: ['lookup-order','reserve-stock','create-fulfillment']` | 门 1 的 `handoff-target-exists` / `tool-name-declared` 已有断言；漏声明直接红 |
| state 字段 | 6 个（§2.5） | 页面内部；对外快照走 C2a 的 state 事件（本稿不依赖它的类型名） |
| **门 1** | **不触碰** | 无新类型、无新必填字段；声明由既有断言覆盖 |
| **门 2** | 触碰：`.snap` **17 → 18** 条 | 新增 1 页 `doc.md` 原文快照；必须 `SNAPSHOT_UPDATE=1` 单独提交、单独审 |
| **门 2b** | 触碰：**+1 页 2 档** | `EXPECTED` 表 +1 键（`fail` = mechanism，`failSilent` = silent）；`fixtures 21 → 23`（声明标签 2 条） |
| **门 3** | 自动跟随 | 分母由 `src/registry.ts` 推出（16 → 17）；手写页，不得引入 framework chunk |
| **门 6** | 触碰：`docs=16/16 → 17/17` | `doc.md` front-matter 全套（`title` / `verified` / `fails_when` / `fail_kind` / `injected_globals` / `cost` / `sources` / `tools`）；`cost.source: mock-fixtures` ⇒ 正文不许出现「实测」 |
| **门 7** | **不触碰** | 0 新依赖（`dependencies` 白名单不变） |
| 词表 | **0 条新增** | A：`non_resumable_state`（silent）+ `no_schema_retry`（mechanism），都在 §3 现有 15 条内 |
| catalog / fail-fixtures | 需各 +1 行（**C3b 的活，本卡不改**） | catalog §1/§2 的页表与 `src/registry/fail-fixtures.json` 的页面条目 |

### 2.10 验收判据（怎么机器可验地证明「打断后继续、状态不丢」）

| # | 断言（事件类型 + 精确字段） | 期望 | 抓的是什么 |
|---|---|---|---|
| 1 | `count(step{name:'intake'})` | 1 | 恢复后没重读工单 |
| 2 | `count(step{name:'adjudicate'})` | 1 | 恢复后没重跑判定（这是 loop 1 的核心产出） |
| 3 | `count(tool.call{tool:'reserve-stock'})` | 1 | **副作用没被执行两遍**（钱/库存） |
| 4 | `index(hitl.ask) > index(handoff{adjudicate→fulfill})` 且 `< index(tool.call{reserve-stock})` | true | 打断点真的在交接之后、副作用之前；人审不是事后补的 |
| 5 | 每个 `llm.call.promptHash` 在 trace 内出现次数 | ≤ 1 | 已完成的模型调用没被重放（比「promptChars 等长」严格，v5.16 口径） |
| 6 | `run.end.terminatedBy`（ok 档） | `completed` | 正常收尾 |
| 7 | failSilent：`count(tool.call{tool:'reserve-stock'})` + `guard.block{rule:'quality-gate:duplicate-fulfillment'}` + `terminatedBy` | 2 + 存在 + `completed` | 状态真的丢了：同一单锁了两次库存，流程还显示成功 |
| 8 | 用户事件计数（ok 档） | **22 ≤ 40** | 预算余量 18，别把余量吃在一个 loop 上 |

> 第 7 条是这一页的**正控制**：没有它，「reserve-stock 只出现 1 次」可以被「根本没执行过」满足。
> 任何「不重跑」的断言都必须配一条「重入真的发生过」的对照，否则断言是空的。

---

## 3. 候选 B：服装代工 —— 工艺报价 loop ↔ 车间排产 loop（**反向回边** + 回边处人审）★推荐

### 3.1 业务场景

- **行业与规模**：宁波服装代工厂，2 条产线，接品牌方小单快反；页面参数取「单批 300–2000 件、交期 15–30 天」（fixture 写死，不是行业统计）。
- **角色**：工艺工程师 **陈工**（管面料/染料/机台/报价）、排产主管 **周工**（管机台与交期）。两人**不是同一个人**，也不是同一个 loop 的 owner —— 这正是「跨 loop」的组织依据。
- **系统**：ERP（工艺卡、物料、染料批次）+ MES（机台占用、工单）。
- **为什么必须是两个 loop 且必须能反向**：工艺 loop 的产出（换染料缸、换机台）会改变排产可行性；排产 loop 的发现（色差超阈、机台被占、交期不够）只能由**工艺侧**解决。单向交接在这里必然卡死——这就是本页要教的东西。

### 3.2 两个 loop 的职责边界与终止条件

| | loop 1 `quote`（工艺报价） | loop 2 `schedule`（车间排产） |
|---|---|---|
| 职责 | 读订单规格 → 出工艺卡（面料/染料批次/机台/单价/交期） | 排机台 → 锁产能 → 冲突校验 → 领料 → 开工单 |
| 明确不做 | 不占机台、不领料、不下工单 | **不改工艺**（色差、交期都是工艺参数，改了就是另一个 loop 的事） |
| 终止条件（成功） | 工艺卡过三项约束：面料在册 / 机台产能可容纳 / `lead_time_days ≥ 工艺最短周期` | `work_order_id` 落库（`completed`） |
| 终止条件（失败） | 改 3 版仍不满足 → `aborted` + 交周工手工排 | 发现工艺与现实冲突 → **不自行改**，反向 `handoff` 回 loop 1；回边次数上限 = 2（超过即 `guard.block{rule:'loop-pingpong-exhausted'}`） |
| 自己的事件预算 | 第 1 轮 ≤ 9、第 2 轮 ≤ 5 | 第 1 轮 ≤ 8、第 2 轮 ≤ 8 |

> **回边必须有上限**，这是 B 唯一新增的设计约束（不是新增契约）：`attempt > 2` 时主动 `guard.block` 并 `error` 收尾。
> 没有上限的回边 = 没有终止条件，两个 loop 会互相踢到 40 事件预算耗尽（§3.10 的 mechanism 档就是把它演出来）。

### 3.3 交接点（谁把什么传给谁，双向）

**正向** `handoff{from:'quote', to:'schedule'}`，载荷 `ProcessCard`：

| 字段 | 类型 | 谁填 | 为什么要在信封里 |
|---|---|---|---|
| `quote_id` | string | loop 1 | 回边时 loop 2 指回同一张卡；两次正向交接靠它对齐 |
| `order_id` | string | ERP | 追溯 |
| `fabric` | 在册面料枚举 | loop 1 | 换料是回边的解之一 |
| `dye_lot` | string | loop 1 | 冲突源：同色号不同缸 → 色差 |
| `machine` | 机台枚举 | loop 1 | 冲突源：产能被占 |
| `unit_price_cny` | int | loop 1 | 改工艺会改报价，人审要看见 |
| `lead_time_days` | int | loop 1 | 冲突源：交期不足 |
| `attempt` | int | 双方 | 第几次交接（1 / 2），**只在 state 与 note 里，不进事件字段** |

**反向** `handoff{from:'schedule', to:'quote'}`，载荷 `ConflictTicket`：

| 字段 | 类型 | 谁填 | 用途 |
|---|---|---|---|
| `quote_id` | string | loop 2 | 指回哪张工艺卡 |
| `conflict_code` | `dye_lot_mismatch` \| `capacity_conflict` \| `lead_time_short` | loop 2 | 闭集，决定 loop 1 改什么 |
| `evidence` | `{delta_e?, machine_utilization?, short_days?}` | loop 2 | 人审要看的数字（色差 ΔE 0.8 / 机台占用 97% / 缺 4 天） |
| `attempt` | int | loop 2 | 第几次回边，用于判上限 |

### 3.4 打断点

- **位置**：**反向回边处** —— `schedule` 报冲突之后、`quote` 改工艺之前。这是本页与 A 最本质的差别：人不是站在「正向交接」的闸门上，而是站在**两个 loop 打起来的那条边上**。
- **触发条件**：任何一次反向回边都打断（回边本身就是「模型搞不定、需要人拍」的信号）。
- **输入形态**：
  - 冲突卡：`conflict_code` + 证据数字（ΔE / 机台占用率 / 缺交期天数）；
  - 两张可比工艺卡：当前卡 vs 换缸后卡（唯一差异高亮：`dye_lot` / `lead_time_days` / `unit_price_cny`）；
  - 一个 ≤200 字自由文本框 + 两个按钮（接受换缸 / 驳回交周工）。
  - 事件层：`hitl.ask{question}` + `hitl.answer{approved}`。驳回 = `approved=false` → loop 1 终止 `aborted`，不排产（宁可停下，也不带着色差风险开工）。

### 3.5 恢复点

```
state = {
  attempt: 1 | 2,
  quote_done: ['read-order', 'card-draft'],      // loop 1 已完成步骤
  card: ProcessCard,                              // 当前工艺卡（回边后是 v2）
  ops_done: ['capacity-lock'],                    // 副作用记账（排产侧）
  conflict: ConflictTicket | null,
  decision: 'approved' | 'rejected' | null,
  idem: { material_issue: key, work_order: key },
  ckpt: { done: string[], next: string }          // 机器可解析；自由文本摘要 = 不可恢复
}
```

- **从哪恢复**：`attempt=2` 的 `card-revise` 步骤（**不是** `read-order`，也不是 loop 起点）。
- **关键区分**（本页的核心教学点）：**重入点之前的步骤重复是错的，重入点之后的步骤重复是对的**。
  - `read-order` 重复 → 错：订单规格没变，重读就是重付代价；
  - `schedule-run` 重复 → 对：工艺改了，必须重排；
  - `capacity-lock` / `reserve-capacity` 重复 → 错：产能已经锁过，再锁一次就是占双份。
- **怎么证明**：四条断言，全部用现有事件（§3.10），其中两条是**成对**的：`schedule-run == 2`（正控制：重入真的发生了）对 `capacity-lock == 1`（副作用没重做）。

### 3.6 现有 16 页里最接近的是什么、为什么覆盖不了

| 现有页 | 它的拓扑 / 失效 | B 差在哪 |
|---|---|---|
| **页 11 `supervisor`**（框架） | `planner → researcher → writer`，`handoff` 由 `ctx.node` 包装按真实前驱发出（含 `researcher → researcher` 的自环），**没有任何一条边打回 `planner` 要求它重做**；fail = `no_termination_condition`（自环不收敛 → `steps-over-max`） | 它的回边是**自环**（同一个节点重入自己，且自环里不调模型），不是「A 交给 B、B 打回给 A 并决定 A 改什么」；三个阶段共享同一份 `Annotation` 状态与同一个终止条件。B 的两个 loop 各有自己的终止条件、预算与产出物（工艺卡 vs 工单），回边是**跨 loop 协商** |
| **页 4 `orchestrator-workers`**（框架） | 扇出 → 归并：`orchestrator → 3 个 worker → merger`，全部单向，`handoff.from` 按真实拓扑写 | 归并节点只汇总结果，不会**打回**给 worker 重做；也没有「冲突码」这种东西 —— 它演示「并行提速」，不演示「并行之后发现不可行」 |
| **页 15 `durable-run`** | 单图 3 节点固定边，进程打断后续跑 | 没有第二个 loop、没有人、没有回边；它的恢复点是「同一条链的下一步」，B 的恢复点是「回到另一个 loop 重做一张卡」 |

**B 的拓扑在库里不存在**：现有 `handoff` 全是 `上→下`（扇出/派发）或 `下→上`（交棒给归并，一次、不回）。
B 是唯一一条**下→上且触发重做**的边（`schedule → quote`），并且它带一个**冲突码**决定对端怎么改。
这是「集成与交互」里「交互」两个字唯一能落地的拓扑。

### 3.7 数据流图

```mermaid
flowchart LR
  subgraph QUO["loop 1 · quote（工艺报价）"]
    Q1["读订单规格 read-order"]
    Q2["出工艺卡 card-draft"]
    Q3["改工艺卡 card-revise（换缸 / 换机台）"]
  end
  subgraph SCH["loop 2 · schedule（车间排产）"]
    S1["排机台 schedule-run"]
    S2["锁产能 capacity-lock"]
    S3["冲突校验 conflict-check"]
    S4["领料 issue-material"]
    S5["开工单 work-order"]
  end
  H["工艺工程师 陈工（回边处裁决）"]
  Q1 -->|"order_id + 规格"| Q2
  Q2 -->|"handoff 工艺卡 attempt=1"| S1
  S1 --> S2
  S2 --> S3
  S3 -->|"无冲突"| S4
  S3 -->|"handoff 反向 + ConflictTicket"| H
  H -->|"hitl.answer approved=true"| Q3
  H -->|"approved=false：aborted 交周工"| X["不排产"]
  Q3 -->|"handoff 工艺卡 attempt=2"| S1
  S1 -->|"ops_done 命中：不再锁产能"| S4
  S4 --> S5
```

### 3.8 时序图

```mermaid
sequenceDiagram
  participant ENG as "工艺工程师 陈工"
  participant Q as "loop1 quote"
  participant S as "loop2 schedule"
  participant MES as "MES 机台"
  participant ERP as "ERP 物料"
  ENG->>Q: "订单规格 800 件 / 天丝 / 交期 21 天"
  Q->>Q: "step read-order + llm.call"
  Q->>Q: "step card-draft：工艺卡 attempt=1 dye_lot=A12"
  Q->>S: "handoff quote -> schedule"
  S->>S: "step schedule-run"
  S->>MES: "step capacity-lock + tool.call reserve-capacity"
  MES-->>S: "ok machine=M3"
  S->>ERP: "step conflict-check + tool.call check-dye-lot"
  ERP-->>S: "delta_e=0.8 超阈"
  S->>Q: "handoff schedule -> quote ConflictTicket dye_lot_mismatch"
  Q->>ENG: "hitl.ask 是否接受换缸 B07"
  ENG-->>Q: "hitl.answer approved=true"
  Q->>Q: "step card-revise：工艺卡 attempt=2 dye_lot=B07"
  Q->>S: "handoff quote -> schedule attempt=2"
  S->>S: "step schedule-run 重排（允许重复）"
  S->>ERP: "tool.call issue-material（不再 reserve-capacity）"
  S->>MES: "step work-order + tool.call open-work-order"
  S-->>ENG: "note marker：capacity-lock 未重跑"
```

### 3.9 契约改动清单

| 项 | 改动 | 说明 |
|---|---|---|
| 事件类型 | **0** | 反向交接复用 `handoff{from:'schedule', to:'quote'}` —— `from`/`to` 本来就是自由字符串，只是现有页从来没这么用过 |
| 必填字段 | **0** | `ConflictTicket` / `ProcessCard` 活在 state 与 note 里，不进事件字段（理由同 §2.9：无门守的字段是装饰） |
| 可选字段 | **0** | 同上 |
| 页面声明 | `agents: ['quote','schedule']`；`tools: ['reserve-capacity','check-dye-lot','issue-material','open-work-order']` | 门 1 的 `handoff-target-exists` 会同时校验**反向**那条边的 `to` —— 反向边不会因为方向特殊就绕过门 |
| state 字段 | 8 个（§3.5） | 页面内部 |
| 新增**设计约束**（非契约） | 回边上限 `attempt ≤ 2`；超限发 `guard.block{rule:'loop-pingpong-exhausted'}` | `guard.block.rule` 是自由字符串，零 schema 变更；这条是机制，不是新事件 |
| **门 1** | **不触碰** | 反向 `handoff` 的 `to` 必须出现在 `agents` 里 —— 既有断言直接生效 |
| **门 2** | 触碰：`.snap` **17 → 18** | 同上，单独提交 |
| **门 2b** | 触碰：**+1 页 2 档** | `fail` = mechanism（回边踢皮球撞预算）、`failSilent` = silent（重入重复副作用）；`fixtures 21 → 23` |
| **门 3** | 自动跟随 | 分母 16 → 17；手写页，无 framework chunk |
| **门 6** | 触碰：`docs=16/16 → 17/17` | front-matter 全套；`fails_when: [no_checkpoint_between_steps, no_termination_condition]`（2 条，≤3 合法）；`fail_kind: [silent, mechanism]` |
| **门 7** | **不触碰** | 0 新依赖 |
| 词表 | **0 条新增** | 见 §3.9.1 —— 两个标签都是现有 15 条，且**沿用了它们在现有页上已经绑定的 `fail_kind`** |

#### 3.9.1 词表复用的两个细节（这是 B 比 A 干净的地方）

- `no_checkpoint_between_steps` 在**页 1** 绑的是 `silent`（`guard.block{rule:'quality-gate:chapters-drift'}` + `completed`）。
  B 的 silent 档同构：回边重入时检查点只存自由文本 → 复原不出 `ops_done` → 重复执行副作用 → `completed` + `guard.block{rule:'quality-gate:reentrant-duplicate'}`。**同标签、同 kind，不制造一词两档。**
- `no_termination_condition` 在**页 5 / 6 / 11 / 12** 绑的是 `mechanism`（撞 `steps-over-max`）。
  B 的 mechanism 档同构：回边没有上限 → 两个 loop 互相踢 → `guard.block{rule:'steps-over-max'}` + `terminatedBy=error`。**同标签、同 kind。**
- 对照 A：它的 silent 面若复用 `non_resumable_state`（页 15 绑的是 `mechanism`），就会打破这个「一词一档」的现状 —— 词表本身不禁止，但会让同一个标签在库里指向两种收束，读的人要多想一层。这是 B 的一个小优势，不是决定性的。

### 3.10 验收判据

| # | 断言（事件类型 + 精确字段） | 期望 | 抓的是什么 |
|---|---|---|---|
| 1 | `count(step{name:'read-order'})` | 1 | 回边不回到 loop 起点，只回到 `card-revise` |
| 2 | `count(step{name:'card-draft'})` / `count(step{name:'card-revise'})` | 1 / 1 | 工艺卡恰好出了两版，没有静默重出第三版 |
| 3 | `count(step{name:'schedule-run'})` | **2** | **正控制**：重入真的发生了（若为 1，这条 trace 根本没回来过，下面几条断言全空） |
| 4 | `count(step{name:'capacity-lock'})` | **1** | 重入点之前的副作用没重做（与第 3 条成对，一 2 一 1 才是对的） |
| 5 | `count(tool.call{tool:'reserve-capacity'})` | 1 | 产能没被占双份 |
| 6 | `count(tool.call{tool:'issue-material'})` / `count(tool.call{tool:'open-work-order'})` | 1 / 1 | 打断点之后的动作各执行一次（不重复也不漏） |
| 7 | `count(handoff{from:'quote',to:'schedule'})` / `count(handoff{from:'schedule',to:'quote'})` | **2 / 1** | 拓扑形状可数：回边恰好一次、二次交接恰好一次 |
| 8 | `index(hitl.ask)` 位于上述两条 `handoff` 之间 | true | 人真的站在回边那条边上（不是事后通知） |
| 9 | 每个 `llm.call.promptHash` 出现次数 | ≤ 1 | 已完成的模型调用没被重放 |
| 10 | ok 档 `terminatedBy` / 用户事件计数 | `completed` / **29 ≤ 40** | 余量 11 |
| 11 | failSilent：`count(step{name:'capacity-lock'})` + `count(tool.call{tool:'reserve-capacity'})` + `guard.block{rule:'quality-gate:reentrant-duplicate'}` + `terminatedBy` | 2 + 2 + 存在 + `completed` | 状态真的丢了：产能锁了两份，工单照开，流程显示成功 |
| 12 | fail（mechanism）：`guard.block{rule:'steps-over-max'}` + `terminatedBy` | 存在 + `error` | 回边没有上限 → 两个 loop 互相踢到预算耗尽 |

**第 7 条为什么用「计数」而不是新增 `attempt` 字段**：`handoff` 的 `from`/`to` 已经是精确字段，
配上一个「计数 = 2 / 1」的期望，就能唯一确定拓扑形状；再加 `attempt` 只是在没有门读它的地方多一个字段（§2.9 的理由）。
**这也是本稿坚持不加 schema 的核心依据**：能数出来的东西，不要用新字段去描述。

---

## 4. 两个候选的对照

### 4.1 决策矩阵

| 维度 | A（售后判定↔履约） | B（工艺报价↔排产） |
|---|---|---|
| 拓扑 | 单向交接 + 交接点人审 | **双向交接（含一条从下往上的重做边）** |
| 库里是否已有同构拓扑 | 有（页 10 + 页 15 的组合） | **没有**（现有一切 `handoff` 都不触发对端重做） |
| mechanism 失效面 | 裁决不校验 → `checkpoint-failed` | 回边无上限 → 两边互相踢 → `steps-over-max` |
| silent 失效面 | 改判后重放旧信封 → 重复履约 | 重入丢 `ops_done` → 重复锁产能 |
| 契约面 | 0 类型 / 0 字段 / 0 词条 | **同样 0 / 0 / 0** |
| 门改动 | 2b +2 档、快照 +1、docs 17/17 | 同左 |
| ok 档用户事件 | **22 / 40**（余量 18） | **29 / 40**（余量 11） |
| 最坏档用户事件 | 26 / 40（余量 14） | 33 / 40（余量 7） |
| 实现复杂度 | 2 loop、1 条正向边、1 条反向边（库存不足时）、1 次人审 | 2 loop、2 条正向边（第 2 次）、1 条反向边、1 次人审、回边上限 |
| 教学增量 | 中：把两个已知零件接起来 | **高**：一个库里不存在、生产里很常见的拓扑 |
| C3b 风险 | 低 | 中（状态最多；余量 7 条事件，写歪就撞预算） |

### 4.2 两个候选共享的一条底层事实（顺带教）

**`maxSteps: 40` 是整条 trace 的预算，不分 loop。** 跨 loop 页面的第一个真实约束不是接口，是预算：
一个 loop 的空转会饿死另一个 loop。两页都在 `doc.md` 里显式写出这件事，并把
`spinRatio = handoff 次数 / max(1, llm.call 次数)`（catalog §9.2）渲染出来：

- B ok 档：3 次 handoff / 3 次调用 = **1.0**（健康）；
- B 踢皮球档（40 事件截断处）：**9 次 handoff / 5 次调用 = 1.8** —— 每花一次模型调用，状态机空转近两次。

### 4.3 共同要求：fail 档必须有正控制

「没重跑」是可被「根本没跑」满足的断言。所以两页的判据里都有一对反向断言：
**A** 是 `adjudicate == 1` 配 failSilent 档的 `reserve-stock == 2`；
**B** 是 `schedule-run == 2`（重入发生）配 `capacity-lock == 1`（副作用没重做）。
只写「== 1」不写「== 2 的那一档」的页面，门绿了也可能什么都没验到 —— 这类断言在评审里一律退回。

---

## 5. 推荐：B（服装代工 工艺报价 ↔ 排产），以及为什么现有 16 页覆盖不了

**结论**：选 B。

**理由（按权重排）**：

1. **拓扑新且在库里确实缺失。** 现有 16 页的 `handoff` 只有两种用法：向上派发（页 4 `orchestrator → worker`、页 11 `planner → researcher/writer`）与一次性交棒（页 4 的 `worker → merger`）。**没有任何一页存在「接收方判定不可行 → 打回发起方要求重做」的边**。B 的那条 `schedule → quote` 就是它，且带冲突码决定对端改什么 —— 这是「集成与交互」里「交互」的唯一落地形态。
2. **两种失效都是这个拓扑独有的，而且都能落在现有两档形状上。**
   - `no_termination_condition` + `mechanism`：回边没有上限，两个 loop 互相踢到 40 事件预算耗尽（`guard.block{rule:'steps-over-max'}`）。页 11 的 `no_termination_condition` 是**自环**不收敛，B 是**两个 loop 互相踢**——同样是预算耗尽，机理解释不同，配一起正好讲清「不收敛有两种」。
   - `no_checkpoint_between_steps` + `silent`：重入时丢 `ops_done` → 产能锁两遍、工单照开、`completed`。页 1 的同名标签是「步间只校验结构不校验内容」，B 是「重入点没记住已完成」——同一根因（步间没有可恢复的检查点）的另一个收束。
   - 两档合用 `{ok, fail, failSilent}` 三槽，registry 里**页 13 已有先例**（`fail` = model-flake、`failSilent` = silent），零新增机制。
3. **契约面为零，这是可维护性的硬道理。** 不加事件类型、不加字段、不加词条：反向交接复用 `handoff{from,to}`，人审复用 `hitl.ask/answer`，幂等与不重跑靠 `step.name` / `tool.call.tool` / `llm.call.promptHash` 的**计数**断言。每加一个字段就要改 `events.schema.json` → 门 1 必填字段表 → 可能改快照 → 三处同步；B 全都不需要。
4. **它把页 10 和页 15 没讲完的半句话讲完。** 页 10 教「人会疲劳」，页 15 教「检查点要可解析」，但两页都没有回答「两个 loop 之间交接时，人批完从哪里继续、哪些动作绝不能重做」。B 的 `capacity-lock == 1` 对 `schedule-run == 2` 就是这句话的机器证据。

**代价与我不确定的程度**：B 是 16 页里状态最复杂的一页，ok 档预算 29/40、最坏档 33/40，余量 7 条事件（这是按设计序列数出来的，E0→E1，**不是真跑出来的**；C3b 落地后以实跑为准）。如果要给这条余量买保险，可以把 `conflict-check` 的 `tool.call/result` 合并成一条 `note`，省 2 条 —— 但那会削弱「冲突来自一次真实校验」的说服力，我不建议。

---

## 6. C3b 的实施前置（本卡不做，列出来是为了让拍板时看见总代价）

1. **依赖**：C3a（本稿）+ C2a（消息域与 state 快照事件）。若 C2a 的 state 快照事件先落，本页按它的类型名接；本稿的验收判据**刻意不依赖** C2a 的任何类型名（只用 `step` / `tool.call` / `handoff` / `hitl.*` / `llm.call`）。
2. **新增文件**（1 页 4 文件，与现有页面同构）：
   - `src/scenarios/orchestration/loop-interop/scenario.ts`（两 loop + 回边上限；手写，`runtime: 'hand-written'`）
   - `src/scenarios/orchestration/loop-interop/fixtures.ts`（`ok` / `fail` / `failSilent` 三档）
   - `src/scenarios/orchestration/loop-interop/doc.md`（front-matter 全套 + 说明/何时失效/拓展阅读/成本四块）
3. **同步修改（每处都有门盯着）**：
   - `src/registry.ts` 加 1 条（门 3 分母、门 2 快照、门 6 分母都从它推出）；
   - `src/registry/fail-fixtures.json` 加 2 条标签映射（A12：`mechanism` 档必须有定位证据 `guard.block{rule}`；`silent` 档走 `quality-gate:*`）；
   - `tests/scenario-gates.test.ts` 的 `EXPECTED` 加 1 键 3 槽（**期望表键集合 == registry id 集合**是硬护栏，漏写直接红）；
   - `tests/__snapshots__/snapshot.test.ts.snap` 加 1 条（`SNAPSHOT_UPDATE=1` 单独提交、单独审）；
   - `docs/pattern-catalog.md` 加 1 行（**只能按门的条款改**：页号、事件类型、能力依赖、成本、doc 路径、`fails_when` 标签）；
   - `docs/acceptance-gates.md` §0.1 的盘点行（`docs=16/16 → 17/17`、`fixtures=21 → 23`、「测试基线」条数）。**本卡不动这两份文件。**
4. **不预写 registry**：本稿任何一行代码都没有预先落进 `src/registry.ts`（拍板前它必须还能跑出 16/16）。

---

## 7. 图表渲染校验（4 张图的实际校验记录）

校验方式：`@mermaid-js/mermaid-cli@11`（本地装，非仓库依赖），用系统 Chrome 渲染，
输入是**本文件的 markdown 本身**（把 4 个 ` ```mermaid ` 块逐个抽出来解析并出 SVG）：

```bash
# 一次性准备（只在 ~/.hermes 的 scratch 目录里，不进仓库、不进 package.json）
cd ~/.hermes/profiles/dt-aim/cache/scratch/mermaid && npm i @mermaid-js/mermaid-cli@11

# 把本文件里的 4 个 mermaid 块抽成 4 个 .mmd 再逐个渲染（-i 也可直接喂 .md）
PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome ./node_modules/.bin/mmdc -i <block>.mmd -o <block>.svg
```

实测结果写在 §7.1（命令与退出码见交付记录；四个 SVG 都出图即视为解析通过）。
说明：Mermaid 只保证**语法可解析**，不保证版面好看；版面（1920/2560/3840 宽下的可读性）属于 C3b 的验收，不在本稿。

### 7.1 结果（本卡实跑）

把本文件的 4 个 mermaid 块抽成 `block1..4.mmd` 逐个渲染（`@mermaid-js/mermaid-cli@11`，系统 Chrome）：

```
mermaid 块数: 4
block1 [flowchart LR] EXIT=0 svg=22543B     # §2.7 A 数据流
block2 [sequenceDiagram] EXIT=0 svg=30783B  # §2.8 A 时序
block3 [flowchart LR] EXIT=0 svg=26735B     # §3.7 B 数据流
block4 [sequenceDiagram] EXIT=0 svg=32235B  # §3.8 B 时序
```

- **4/4 解析通过**（`mmdc` 退出码全 0，四个 SVG 均非空）。SVG 产物在 scratch 目录（`~/.hermes/profiles/dt-aim/cache/scratch/mermaid/blocks/`），**不进仓库**。
- 遵守的绘图规范：节点标签与连线文本全部双引号包裹；节点对象名只用英文/数字/下划线（`Q1` `S3` `ENG`…）；两张数据流图分别 7 / 10 个节点，均用 `subgraph` 按 loop 分组；时序图用 `participant ... as "..."` 给出中文角色名。

### 7.2 「门未受影响」的证据（本卡只新增 1 个 docs 文件）

`pnpm verify`（worktree `wt/t_56271292`，node 22.23.1 = `.nvmrc`，`now=2026-11-11`）→ **EXIT=0**：

```
 Test Files  22 passed (22)
      Tests  428 passed (428)
门 6：16 页，词表 15 条，fixtures=21/21，sources=16/16（离线·未取网），相对链接 2 条 / 违规 0 条，
措辞=16 页/命中 0，framework=3/3（langgraph 1.7.2），docs=16/16，now=2026-11-11 → 绿
```

口径说明：这份文件在 `docs/design/`，**不在 `src/scenarios/**/doc.md` 的扫描集合里**，所以门 2 快照、
门 6 `docs=N/16`、门 2b `fixtures=` 的分母都不变（16 页 / 21 条 / 17 条快照）——「零回归」是结构性的，不是碰巧绿。
`git status` 在本卡提交前只有 `docs/design/loop-interop.md` 一个新增文件。

---

## 8. 风险与改判条件

| 风险 | 影响 | 缓解 | 改判条件 |
|---|---|---|---|
| B 的事件预算只剩 7 条余量 | C3b 加一句诊断 note 就可能撞 40，红在 `steps-under-max` | 预定序列已含 marker note；`conflict-check` 的 tool.call/result 可合并为 note（省 2） | 若 C3b 实跑 ok 档 > 36 事件，回退到 A（余量 18） |
| 两个 loop 的终止条件写不干净 | 页面变成「一个大 loop 套两个 if」，教学点消失 | 两个 loop 各有独立 `terminatedBy` 语义与预算表，写进 `doc.md` | 若实现时 loop 2 需要读 loop 1 的中间变量，说明边界划错了，回到本稿 §3.2 重划 |
| 反向 `handoff` 被误读成「重试」 | 学习者以为回边 = 重试 | 冲突码 + 「改的是什么」写进页面；`doc.md` 明写「回边不是重试，重试是同一个 loop 拿着同一份输入再试一次」 | 若 C3b 的 doc 写不出这条区分，改选 A |
| 人审位置被做成「事后通知」 | 打断点变成装饰 | 第 8 条位置断言（`hitl.ask` 必须在两条 handoff 之间） | 断言写不出来（事件流里位置不定）则改选 A |
| `fixtures=23` 与 catalog 声明标签数不一致 | 门 6 红 | 标签数在 `fail-fixtures.json` 与 catalog 两处必须相等（A11/A12 已有护栏） | — |

---

## 9. 口径与证据级别（别把本稿当成实测）

| 数字 | 来源 | 级别 |
|---|---|---|
| 事件计数（22 / 26 / 29 / 33 / 40） | 按本稿的事件序列逐条数 —— **序列逐条列在附录 A**，计数口径对齐 `src/runtime/schema.ts` 的 `steps-under-max` | **E0→E1**（模型推导，可逐条复核；不是运行输出） |
| `fixtures 21`、`docs 16/16`、快照 17 条 | 读 `docs/acceptance-gates.md` §0.1 与 `tests/scenario-gates.test.ts` 现状 | E1（文档现值，v5.19 行） |
| 现有页的拓扑描述（页 4/10/11/15） | 读 `src/scenarios/**/scenario.ts` 源码 + `doc.md` | **E3**（一手实现） |
| 「库里没有反向 handoff」 | `grep -rn "handoff" src/` → **21 处命中**（含注释/文案），其中 `type: 'handoff'` 的**发射点 3 处**：`orchestrator-workers/scenario.ts` 2 处 + `runtime/framework.ts` 的 `ctx.node` 包装 1 处（supervisor 走它）。三处逐条读过：方向只有「派发」与「交棒给归并/下游」，**无一条打回上游要求重做** | **E3**（源码全量） |
| 行业参数（800 SKU / 交期 21 天 / ΔE 0.8） | **页面 fixture 参数** | 页面设定，不是行业统计；页面文案不得写成「行业平均」 |

**本稿没有做的事**（别读成已做）：没有写任何 `src/**` 代码、没有跑真模型、没有跑 `pnpm verify` 之外的门、
没有改 `docs/pattern-catalog.md` / `docs/acceptance-gates.md`、没有把 C3b 的页面写进 registry。

---

## 附录 A · 事件序列（§2.10 / §3.10 的计数就是数这张表）

**计数口径**（照 `src/runtime/schema.ts` 的 `steps-under-max`）：`run.end` 不计；
`note{text:'error:…'}` 不计；紧贴它的 `guard.block{rule:'steps-over-max'}` 不计；其余逐条计。
下表的 `→ **N**` 是「计入步数的那 N 条」，`events=` 是含 `run.end` 的总条数。

### A ok（`events=23`，`counted=22`，余量 18）

`run.start` · `step:intake` · `llm.call` · `llm.result` · `tool.call:lookup-order` · `tool.result` ·
`step:adjudicate` · `llm.call` · `llm.result` · `handoff:adjudicate→fulfill` · `hitl.ask:amount>500` ·
`hitl.answer:approved` · `step:reserve` · `tool.call:reserve-stock` · `tool.result` · `step:fulfill` ·
`tool.call:create-fulfillment` · `tool.result` · `step:notify` · `llm.call` · `llm.result` · `note:marker`
→ **22**

### A failSilent（`events=27`，`counted=26`，余量 14）

同 ok 序列到 `tool.result{reserve-stock}`（16 条），然后：
`step:fulfill` · `tool.call:reserve-stock` · `tool.result` · `step:fulfill` · `tool.call:create-fulfillment` ·
`tool.result` · `step:notify` · `llm.call` · `llm.result` · `note:marker` ·
`guard.block{quality-gate:duplicate-fulfillment}` → **26**
（重复的是 `reserve-stock`：`== 2`。`create-fulfillment` 两档都是 1 —— 它发生在打断点之后，本来就没做过。）

### B ok（`events=30`，`counted=29`，余量 11）

`run.start` · `step:read-order` · `llm.call` · `llm.result` · `step:card-draft` · `llm.call` · `llm.result` ·
`handoff:quote→schedule#1` · `step:schedule-run` · `step:capacity-lock` · `tool.call:reserve-capacity` ·
`tool.result` · `step:conflict-check` · `tool.call:check-dye-lot` · `tool.result` ·
`handoff:schedule→quote` · `hitl.ask:dye-lot` · `hitl.answer:approved` · `step:card-revise` · `llm.call` ·
`llm.result` · `handoff:quote→schedule#2` · `step:schedule-run` · `tool.call:issue-material` · `tool.result` ·
`step:work-order` · `tool.call:open-work-order` · `tool.result` · `note:marker` → **29**

`#1` / `#2` 是**同一个 `from`/`to` 对的第 1 / 第 2 次出现**（不是事件字段，只是本文档的标注方式）；
判据靠计数（`quote→schedule == 2`、`schedule→quote == 1`），不靠这个标注。

### B failSilent（`events=34`，`counted=33`，余量 7）

同 ok 序列到 `handoff:quote→schedule#2`（22 条），然后重入时**多跑了一次副作用**：
`step:capacity-lock` · `tool.call:reserve-capacity` · `tool.result`，再回到
`step:schedule-run` … `note:marker` · `guard.block{quality-gate:reentrant-duplicate}` → **33**

### B 踢皮球档（mechanism，`counted` 恰好 40）

每轮 8 条：`step:card-draft|card-revise` · `llm.call` · `llm.result` · `handoff:quote→schedule` ·
`step:conflict-check` · `tool.call:check-dye-lot` · `tool.result` · `handoff:schedule→quote`。
5 轮 = 40 条用户事件，第 41 条 `emit` 时撞上限 → runtime 追加 `guard.block{steps-over-max}` +
`note{error: steps-over-max:40}` + `run.end`。计数恰为 40（**不越界**，所以 `steps-under-max` 不红，
红的是本页自己的 fail 证据）。该档 `spinRatio = 9 handoff / 5 llm.call = 1.8`（ok 档 3 / 3 = 1.0）。