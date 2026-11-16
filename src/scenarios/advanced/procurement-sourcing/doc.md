---
title: 采购寻源（三家并行询价 → 比价打分 → 审批 → 下单）
stacks: [langgraph, ai-sdk] # 本页可切换的栈；doc 是页级资产，正文不按栈复制
verified: null # 由 scripts/verify-docs.mjs 机器写入，禁止手填
fails_when: [hidden_branch_dependency, same_source_judge_no_signal] # 受控词表见 docs/pattern-catalog.md §3
fail_kind: [mechanism, silent] # mechanism = 并行分支共享上下文互相覆盖，汇并只剩一家；silent = 用同源自评当比价信号，选错供应商仍 completed
injected_globals: [] # 本页不用 Date / Math，无注入全局
cost:
  unit: char-ratio
  measured: false
  range: [2.9, 3.0] # mock 实跑：ok 1531/534=2.9 / failSilent 1365/456=3.0，区间取两档 [min, max]，可复算依据见「成本口径」
  source: mock-fixtures
sources:
  - url: https://www.anthropic.com/engineering/building-effective-agents
    kind: official
    assert: ["parallelization", "evaluator", "workflow"]
tools: [] # 本页的 check-credit / issue-po 是 scenario 里声明的工具，不引第三方库
---

## 这个模式解决什么

一次 800 件的采购，三家供应商各报一份价：单价、交期、按量议价的阶梯档。三份报价互不依赖，
所以可以**并行**问（`parallelization`）；但并行只解决「问得快」，不解决**选谁**。
选谁需要一个**能复算的信号**，这页钉的就是这个信号：

到厂成本 = 阶梯单价 × 数量 + 逾交期天数 × 数量 × 逾期费率

其中阶梯单价取「`min_qty ≤ 采购量` 的最后一档」，逾期费率 0.25 元每件每天（每迟一天 200 元）、
目标交期 14 天，这些常量都写死在 `scenario.ts` 里，数字全部来自报价信封的
`unit_price` / `lead_time_days` / `tiers`。三家算出来是 S-B 14720、S-C 14800、S-A 17120，选 S-B ——
注意 **S-B 不是单价最低**的那家（S-C 的 18.0 < S-B 的 18.4），它只是**到厂成本最低**的那家：
S-C 单价低两毛，但迟 2 天，每迟一天 200 元，反被超过。逾期费率若小到几十块，这页的公式就会
退化成「比单价」——所以它是常量而不是可调参数。

这就是 `evaluator-optimizer` 在这页的落点：比较器（evaluator）必须与生成器（三家报价分支）**不同源**。
报价信封里那些 `score` / `recommend` 字段是模型自己打的，拿它排序等于让选手给自己判分。
选完之后还有一道 `HITL`：下单前核资信、人审金额。

## 什么时候不该用这个组合

- **报价字段不可比**：三家报的计价口径不同（一家含税、一家 FOB、一家按米报价），复算式就失去
  意义——此时先做口径归一，别急着并行问。本页的信封让三家都在同一口径下报价，这是前提不是结论。
- **只有一家能供货**：并行询价是给「有多家可比」的场景用的。单一来源采购下并行只是把一次调用
  变成三次，比价那一步没有可比项。
- **交期是硬约束、价格可谈**：此时不该用加权成本排序，应该先用交期做**过滤**再比价。
  把硬约束塞进一个加总公式里，会让「迟 10 天但便宜 3%」看起来是可接受的。
- **审批只是点确认**：如果采购审批从来没有驳回过，这个 HITL 就是橡皮章（页 10 的审批疲劳）。
  要么授权额度内自动放行，要么让人真的看数字——别把两者混成一个按钮。

## 何时失效

- **silent 档（用同源自评当比价信号 → 选错供应商仍 completed）**：failSilent 里三家把阶梯档写成
  自由文本（`"tiers":"600 件起 18.6"`），复算式取不到档位价 → `tierUnitPrice` 返回 `null`。
  页面的回退是拿各家的 `score` 排序，于是选中自评分最高（0.95）的 S-A —— 而 S-A 在**单价与交期**
  上都被 S-B 支配（18.9 > 18.4，24 天 > 13 天），它不可能是最优。流程照常核资信、照常审批、
  照常下单，`terminatedBy='completed'`，只有收尾那条独立算式留下
  `guard.block{rule:'quality-gate:dominated-choice'}`（marker 里 `信号=self-score`）。
  对应词表里的 `same_source_judge_no_signal`：**裁判和选手是同一个模型时，分数只是措辞**。
