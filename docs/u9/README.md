# U9 设计卡：`model-flake` 的证据形态（同输入对照 + 判别器闭集）

> 状态：**设计完成，A13 已签进 `docs/acceptance-gates.md` §6.0.1 并已实现（`f453e1c`）**。
>
> ⚠️ **本文档是 2026-11-08 之前的设计快照**（E3 断言按当时的 `core.ts` 写）。其中「步数上限耗尽在事件流里是
> `note{contains:'steps-over-max'}`、**不是** `guard.block`」与「`schema:budget-exhaustion-typed` ❌ 未实现」两类断言
> **已被 `19d01ad` 推翻**（§0.1 表第 31 行、§6.2 :212–214、§9 第 7 条）。判据现以 `docs/acceptance-gates.md` §1.1 为准：
> 上限路径直接 `events.push({type:'guard.block', rule:'steps-over-max'})`，门 1 对应断言已 ✅。下文相关段落保留原文作历史留档，**不要据此写新页面**。
> 另：U11（`promptHash`）已由 `781cf3f` 关闭、U12（页 6 第二标签）已由 `f453e1c` 关闭、U13（页 13 silent 侧）已由 `95324d5` 关闭。
> 本卡不改 `src/**` `scripts/**` `tests/**`，不改 `acceptance-gates.md` / `pattern-catalog.md` / `src/registry/fail-fixtures.json`。
> 产物：本文件 + [`probe.mjs`](./probe.mjs)（可跑探针）+ [`registry-proposal.json`](./registry-proposal.json)（增量样例）。

---

## 0. 结论

**一句话**：`model-flake` 的证据形态 = **同一页两档 fixture（`fixture` + `also`）各跑一次**，门断言四件事——① 两档都跑到；② 两档**同输入**（`llm.call.promptChars` 公共前缀 ≥ 1）；③ 差异落在**判别器闭集**内且 **恰好等于**条目声明的 `diverges`；④ 声明里至少一个**结构**判别器。零 schema 变更、零 runner 契约变更、trace 键不扩。

**选定方案 A（双档对照 + `diverges` 声明）**，否决 B（单档多 trace，改 runner 契约）、C（散文/`note` 声明）、D（门自动把同页所有 `fail*` 档两两配对）。

**三组验收对照**（`node docs/u9/probe.mjs`，EXIT=0，原始输出见 §12）：

```
① pair 两档结局相同 → 拒 [fixture.pair-identical] D=∅
② 有差异但未在条目里声明 → 拒 [fixture.flake-pair]
③ 差异与声明一致 → 过 [ok] D=[event-count:guard.block,event-count:step,guard.block.rule,outputChars,terminatedBy]
```

**三个新缺口**（本卡发现，见 §10）：U11 `llm.call` 没有内容标识（同输入只到"等长"）；U12 页 6 的 `mechanism` 侧**没有标签**（catalog §1 只列 1 个标签，而 §9.1 要求两个 fail_kind，A11 又要求每档至少一条标签）；U13 页 13 的 `model-flake` 形态表达不了"相关采样导致的一致假信心"（那是 `silent`）。

### 0.1 证据等级（团队规约 `evidence-first`）

| 断言 | 等级 | 证据 |
|---|---|---|
| `Fixture` 接口只有 `llm` / `simulatedLatencyMs` 两个被运行时消费的字段 | **E3** | `src/runtime/mock.ts:6–12`、`:45` |
| 门 6 只按 `entry.fixture` 取 trace、只从 `entry.fixture` 收集要跑的档 | **E3** | `scripts/lib/fail-fixtures.mjs:371`、`:449`、`:452` |
| ~~步数上限耗尽在事件流里是 `note{contains:'steps-over-max'}`，**不是** `guard.block`~~ **【已过时，见 `acceptance-gates.md` §1.1 与 `19d01ad`】** | **E3（历史）** | `src/runtime/core.ts:58–60`（到上限即抛，不 emit）+ `:96–98`（catch 收成 `note{text:'error: …'}`）+ `docs/acceptance-gates.md:46`（`schema:budget-exhaustion-typed` ❌ 未实现）+ `src/registry/fail-fixtures.json:24`（supervisor 同款证据，门 6 今天绿） |
| `JSON.parse` 的 SyntaxError 原文不含 `json-parse-failed`，该串只能由页面自己具名包装 | **E3** | `src/runtime/core.ts:96–98`（只发 `note{text:'error: ' + 原 message}`）；`fail-fixtures.mjs:74–79`（`hasLocator` 接受 `note{contains}`） |
| 门脚本路径上两次运行的 `runId` 恒为 1 | **E3** | `scripts/verify-docs.mjs:494`（`runPageFixture` 不传 runId）+ `src/runtime/core.ts:53`（`opts.runId ?? 1`） |
| 浏览器路径上 `runId` 自增 | **E3** | `src/runtime/runner.ts:14`、`:36–37` |
| 门 5 今天的等值断言在 `tests/gates.test.ts:30/39/46`，快照门 0 个 | **E3** | 该文件 + `acceptance-gates.md` §0.1「门 2 快照 **0**」 |
| 判别器闭集 + 同输入判据可以判动三组对照，且判据非空转 | **E2** | `probe.mjs` 六组红绿对照 + `--mutate` 反证（EXIT=1） |
| 页 6/7/13 的判别器落点 | **E0** | 三页尚未实现（仓内只有页 1、11），落点按设计预期给，实现时以探针实跑为准 |
| 页 6 的 mechanism 标签缺口 | **E3** | `pattern-catalog.md` §1 行 6（1 个标签）+ §9.1（2 个 fail_kind）+ `fail-fixtures.mjs:229–346`（对称覆盖 + 互斥） |

---

## 1. 抖动的可判别定义

### 1.1 定义

mock 阶段没有真模型，"抖动"只能是**受控对照实验**：

> 同一页上的两条 trace A、B 构成**同输入抖动的可判别对照**，当且仅当同时满足：
> **(1) 同页同代码** —— A、B 的 pageId 相同（一个 pageId 对应唯一一份 `scenario.ts` + 一份 `doc.md`，见 `src/registry.ts` 的静态收集）；
> **(2) 只换了模型行为** —— 两档 fixture 只在 `Fixture.llm` 的行为上不同；
> **(3) 同输入可判** —— 两条 trace 的 `llm.call.promptChars` 序列公共前缀长度 ≥ 1（逐项相等）。

**判据 1.1（同页同代码）**：两条 trace 必须来自同一个 pageId。跨页比较不算对照——两页的 `scenario.ts` 不同，差异无法归因到模型。
**判据 1.2（只换模型行为）**：`Fixture` 被运行时消费的字段只有 `llm` 与 `simulatedLatencyMs`（`src/runtime/mock.ts:6–12`）；`simulatedLatencyMs` 只发一条 `note`（`:45`），而 `note` 系不是判别器（§2.3），所以它**单靠自己造不出"结局不同"**。这一条不是靠作者自觉，是接口形状决定的。
**判据 1.3（同输入可判）**：见 §3。

### 1.2 什么不是抖动（反例，写死，防再犯）

| 形态 | 为什么不是 | 会被谁判红 |
|---|---|---|
| 同一 fixture 跑两次结果不同 | "随机"不是可复现证据；门 5 的等值断言就是用来钉死它的 | 门 5（`determinism:*`，见 §4） |
| 两档只是 `note` 文案不同 | 文本是最廉价的差异空间（§2.3） | A13 `fixture.pair-identical` |
| 两档只是 `simulatedLatencyMs` 不同 | 只落一条 `note`，不是行为差异 | A13 `fixture.pair-identical` |
| 两档只是 `outputChars` 多一个字 | 语义可能零变化 | A13 `fixture.pair-weak` |
| 两档首问 prompt 长度就不同 | 不是同输入，差异可能来自任务本身 | A13 `fixture.pair-input` |

**边界（必须写在门里而不是嘴上）**：A13 证明的是"**输入相同 + 模型行为不同 ⇒ 可观测结局不同**"。它**不证明**"真实模型在同输入下也会抖"——mock 档能做的到此为止（catalog §5 已把"只有真模型才看得出差别"的模式排除在 mock 档之外）。要真模型结论，等 proxy 档。

---

## 2. 判别器闭集

### 2.1 闭集

判别器 = **两条 trace 之间可以合法地"不同"的那几件事**。闭集取值全部落在 `src/runtime/events.schema.json` 的现有字段与事件计数上（硬约束 2）：

| id | 取值 | 来源字段 | 角色 |
|---|---|---|---|
| `terminatedBy` | `completed` / `timeout` / `error` / `aborted` | `run.end.terminatedBy`（同 `trace.terminatedBy`） | 结构（强） |
| `event-count:<type>` | 非负整数 | 事件类型计数 | 结构（强） |
| `guard.block.rule` | 字符串**集合**（去重、排序） | `guard.block.rule`，仅计 `isStr` 非空的 | 结构（强） |
| `outputChars` | 整数（Σ） | `llm.result.outputChars` 求和 | **辅助**（不得单独声明） |

`event-count` 的 `<type>` 闭集（**只数结构事件**）：
`step` `llm.call` `llm.result` `tool.call` `tool.result` `handoff` `memory.write` `memory.read` `hitl.ask` `hitl.answer` `guard.block`。

**排除**：`note`（见 §2.3）、`run.start` / `run.end`（每份合法 trace 各 1 条，差异只意味着 trace 被截断/损坏，不是行为差异）。

### 2.2 逐个说清"能被什么伪造"

| 判别器 | 伪造形态 | 为什么仍然收 | 门靠什么兜住 |
|---|---|---|---|
| `terminatedBy` | 场景里 `if (out.length > 80) throw` —— 把"模型行为"降级成"长度阈值" | 两档跑同一份 `scenario.ts`，分支只能由 `llm` 的返回值触发；这条阈值分支本身就是"模式对模型输出的依赖" | 差异必须**恰好等于**声明（`fixture.pair-undeclared`），作者必须把这条差异写出来，藏着不算 |
| `event-count:<type>` | 多 `emit` 一条 `step` 就能造差 | 结构事件的次数是**控制流**的可观测投影（循环圈数、重试次数、采样次数），这正是 flake 要教的东西 | 同上的"恰好等于"；且 `guard.block` 计数与 rule 集合互校 |
| `guard.block.rule` | 场景 `emit guard.block{rule:'任意文案'}` 只为凑差异 | rule 是场景代码里**真在比**的判据（门 6 的文案纪律：文案列的枚举必须是代码真在比的） | A12 已把 rule 匹配改 fail-closed（`isStr` + 精确相等），空壳不成立；rule 的语义仍靠人审——记为残余风险（§11） |
| `outputChars` | mock 多返回一个字符 | 它确实证明"模型输出变了" | **不得单独声明**：至少还要一条结构判别器（`fixture.pair-weak`） |