- **mechanism 档（隐藏分支依赖：询价结果互相覆盖）**：fail 里三个并行分支共享了同一份「当前供应商」
  上下文，最后写的那家把前两家盖掉了——三份信封都自称 `S-B`。页面按**信封自报的供应商编号**汇并，
  `quotes.size = 1 ≠ 3`，先发 `guard.block{rule:'hidden-branch-dependency'}` 再抛错，
  `terminatedBy='error'`。对应词表里的 `hidden_branch_dependency`：并行的前提是分支互不依赖，
  一旦有隐藏依赖，断掉的地方恰好在**归并处**——三家变一家，比价从此只在残片上做。

两档的输入与任务都合法（同一份采购需求、同样的三家供应商），坏的是组合里的信号来源与分支独立性。

## 拓展阅读

- Anthropic《Building effective agents》的 parallelization 一节：并行分支要「互不依赖且归并可验证」，
  归并处的判据必须来自外部，而不是某个分支的自述。
- 对照页 3 parallelization：那一页的坏法是归并时发现引用了上游分支的产物（隐藏依赖），
  本页把它落到更细的一层——**汇并键本身**来自模型输出，于是覆盖发生在归并的键上。
- 对照页 5 evaluator-optimizer：那一页讲「裁判必须拿到外部信号」；本页给出一个具体的外部信号长什么样
  （可复算的到厂成本公式），以及没有它时会发生什么（自评分最高的那家恰好最贵）。

## 数据面：询价前的合同与资质

询价之前先取两份真证据，都限定在本页声明的数据集（`procurement`）内：

- **`ctx.db.query({queryId:'documents-by-dataset', params:{dataset:'procurement', limit:5}})`**：采购域文档
  （合同 / 供应商资质），命名查询，页面不拼 SQL。
- **`ctx.retrieve({dataset:'procurement', query:'逾期 违约金 费率', topK:3})`**：逾期与违约金条款 ——
  到厂成本公式里的逾期费率（每件每天 0.25 元）是**合同口径**，不由模型给；检索只是把依据摆出来，
  条数进事件流，正文不进快照。
- **工具白名单**：`check-credit` / `issue-po` 都在 `SCOPE.tools` 里；任何未声明的工具名 →
  `guard.block{rule:'scope:tool-not-allowed:<name>'}` + 终止。
- **dataset 越界** → `note{text:'scope:dataset-violation:<name>'}` + 抛错（服务端同码 403）。

## 成本口径

口径是**步进放大（字符比）**：分母钉死为每档第一次询价（S-A 分支）的字符和——
ok 档 334 + 200 = 534，silent 档 334 + 122 = 456（报价信封更短）；
分子为整轮 run 的 `llm.call.promptChars` 与 `llm.result.outputChars` 总和，
由 `costRatio(events)` 唯一实现、可由事件流复算。本页没有 `oneshot` 基线，只报 `stepRatio`。

| 档 | 调用数 | promptChars | outputChars | 合计 | 步进放大 |
|---|---|---|---|---|---|
| ok | 3 | 1002 | 529 | 1531 | 1531 ÷ 534 = 2.9 |
| failSilent | 3 | 1002 | 363 | 1365 | 1365 ÷ 456 = 3.0 |

区间写 `[2.9, 3.0]`：按 ok / failSilent 两档的 [min, max]。mechanism 档（3 家变 1 家）在汇并处就
收束了，字符比 1500 ÷ 499 = 3.0，不进区间——那一档的收束方式是 error。

**这页真正贵的是「比价错了」**：三次询价合计约一千五百字符，而选错一家供应商的差价在四位数量级
（S-A 比 S-B 多 2400 元到厂成本，还没算逾期交付的停线风险）。字符比看不见决策质量——
这也是本页坚持「比价信号必须能由事件流复算」的原因。

ok 档用 22 步（含 `run.start`），预算 40 步，余量 18；silent 档 23 步，mechanism 档 15 步
（在汇并处收束），三档都离预算上限很远。