### 2.3 为什么禁 `note.text`（以及 `event-count:note` 与整条 trace 深比较）

1. **文本是最大的差异空间，信息量最低**。改一个字即"不同"，成本零；A9 已经证明"真表任一文案改一字 → 必红"，A13 面对的是它的镜像：**改一字就能造绿**。
2. **`note` 是一个混用通道**。同一个 `type` 里装着 `fallback:used`（`mock.ts:15`/`:35`）、`simulated-latency=…`（`:45`）、runtime 的 `error:` 前缀句（`schema.ts` 计数时专门排除它）、以及页面自己的教学 marker。**计数差可能来自诊断而不是行为**——`simulatedLatencyMs` 一开就能让 `event-count:note` 差 1。
3. **与 A6/A12 的立场一致，但方向相反**。A6/A12 允许 `note{contains}` 当**定位证据**，前提是"文本必须指向某个具体机制"（`contains` 必填）；A13 要的是**差分证据**，而差分证据的强度 = 差异空间被无意义占据的难度。文本空间最廉价，所以出局。
   **注意区分**：`note{contains}` **仍可作单档证据**（A3 白名单内），只是**不能当差分判别器**。页 7 草案（§6.2）就是用 note 作单档证据、用结构判别器作差分证据的例子。
4. **整条 trace 深比较**：两条路径强度都不对——
   - 浏览器宿主上 `runId` 是自增序号（`runner.ts:14`、`:36–37`），两次运行必然不同 → 深比较**恒假差异**；
   - 门脚本路径上 `runPageFixture` 不传 `runId`（`verify-docs.mjs:494` + `core.ts:53` 缺省 1），深比较等价于"把 `note.text` 也算进差异"。
   前者的差异永远成立（等于没判据），后者是廉价差异。所以闭集必须**显式枚举**，不许用"深比较不等"。

---

## 3. 同输入判据

### 3.1 机器可判的形式

```
sameInput(A, B) ⇔ lcp(promptChars(A), promptChars(B)) ≥ 1
  promptChars(t) = [e.promptChars for e in t.events if e.type === 'llm.call']
  lcp = 逐项严格相等的公共前缀长度
```

**判据 3.1**：公共前缀 ≥ 1（第一问的 `promptChars` 逐项相等）。不成立即 `fixture.pair-input`。
**判据 3.2**：不得要求"整条序列相等"（见 3.2）。公共前缀之后的差异是**分歧的下游后果**，允许存在。

### 3.2 为什么不是"整条 promptChars 序列相等"

模型输出会回流到下一个 prompt——chaining 把上一步输出当输入，ReAct 把工具结果塞进下一问，self-consistency 按采样序号递增。一旦行为不同，后续 prompt 长度**天然**不同。"要求全程相等"等于"要求差异不发生"，判据自相矛盾（页 13 的早停形态甚至会让两条序列长度不同）。

所以判据的准确含义是：**在分歧点之前，两档拿到的是同一份输入**。它挡的是"换个任务输入冒充抖动"，不是"下游不许有差异"。

### 3.3 什么情况下会假绿（四条，全部写进门后的已知局限）

| # | 假绿形态 | 为什么现在识别不了 | 处置 |
|---|---|---|---|
| G1 | **等长异文**：两档的 prompt 内容不同但长度相同 | `llm.call` 没有内容字段（`events.schema.json`：只有 `model` / `promptChars`） | 登记 **U11**（需加 `promptHash`，契约变更，PM 签）；A13 先用长度判据挡住"首问就不同"的粗糙造假 |
| G2 | **单次调用页**：LCP=1 且两边都只调 1 次 → 判据退化为"首问同长" | 同上 | 这正是 §2 规定 `outputChars` 不得单独声明的原因：单调用页必须把差异落到 `terminatedBy` / `guard.block.rule` / 计数上 |
| G3 | **prompt 由模型输出参数化**（ReAct 的工具参数）：args 内容不可比 | `tool.call.argsShape` 只有 key 集合，不含取值 | 残余风险（§11）；若 U11 立项，一并考虑 `argsHash` |
| G4 | **同长重排**：词表/模板相同、顺序不同 | 长度相同 | 同 G1，归 U11 |

**判据 3.3**：G1–G4 不许在文档里写成"已解决"。A13 的措辞必须是"同输入**可判**"，不是"输入完全相同"。

---

## 4. 与门 5 的相容性

### 4.1 两个量词，不重叠（这是论证的全部）

- **门 5** 断言的是：**同一 fixture** × **两次运行** → 等值（seed/now 注入后）。今天的载体：`tests/gates.test.ts:30`（同 seed 相等/跨 seed 不等）、`:39`（干净代码不因 now/seed 变化）、`:46`（ok 档不许以 `error` 收尾）；快照门 0 个（`acceptance-gates.md` §0.1）。
- **A13** 断言的是：**两个不同 fixture**（`fixture` / `also`）× **各一次运行** → 差异恰好等于声明。

A13 **从不比较同一 fixture 的两次运行**，门 5 的等值断言在 A13 的路径上根本没被触发；门 5 的用例不读 `also`/`diverges`，也不受影响。**两者唯一的共同前提是 seed/now 注入**：两档必须共享同一个 seed/now——门脚本路径天然共享（`runPageFixture` 不传 `now`/`seed`，`core.ts:55–56` 走 `DEFAULT_NOW` / `DEFAULT_SEED`）。若两档 seed 不同，差异里就混进 seed 敏感性，那不是抖动。

### 4.2 若把 pair 实现成"同一 fixture 随机两次"

| 随机源 | 哪条断言会红 |
|---|---|
| 被遮蔽的 `Math.random` / `Date` | 要造差异必须跨 seed 跑 → 违反 `determinism:ok-fixture-stable`（干净代码不因 now/seed 变化）的同义前提；页面的 ok 档一旦依赖 seed，`determinism:no-error-exit` 会**间歇**红（偶尔不以 completed 收尾——最坏的 flake red，会直接进 `failure_limit=1` 的停手流程） |
| 未被遮蔽的源（`crypto.getRandomValues`、`performance.timeOrigin`） | **没有任何断言会红**。`acceptance-gates.md` §5 已把这列进"不覆盖"残余风险；`crypto` 只在差分测试里"偶尔红但非确定性"。这种情况下的"红"不靠门担保、靠运气 → 违反 §6.0.1 A4「门侧实跑」的可复现前提 |

**结论（判据 4.1）**：门 5 单独**不足以**封死"同一 fixture 随机两次"——今天 `determinism:ok-fixture-stable` 写在 inline code 上，不覆盖页面 fixture。这正是 A13 必须自己把这条路封死的原因：**用"同输入"判据 + "两档不同 fixture" 语义，把"随机"排除在证据形态之外**，而不是指望门 5 兜。写 KPI 时也不许说"A13 是门 5 的补充"——它们是两条独立的门。

---

## 5. 与 A11 / A12 / U10 的接口

### 5.1 绑定（判据 5.1）

- `entry.fixture` = **主档**：标签的 `evidence[]` 只在这条 trace 上取证（沿用 `checkEvidence:371`）。
- `entry.also` = **对照档**：不参与任何 `evidence[]` 判定，只参与 A13 的差分判定。
- `also` 必须匹配 `/^fail[A-Za-z0-9]*$/` 且 ≠ `fixture`（A11 的同一条档名闭集），且必须是该页 `fixtures.ts` 的导出（跑不起来 → 现有 `fixture.run-failed`）。

### 5.2 `checkEvidence` 的键**不扩**（判据 5.2）

键仍是 `(pageId, fixture)` 两级。改动只有一处：`verifyFailFixtures` 收集"要跑的档"时（`fail-fixtures.mjs:449` 的 `tones`）把 `entry.also` 也算进去。**键语义、`run-failed` 粒度、A7/A7.1 的 `fixtures=ran/expected` 口径全部不变**（计数按**标签**计，`also` 档不是标签）。

### 5.3 A11 对称覆盖仍成立（判据 5.3）

`also` **不产生**标签覆盖。A11 问的是"这一档有没有**标签**演示它"，`also` 是被比对的对象，不是被演示的标签。若允许 `also` 算覆盖，一个 `mechanism` 标签 + 一个 `also` 档就能让 `model-flake` 变成"covered"——这正是 H2 要治的"第二档顺带跑了"。

由此推出一个**系统性后果**（本卡发现，见 §10 U12）：`checkKinds` 明确禁止一条证据同时是 `silent` 与 `mechanism`/`model-flake`（互斥，`fail-fixtures.mjs:269–278`），而 A11 要求每个 `fail_kind` 至少一条标签归属 → **fail_kind 多值的页必须 ≥2 个标签**。catalog §1/§2 每页只列 1 个标签，所以页 1 / 5 / 6 / 12 都缺第二个标签。页 6 归本卡，页 1/5/12 归 batch-1（不碰）。

### 5.4 A5 / A12 与 A13 的分工（判据 5.4）

| 规则 | 管谁 | A13 之后怎样 |
|---|---|---|
| A5 | `mechanism` / `model-flake` ⇒ 被标签绑定的那条 trace `terminatedBy ≠ completed` | **不变**；仍只看主档。`also` 档不做 A5 断言——否则对照档必须也崩，pair 退化成"两次同样的崩" |
| A12 | `mechanism` ⇒ 定位证据（`guard.block{rule}` / `note{contains}`） | **不变**；A13 只加在含 `model-flake` 的条目上 |
| A13 | `model-flake` ⇒ 对照证据 | 新增；且 pair 字段**只准**出现在含 `model-flake` 的条目（`fixture.flake-pair`），不给 `mechanism` 借 pair 免掉 `hasLocator` 的后门 |
| U10 | `fixtures.ts` 的 `expect` 字段 = 死规格源 | **不变**；pair 字段也不许塞进 `expect` |

### 5.5 停机条件（判据 5.5）

**造不出 pair 的页不能标 `model-flake`**，必须改判：机制性失效 → `mechanism`（要 locator）；跑通但做错 → `silent`（要 `quality-gate:*`）。没有"用一句 `why` 说明为什么这页特殊"的出口——那就是 A6 之前的病。

---

## 6. 页 6 / 7 / 13 的三份草案

三页的**形态**必须不同（卡的要求），下面是三份互不重复的对照设计。注意：三页目前都还没写（仓内只有页 1、11），所以这一节是 **E0 设计**，实现时以探针实跑的实际差异集合为准。

### 6.1 页 6 · ReAct（`model-flake` + `mechanism`）—— 工具选择抖动

| 项 | 内容 |
|---|---|
| 页面机制 | 一个问题；模型决定调哪个工具；工具结果**是否可核验**（`argsShape` 是否含 `source`）决定循环能否收尾 |
| 旋钮 | `Fixture.llm` 对同一个"选工具"prompt 返回不同工具：`lookup` vs `calculator` |
| 主档 `fail`（标签绑它） | 选 `calculator` → 结果没有来源字段 → 场景 `emit guard.block{rule:'unverifiable-tool-result'}` → `terminatedBy=error` |
| 对照档 `failToolFlip` | 选 `lookup` → 结果可核验 → 循环收尾 → `terminatedBy=completed` |
| 期望差异落在 | `terminatedBy`（强）+ `guard.block.rule`（强）+ `event-count:step`（循环少一圈）+ `outputChars`（辅助） |
| ok 态 | 选对工具、一次收尾 → `completed` + 本页 marker |
| 证据形态 | 主档：`terminatedBy ≠ completed` + `guard.block{rule:'unverifiable-tool-result'}`；差分：pair 声明 |

**第二个标签（`mechanism` 侧，见 U12）**：`no_termination_condition`（复用 §3 词表，不新增条目）——同一 `scenario.ts`，`failLoop` 档：模型每次都选不返回 `source` 的工具 → 场景没有收敛判据 → 撞预算 → `core.ts:58–60` 抛 `steps-over-max:<limit>`，被 `:96–98` 的 catch 收成 `note{text:'error: steps-over-max:40'}` → `terminatedBy=error`。

**证据形态按今天的事件流写**：`terminatedBy ≠ completed` + `note{contains:'steps-over-max'}`——与仓内既有 supervisor 条目（`fail-fixtures.json:24`）同款，A12 的 `hasLocator` 明确接受 `note{contains}`（`fail-fixtures.mjs:74–79`）。**不得写成 `guard.block{rule:'steps-over-max'}`**：这条 emit 今天不存在（`acceptance-gates.md:46` 的 `schema:budget-exhaustion-typed` 仍是 ❌ 未实现，§1.1 把「`core.ts` 抛错前 emit 一条」列为待做成本），而且到达上限之后任何 emit 都会再次抛（`core.ts:58–60`），所以它今天也造不出来——照 `guard.block` 写会让 mechanism 侧首写即红（`fixture.no-evidence`）。§1.1 落地后**可以**升级成 `guard.block{rule:'steps-over-max'}`；届时 note 证据仍然成立（抛错路径不变），所以今天写 note 是前向兼容的下限，不是临时妥协。

**教学价值**：同一页同时演示"模型这次选错了（flake）"与"模式本身没有收敛判据（mechanism）"，正是 catalog §8 要求区分的那条线。该条目**不带** `also`/`diverges`（A13.1 的另一半：非 model-flake 条目不得有 pair 字段）。

### 6.2 页 7 · 结构化输出（`model-flake`）—— 格式漂移的**两个落点**

| 项 | 内容 |
|---|---|
| 页面机制 | 调一次模型 → `JSON.parse` → 字段校验 → 使用；**没有**校验/重试（标签 `no_schema_retry` 说的就是这个） |
| 旋钮 | 同一次调用，模型遵守格式的程度不同 |
| 主档 `fail`（标签绑它） | 输出带 ` ```json ` 围栏 → `JSON.parse` 抛错 → `terminatedBy=error`，**没有** `guard.block` |
| 对照档 `failDrift` | 输出可解析但键名漂移（`Title` / `steps` 首字母大写）→ 字段校验 `emit guard.block{rule:'schema-mismatch'}` → `terminatedBy=error` |
| 期望差异落在 | `guard.block.rule`（强）+ `event-count:guard.block`（强）+ `outputChars`（辅助） |
| ok 态 | 干净 JSON（键名全小写）→ 校验通过 → `completed` + marker |
| 证据形态 | 主档：`terminatedBy ≠ completed` + `note{contains:'json-parse-failed'}`（**note 可作单档证据**，见 §2.3 的区分），但**前提是 `scenario.ts` 把 parse 错误具名包装**：运行时 catch 只发 `note{text:'error: ' + 原 message}`（`core.ts:96–98`），`JSON.parse` 的 SyntaxError 原文（`Unexpected token …`）不含该串，不包装就是 `fixture.no-evidence`。写法：`try { JSON.parse(raw) } catch (e) { throw new Error('json-parse-failed: ' + (e as Error).message) }`（或先 `emit note{text:'json-parse-failed: …'}` 再抛） |

**为什么这一页是第三种形态**：两条 trace 的 `terminatedBy` **相同**（都是 `error`），差异只在"坏在哪一层"（语法层 vs 语义层）。它是 A13 必须存在的理由之一：**如果判据只看 `terminatedBy`，这组合法对照会被误拒**。教学上也更狠——同一份"格式漂移"，一次没人接住（parse 前就炸），一次被字段校验接住（语义层），说明"只做 `JSON.parse` 不算校验"，而"盲目重试"只会换一种漂法。

### 6.3 页 13 · self-consistency（`model-flake`）—— 投票分裂的抖动

| 项 | 内容 |
|---|---|
| 页面机制 | 同一问题采样多次，投票；前两票一致则早停，否则继续采到 3 票 |
| 旋钮 | 各次采样的答案是否互相独立（`Fixture.llm` 按 prompt 里的采样序号返回不同答案） |
| 主档 `fail`（标签绑它） | 三票 2:1 分裂 → `emit guard.block{rule:'vote-disagreement'}` → `terminatedBy=error` |
| 对照档 `failUnanimous` | 前两票一致 → 早停（2 次采样）→ `terminatedBy=completed` |
| 期望差异落在 | `terminatedBy`（强）+ `event-count:llm.call`（3 次 vs 2 次，早停）+ `guard.block.rule`（强）+ `outputChars`（辅助） |
| ok 态 | 三票一致、投票收敛 → `completed` + marker |
| 证据形态 | 主档：`terminatedBy ≠ completed` + `guard.block{rule:'vote-disagreement'}`；差分：pair 声明 |

**工程约束（写进页 13 的实现卡）**：采样多样性**不能**用 fixture 闭包里的计数器实现——fixture 导出对象在 worker 里跨 run 复用，计数器会让"同一 fixture 两次运行"不同 → 直接红门 5。只能按 prompt 内容决定返回（采样序号由 `scenario.ts` 写进 prompt，属于合法输入的一部分，两档共用同一份 `scenario.ts`）。

---

## 7. 候选方案对比

| 方案 | 改动面 | 收益 | 结论 |
|---|---|---|---|
| **A 双档对照 + `diverges` 声明** | `fail-fixtures.mjs` 约 +75 行（估算）（形状校验 +25 / `tones` +2 / `checkFlakePairs` +45 / 接线 +5）；`tests/` +5 条；registry 3 页 × 2 字段；页面 3 页 × 约 50 行 | 零 schema 变更；复用 `(pageId, fixture)` 键；A7/A11 计数口径不变；差异**恰好等于**声明（可枚举、可复现） | **选** |
| **B 单档多 trace**（`runPage` 返回 trace 数组） | 改 `Runner.run()` 返回类型（`runner.ts:14`）、worker `postMessage` 契约（`worker.ts`）、`tests/helpers.ts`、`verifyFailFixtures` 的 `traces` 形状、`checkEvidence` 的键、A7/A11 计数口径、门 5 用例的期望；**6 个文件 / 150–250 行**（估算） | 相对 A **没有额外收益**：A 已经在数据层拿到两条 trace（两档各跑一次，`fail-fixtures.mjs:452`） | 否 |
| **C 声明式（散文 / `note` 文本）** | 0 | 0 | 否：等于把"声明"当"证据"，A6/A12 治的就是这个；且 `note.text` 是最廉价的差异空间（§2.3） |
| **D 门自动配对**（同页所有 `fail*` 档两两配对，不写声明） | 中（配对 + 组合解释） | 少两个字段 | 否：`silent` 页里 `completed` vs `error` 的差异是**设计使然**（A6/A11 明确要求），会被误判成抖动；n 档页产生 C(n,2) 组合；"哪两档是对照"被藏进命名约定——声明该显式的地方不许隐式 |

**为什么 A 的"恰好等于"是必要的**（不是过度严格）：门 3 已有硬规则"变化型断言必须断言新值恰好等于期望值，禁止 `a !== b`"（`acceptance-gates.md` §3）。A13 是同一类断言：`D ⊇ 声明` 会让"我声明了 `terminatedBy`，顺手多出四条差异"蒙混过关；`D == 声明` 强制作者**枚举**自己造成的全部差异——而枚举的成本由探针承担（报错直接打印实际 `D`，照抄即修）。

---

## 8. 拟 A13 条文（PM 直接粘进 §6.0.1）

**A13（v5.11，PM 待签）：`model-flake` 必须有可判别的对照证据（pair），且差异恰好等于声明**

条目新增两个字段，**仅允许**出现在含 `model-flake` 的条目上：

- `also`：对照档名，`/^fail[A-Za-z0-9]*$/` 且 ≠ `fixture`，必须是该页 `fixtures.ts` 的导出名。
- `diverges`：非空数组，取值 ⊆ 判别器闭集 `{terminatedBy, event-count:<结构事件类型>, guard.block.rule, outputChars}`；`event-count` 只数结构事件（`note` / `run.start` / `run.end` 不计）；至少含一个**结构**判别器（`outputChars` 是辅助，不得单独出现）。

| # | 断言 | 违规码 |
|---|---|---|
| A13.1 | 含 `model-flake` 的条目必须有 `also` 与非空 `diverges`；不含 `model-flake` 的条目**不得**有这两个字段 | `fixture.flake-pair` |
| A13.2 | `fixture` 与 `also` 两档都必须有 trace（按 `(pageId, fixture)` 取）；缺任一条即违例，消息必须指明是哪一档。**单一违规码 `fixture.no-evidence`**（沿用 A4 同码同语义；`also` 档跑不起来由实跑阶段既有的 `fixture.run-failed` 先报——那是 A4 的粒度，不是 A13 新增的码） | `fixture.no-evidence` |
| A13.3 | **同输入**：两条 trace 的 `llm.call.promptChars` 序列公共前缀长度 ≥ 1（逐项相等）；两档必须共享同一 `now`/`seed` | `fixture.pair-input` |
| A13.4 | 在闭集上算差异集合 `D`（排除 `note`、`runId`、`run.start`/`run.end` 计数）；`D = ∅` → 拒 | `fixture.pair-identical` |
| A13.5 | `D` 必须**恰好等于** `diverges`（集合相等）；报错必须打印实际 `D`（可照抄修复） | `fixture.pair-undeclared` |
| A13.6 | `diverges` 至少含一个结构判别器；`note` / `note.text` / `event-count:note` / 整条 trace 深比较一律非法 | `fixture.pair-weak` |

**违规码语义与修复动作**

| 违规码 | 触发 | 语义（这是"为什么"） | 修复动作 |
|---|---|---|---|
| `fixture.flake-pair` | pair 字段缺失，或出现在不含 `model-flake` 的条目上 | 单档只有声明，没有对照；反过来，`mechanism` 也不许借对照免掉 A12 的定位证据 | 补 `also`+`diverges`；或该页改判 `fail_kind`（§5.5 停机条件） |
| `fixture.no-evidence` | `fixture` 或 `also` 没有 trace（`also` 没被加进要跑的档集合、该档没在 `fixtures.ts` 导出、档名写错） | 没跑过就没有对照：A13 的证据是**两条 trace 之间的关系**，缺一条时关系无从谈起。与 A4 用同一个码，因为语义同一件事——「声明了证据，事件流里没有」 | 把 `also` 加进 `tones`（§5.2）；确认两档都在 `fixtures.ts` 导出且档名匹配 `/^fail[A-Za-z0-9]*$/`、≠ `fixture`；档跑不起来先修页面（既有 `fixture.run-failed`，定位到 `export:<tone>`） |
| `fixture.pair-input` | `promptChars` 公共前缀 = 0，或两档 seed/now 不同 | 不是同输入对照——差异可能来自任务本身或种子，归因失效 | 让两档共享同一任务输入与同一 seed/now；差异只能来自 `Fixture.llm` |
| `fixture.pair-identical` | `D = ∅` | 两档在任何判别器上一致：抖动是声明出来的 | 真实差异不存在就不该标 `model-flake`，改 `mechanism`（要 locator）或 `silent`（要 quality-gate） |
| `fixture.pair-undeclared` | `D ≠ diverges` | 未声明的差异 = 作者不知道/不承认自己造了什么差异，证据无法归因 | 照抄报错里的实际 `D`（或把多余的差异消掉） |
| `fixture.pair-weak` | 无结构判别器 / 判别器在闭集外 / 只有 `outputChars` | "多一个字符就算抖动"、"改一个字就算抖动" | 把差异落到 `terminatedBy` / `event-count:<结构>` / `guard.block.rule` 上 |

**不变量（签进条文，防后续回退）**

1. trace 键不扩：仍是 `(pageId, fixture)`；`also` 只扩"要跑的档集合"（`fail-fixtures.mjs:449`）。
2. `also` 不产生标签覆盖（A11 对称覆盖仍按标签计）；A5 仍只看主档。
3. A7/A7.1 的 `fixtures=ran/expected` 口径不变（按标签计）。
4. 零 `events.schema.json` 变更、零 runner 契约变更、零快照变化。

---

## 9. 实施代价与影响面（给 PM 开实现卡的输入）

所有行数是**估算**（按现有代码形状推），不是实测：本卡不实施、不改 `src/**`，所以给不出实测行数。

| 面 | 量 | 说明 |
|---|---|---|
| `scripts/lib/fail-fixtures.mjs` | +75 行 | 形状校验（`also`/`diverges`/互斥）、`tones` 集合、`checkFlakePairs`、接线 |
| `tests/` | +5 条 | 四类**新**红（pair-identical / pair-undeclared / pair-input / pair-weak）+ 一条绿；含"改 `diverges` 一字必红"的变异。`fixture.no-evidence` 沿用 A4 既有用例（缺 trace），不新增 |
| `src/registry/fail-fixtures.json` | 3 页 × 2 字段 | 见 `registry-proposal.json` |
| 页面 6/7/13 | 约 50 行/页 | 1 个对照 fixture + `scenario.ts` 一处判定 + `doc.md` 必须明写"本页 fail 演示模型侧不确定性"（catalog §8 例外条款） |
| `events.schema.json` | **0** | A13 全部落在现有字段上 |
| runner / worker 契约 | **0** | —— |
| 快照 | **0** | 今天 0 个快照（§0.1 门 2） |
| 门 5 断言 | **0** | 不新增、不改写 |

**若将来要内容级同输入判据**（U11，`promptHash`）：代价 = `events.schema.json` 增字段 → `core.ts` 计算 → 门 1 字段校验自动覆盖（白名单读 schema，不用改 `schema.ts`）→ `validate` 的 `field-required` 会让 20 页全部产 hash（无 front-matter 变更）→ 快照 0 个（无回归）→ 用例 +3（等长异文必红）。**本卡不实施。**

---

## 10. 登记表建议（`acceptance-gates.md` §6.0.1）

| 条目 | 可守性 | 现状与证据 | 处置 |
|---|---|---|---|
| **U9** `model-flake` 的证据形态 | 由「靠后续设计卡」改为「**设计完成，等签 + 落地**」 | 本卡：六节判据 + A13 条文 + 探针 6 组红绿对照（EXIT=0，`--mutate` → EXIT=1）；三页草案形态互不相同 | **关闭条件**：A13 签进 §6.0.1 + 五条违规码各有红用例 + 页 6/7/13 的 `fixtures=` 计数含对照档且 `pnpm gate:docs` 绿。在此之前 U9 不进「可守·已实现」 |
| **U11**（新）`llm.call` 没有内容标识 | `可守·未实现`（**需契约变更，PM 签**） | `events.schema.json` 的 `llm.call` 只有 `model`/`promptChars`；同输入判据因此只到"等长"（§3.3 G1/G4 假绿） | 不阻塞 A13；**接真模型档（proxy）前必须做**。代价见 §9 末 |
| **U12**（新）页 6 的 `mechanism` 侧没有标签 | `可守·未实现`（**需 catalog 修订，PM 签**） | `pattern-catalog.md` §1 行 6 只列 `unverifiable_tool_result`；§9.1 页 6 = `model-flake + mechanism`；A11 对称覆盖 + 互斥条款（`fail-fixtures.mjs:269–278`）⇒ 需 ≥2 标签 | 建议复用 §3 词表的 `no_termination_condition`（词表总数 15 不变）。**同类缺口**：页 1 / 5 / 12（batch-1 范围），建议 PM 一并裁 |
| **U13**（新，仅登记）页 13 的 `silent` 形态无处表达 | `待判`（本卡不擅自改 catalog） | §9.1 页 13 = `model-flake`；但 self-consistency 最要命的失效是"**相关样本一致 → 假的自信**"，那是 `completed` + `quality-gate:*`（`silent`） | 若 PM 认为该教学点是本页主目标 → 页 13 改 `model-flake + silent`，并需要第二个标签（同 U12 的结构）。本卡的三份草案按现状（`model-flake`）给 |

---

## 11. 残余风险与未验证项

1. **三页未实现（E0）**：§6 的判别器落点按设计给；实现时必须用探针实跑、把实际 `D` 写回 registry（探针报错/输出就是"照抄修复"的界面）。
2. **同输入只到长度**（§3.3 G1–G4）：等长异文、同长重排、args 内容不可比。U11 才治得了；A13 的措辞必须写"同输入**可判**"。
3. **`Fixture.llm` 是闭包，可藏跨 run 状态**：挡它的是门 5（同一 fixture 两次运行不等值），A13 不重复挡。写页 13 时这条必须写进实现卡（§6.3）。
4. **`guard.block.rule` 的语义仍靠人审**：门只保证"rule 精确匹配且非空"，不保证这个 rule 真的对应标签说的机制。与 A12 同款的残余风险。
5. **"恰好等于"会让 fixture 文案一改就红**：有意为之（照抄探针输出即修），但 batch-2 早期会有"文案微调 → 红 → 改表"的摩擦。若摩擦大到影响节奏，可考虑把 `outputChars` 从闭集降级为"仅诊断、不参与判定"——**但那会让 §6.2 的页 7 拿到更弱的对照**，不建议先降。
6. **mock 档的天花板**：A13 证明"受控对照下结局不同"，不证明"真模型同输入会抖"。catalog §5 已把这类模式排除在 mock 档外，本卡不越界。
7. **页 6 的 mechanism 侧今天只能用 `note{contains:'steps-over-max'}`**：`guard.block{rule:'steps-over-max'}` 依赖 §1.1 `schema:budget-exhaustion-typed`（`acceptance-gates.md:46` ❌ 未实现），且到上限后 emit 会再抛（`core.ts:58–60`）。写成 guard.block 会让该条目首写即 `fixture.no-evidence`。§1.1 落地后可升级为 guard.block；届时 note 证据仍成立（抛错路径不变），所以当前写法是前向兼容下限，而不是绕过 §1.1。

---

## 12. 验收原始输出

```
$ cd .worktrees/t_806ca133 && node docs/u9/probe.mjs ; echo EXIT=$?
U9/A13 探针 —— 判别器闭集（结构）：terminatedBy | event-count:<结构类型> | guard.block.rule
                    辅助：outputChars（不得单独声明）  计数口径排除：note / run.start / run.end
同输入判据：两档 llm.call.promptChars 序列公共前缀长度 ≥ 1

① pair 两档结局相同 → 拒 [fixture.pair-identical] D=∅  （预期一致）
② 有差异但未在条目里声明 → 拒 [fixture.flake-pair]  （预期一致）
③ 差异与声明一致 → 过 [ok] D=[event-count:guard.block,event-count:step,guard.block.rule,outputChars,terminatedBy]  （预期一致）
附1 首问 prompt 长度不同（不是同输入）→ 拒 [fixture.pair-input]  （预期一致）
附2 只声明 outputChars（弱对照）→ 拒 [fixture.pair-weak] D=[outputChars]  （预期一致）
附3 声明漏掉实际差异（outputChars）→ 拒 [fixture.pair-undeclared] D=[event-count:guard.block,event-count:step,guard.block.rule,outputChars,terminatedBy]  （预期一致）

全部 6 组结论与预期一致 → EXIT 0（三组验收对照：①②拒 / ③过）
EXIT=0

$ node docs/u9/probe.mjs --mutate ; echo EXIT=$?
...（第③组预期被写反）
③ 差异与声明一致 → 过 [ok] D=[...]  （预期不符：want 拒/fixture.pair-identical）
    ↳ 差异恰好等于声明：D=[...]
    ↳ --mutate 已生效：第③组预期被写反
...
1 组与预期不符 → EXIT 1
EXIT=1
```

`--mutate` 是**探针非空转的反证**：把第③组的预期改成相反值，探针必须 EXIT 1。只打印常量的脚本做不到这一点。