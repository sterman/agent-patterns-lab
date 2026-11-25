# 验收门（冻结版 v5）

本文件是所有"门"的唯一真源。门的定义变了要改这里，不许只在卡片/聊天里改。
口径：**一条门 = 一条会在 CI 里指名道姓跑红的测试**，没有断言的门不认。
列出未实现的门必须标状态 —— v1 把未实现的门列成冻结项，文件自己就成了假证据。

## 0. 术语与度量口径

| 项 | 口径 |
|---|---|
| 首屏 gzip | `dist/index.html` + 入口 JS + 入口 CSS；**不**含任何 worker chunk |
| worker gzip | 手写页宿主 worker（含 sucrase），单独计 |
| framework chunk gzip | 框架页宿主 worker（含 `@langchain/langgraph`），单独计 |
| **加载面** | 某个页面实际请求了哪些 chunk。**文件多大 ≠ 谁加载了它，两者分别立门**（§7） |
| 覆盖对象 | `src/runtime/**` + `src/registry.ts`，行覆盖 ≥ 90%；场景默认代码不设覆盖指标 |
| 运行期依赖 | `package.json.dependencies`，**name 级白名单** |
| 宿主（host） | 一组契约（§4.1），不是某个具体实现。**门绑契约，不绑实现** |

### 0.1 落地盘点（v5.19 实跑核对，勿以"全绿"代替）

> 口径（v5.16 起）：本表每一行都必须带**本版实跑的命令与输出末行**，不许写"应该 / 预期 / 已具备"。
> 本版基线：**v5.19 = worktree `wt/t_3214a364`（master `3ad7c14`）**；上一版 v5.18 = `wt/t_8aa3560a`（master `fb5d896`）。两者 `now=2026-11-08`。
> **v5.18.1 补记（`t_084aa322`，master `a13a075`）**：本表唯一改动是「测试基线」行 **416 → 418**（原因见该行）；其余各行未重跑、数字未动。该卡在 master `a13a075` 上复核：`npx vitest run` → `Tests 418 passed (418)`，`node scripts/verify-docs.mjs --now 2026-11-08` 汇总行与 v5.18 记录**逐字相同**（EXIT=0）。
> **v5.19 补记（`t_3214a364`，master `3ad7c14`）**：① 「门 4」行 **0/5 → 5/5**（最小实现，`3ad7c14`；五类判决与边界见 §4.2 / §4.3）；② 「测试基线」行 **21 文件 / 418 条 → 22 文件 / 425 条**（原因见该行）；③ 「门 2 快照」行把陈旧哈希 `28d03f1c…f214`（`1fbd32d` 时的值）更正为 **`012888db…b627`**（原因见该行）；④ 其余各行（门 1 / 2 / 2b / 3 / 5 / 6 / 7）本版**逐组重跑**，命令与输出末行与 v5.18 相同（本轮零 `src/**` 改动）；三份 gz 与 `bundle-report` 三个数**逐字节未变**（原因见「测试基线」行）。
> **v6-C1 补记（`t_b2777cce`，worktree `wt/t_b2777cce`，基线 master `210a9bb`；未合并，数字以本分支实跑为准）**：① 「测试基线」行 **22 文件 / 428 条 → 24 文件 / 453 条**（新增 `tests/doc-panel.test.ts` 11 条 + `tests/ui-shell.test.ts` 14 条；其余文件条数不变。实测 `npx vitest run` → `Test Files 24 passed (24)` / `Tests 453 passed (453)`）；② 「门 3」行与「门 7」行的**体积数字被本版重钉**：首屏 **68,565 → 116,086 B**（+47,521，其中 markdown-it 闭包 42,288 B 为对照实验实测）、新增异步 chunk `CodeEditor-*.js` **165,831 B gzip（不参与首屏）**，原值→新值与原因逐项见 §7「v6-C1 重钉」表；③ 门 7 白名单 **+4 个包**（`markdown-it` / `codemirror` / `@codemirror/lang-javascript` / `@codemirror/theme-one-dark`，见 §7 首条）；④ 门 1 / 2 / 2b / 4 / 5 / 6 **本轮零改动**（本卡不碰 `src/scenarios/**`、`src/runtime/**`、`src/registry.ts`、`.snap`），门 6 汇总行与三份 gz 中的 worker / framework 两个数逐字未变。
> **v6 合并后重钉（`t_0bf80191`，worktree `wt/t_0bf80191`，基线 master `89c5b1f`）**：① 「测试基线」行 **22 文件 / 428 条 → 29 文件 / 578 条**（逐 commit 实测、非推算：C2a `e493137` 23/460 → C4 `bf806d9` 26/507 → C1 `d230157` 28/532 → **C1fix `c2f09a8` 28/552** → **C2b `89c5b1f` 29/578**；逐笔文件与用例名见该行）；② 「测试基线」行的三份 gz 与「门 3」行的生产构建原始体积被重钉：首屏 **68,565 → 124,096 B**、worker **51,059 → 53,407 B**、framework **314,648 → 316,985 B**、`gzip -9` 合计 **433,457 → 656,321 B**、entry 原始 **186,583 → 313,521 B**，逐项原值→新值与逐 commit 归因见 §7「v6-C1fix + C2b 补记」；③ 门 1 / 2 / 2b / 4 / 5 / 6 **本轮零改动**（本卡只改 `docs/acceptance-gates.md`，`src/**` `tests/**` `scripts/**` 零改动）；④ **实测未变的数一字未动**：异步 chunk `CodeEditor-*.js` **503,933 B 原始 / 165,831 B gzip**（三处构建原始字节一致）。
> **v6 收口重钉（PM，2026-11-13，master `63a685f`；新增两次合并 `572bbb8` / `c37e0e9`）**：昨夜 5 张卡虽然 `done`，但成果只落在 `wt/` 分支上——本次把其中两条内容分支并回主干后，本表五处数字按**实测**重钉（逐 commit / 逐文件实跑，不推算）：①「测试基线」**29 文件 / 578 条 → 31 文件 / 618 条**（`572bbb8` = merge `wt/t_fb764044`（C4fix + C5b1 + C5b2 十六页文案）**30 / 593**，增量 +15 全部在新建的 `tests/live-tolerance.test.ts`；`c37e0e9` = merge `wt/t_5d852d69`（C3b 页 17）**31 / 618**，增量 +25 = `tests/loop-interop.test.ts` 新建 **14** + `fail-fixtures` **+4** + `scenario-gates` **+3** + `snapshot` **+2** + `spine` **+2**）；②「门 2 快照」**17 条 → 35 条**（新增 17 页 messages 摘要 + 1 页 `doc.md`），`.snap` sha256 **`012888db…b627` → `30276f3b…5b7f`**；③「门 2b」**16/16 → 17/17 页**（分母 = catalog §1 10 + §2 **7**），`scenario-gates` **42 → 45 条**；④「门 6」**16 页 / fixtures 21 / sources 16 / docs 16 → 17 页 / 23 / 17 / 17**（`now=2026-11-13`）；⑤「门 3」「测试基线」与 §7 三份 gz：首屏 **124,096 → 146,401 B**、worker **53,407 → 54,281 B**、framework **316,985 → 317,883 B**、`gzip -9` 合计 **656,321 → 680,398 B**、入口 JS 原始 **313,521 → 375,249 B**（归因：C5b1/C5b2 的十六页文案进了入口 chunk、C3b 加了页 17 与注册表项；门 1 / 4 / 5 / 7 的断言本轮零改动）。**上一条 `t_0bf80191` 的 578 / 29 文件重钉已被本条取代**——它描述的是合并前的基线，不是当前真值。
> **v6-C2c 补记（`t_3aa4e7ac`，worktree `wt/t_3aa4e7ac`，基线 master `954596d`）**：①「测试基线」行 **31 文件 / 618 条 → 31 文件 / 631 条**（+13 条，逐文件归因见该行）；②「门 2 快照」行**条数不变（35 条）但含义变了**：17 页 messages 摘要各追加 `agent` / `loopId` 两列，`.snap` sha256 **`30276f3b…5b7f` → `56b74c96…0c8c`**；③ 门 1 的 `message` 字段闭集 **5 个可选字段 → 7 个**（+`agent` / `loopId`），并新增三条错误码 `message.loop-fields-paired` / `message.agent-invalid` / `message.loop-id-invalid`（见 §1 的 `schema:message-closed` 行与 §2 的摘要新列）；④ 门 2b / 3 / 4 / 5 / 6 / 7 本轮**零改动**（本卡不碰 `src/scenarios/**`、`src/registry.ts`，页面仍 17 页、词表仍 15 条）；⑤ 体积按同机实测重钉：首屏 **146,268 → 146,903 B**、worker **54,281 → 54,358 B**、框架 **317,883 → 317,958 B**、`gzip -9` 合计 **680,398 → 680,953 B**（原值 = master `954596d` 同机复测；增量全在 `src/runtime/{schema,core,messages}.ts` 的归属注入与判据，无新依赖）。**本条取代 v6 收口重钉（PM，master `63a685f`）里的测试基线与体积五数**（那几处写的是 `954596d` 之前的真值），也取代它那句「门 1 本轮零改动」——门 1 的字段闭集本卡真的动了。

> **页 18–20 补齐重钉（`t_3cee10fc`，worktree `wt/t_3cee10fc`，基线 master `269dfa8`）**：①「测试基线」**32 文件 / 656 条 → 32 文件 / 689 条**（+33，逐文件实测：`fail-fixtures` +12、`scenario-gates` +9、`snapshot` +6、`spine` +6；文件数不变。**原值口径说明**：本文件上一版记的是 31 文件 / 631 条，父卡 `t_fb989b82` 已在 master `269dfa8` 上把它加到 **32 / 656**（+25 = 新建 `tests/visual-regions.test.ts`）却没重钉本表，所以本条的原值按**实测基线 32 / 656** 计，不按本表的陈旧值算）；②「门 2 快照」**35 条 → 41 条**（新增页 18/19/20 的 `doc.md` 原文 3 条 + messages 摘要 3 条），`.snap` sha256 **`56b74c96…0c8c` → `5a3da307…e9fc06`**；③「门 2b」**17/17 页 → 20/20 页**（分母 = catalog §1 的 10 行 + §2 的 **10** 行；手写 **17** + 框架 3），`tests/scenario-gates.test.ts` **45 → 54 条**；④「门 6」**17 页 / fixtures 23 / sources 17 / docs 17 → 20 页 / 29 / 20 / 20**（`now=2026-11-13`；每页各 +2 个声明标签，词表仍 15 条）；⑤「门 3」入口 JS 原始体积 **375,249 → 421,761 B**（3 页的代码与 doc 正文随 registry 进入入口 chunk）；⑥ §7 三份 gz 与 `gzip -9` 合计：首屏 **147,455 → 161,936 B**、worker **54,358 → 55,073 B**、framework **317,958 → 318,687 B**、`gzip -9` 四件合计 **680,953 → 697,053 B**；⑦ 门 1 / 4 / 5 / 7 的断言本轮**零改动**（本卡只加页面、同步计数与文档）。**本条取代 v6-C2c 补记里的「测试基线」「门 2 快照」两组数**，也取代 v6 收口重钉与 v6-C2c 补记记录的体积五数（`269dfa8` 同机实测基线为 147,455 / 54,358 / 317,958 / 680,953 B）。

> **2026-11-23 实测重钉（本卡 `k9a`，worktree `wt/k9a-gates-doc`，基线 master `6230e66`；PM 显式授权修改本文件、且只授权这一份）**：自上一条重钉（页 18–20 卡 @ `269dfa8`）以来 master 走了双栈改造全程（K1–K10）与 `6230e66` 的 verify 分档，本表按**本版实跑**重钉六处：① 「测试基线」行拆两档 —— `pnpm verify:fast` **45 文件 / 974 条**（mock，零外呼）+ `pnpm verify` 额外跑 `pnpm test:live` **1 文件 / 1 条**（真模型），并同档重钉 `pnpm build` 与三份 gz / `gzip -9` 合计 / 入口原始五数；② 「门 5」行改 **mock 档口径**（5 条 `determinism:*` 保留、含义降级；真模型侧移交 §5.2）；③ §5 新增 **5.2 口径边界（2026-11-23）**；④ 「门 6」行①按 `pnpm verify:fast` 汇总行重钉（`now=2026-11-23`，20 页 / 15 条 / 29/29 / 20/20 / 3/3 / 20/20 与前记逐项相同）；⑤ 「门 2」行复核实跑：`snapshot.test.ts.snap` **41 条一致**、`.snap` 哈希重钉 `5a3da307…e9fc06` → `6aead8ef…b441e6`（`bd4259c` / `d04e6a3`，归因见该行），并登记双栈新增两档快照（20 + 20 条）；**「门 2b」实测 54 条 / 20 页，与表一致，未改**；⑥ §8「引入后端或数据库」标已确认（用户裁定 2026-11-14）。**其余各行（门 1 / 3 / 4 / 7 的断言与全部历史链）本版未重跑、数字未动**——含门 1 行「67 = 10+12+45」为 v5.19 时点口径（`scenario-gates` 现实测 54 条），是否补钉由 PM 判，本卡不改写历史。

| 组 | 状态（含实测命令与输出） |
|---|---|
| 门 1 | **9 条断言全 ✅，9/9 有可红证据**（6 条契约不变量 + `scenario:no-maxsteps-in-source` + `schema:budget-exhaustion-typed`（v5，`19d01ad`）+ `schema:prompt-hash`（v5.16，`781cf3f`））。**v5.17 改口（G1 / G5 收口）**：终验复核判定 9 条里 8 条有红证明，`schema:limit-override-rejected`（G1）与 `schema:prompt-hash` 的调用点判据（G5）只是「实现了」；`e6f1f5f` 各补一组用例 + 亲手变异，现 9/9 有红证明（用例名与变异手法见 §1 表）。实测：`npx vitest run tests/gates.test.ts tests/prompt-hash.test.ts tests/scenario-gates.test.ts` → `Test Files 3 passed (3)` / `Tests 67 passed (67)`（10 + 12 + 45；**v6 收口重钉：原 64 = 10 + 12 + 42，`scenario-gates` 因页 17 增至 45**）。`schema:budget-exhaustion-typed` 已实现（`19d01ad`，变异可红，见 §1.1）；`schema:steps-under-max` 仍只作一致性检查、**不计入门数**。两条变异复核的原始输出见 §1.1 / §1.2（v5.15 在 16 页基线跑过，v5.16 未重跑，形态未变）。**v6-C2c 补记（`t_3aa4e7ac`）**：`message` 的字段闭集 **5 个可选字段 → 7 个**（+`agent` / `loopId`），并新增三条取值判据（`message.loop-fields-paired` / `message.agent-invalid` / `message.loop-id-invalid`，逐条见 §1 的 `schema:message-closed` 行）；门 1 用例组复跑 `npx vitest run tests/gates.test.ts tests/prompt-hash.test.ts tests/scenario-gates.test.ts` → `Test Files 3 passed (3)` / `Tests 67 passed (67)`（10 + 12 + 45，**条数不变**：新判据落在 `tests/messages.test.ts`），消息域三文件 `npx vitest run tests/messages.test.ts tests/twin-view.test.ts tests/snapshot.test.ts` → `Test Files 3 passed (3)` / `Tests 91 passed (91)` |
| 门 2 快照 | **41 条快照已入库**（**页 18–20 起 35 → 41 条**：新增 3 页 `doc.md` 原文 + 3 页 messages 摘要；`tests/__snapshots__/snapshot.test.ts.snap`：20 页 `doc.md` 原文 + 20 页 messages 摘要 + 1 条沙箱注入物探针）。三重护栏 = `vitest.config.ts` 的 `test.update:'none'` + `exclude`（并回 `configDefaults.exclude`，含 `.worktrees/**` `dist/**`）+ `tests/global-setup.ts` 拒可写模式。实测：`npx vitest run -u` → **EXIT=1**，报 `门 2（§2）：快照门拒绝在可写模式下运行（检测到 -u / --update / UPDATE_SNAPSHOT=all）`，且 `.snap` sha256 **`30276f3b…5b7f`** 前后一致（`SNAP_UNCHANGED=yes`；**原值 → 新值 + 原因**：`012888db…b627` 是 v5.19 记录的值，其后 C2a 的 messages 域快照（+17 页摘要）、C5b1/C5b2 的十六页文案、C3b 的页 17 三次改写了 `.snap`，v6 收口（`63a685f`）按实跑重钉 —— `git show 63a685f:tests/__snapshots__/snapshot.test.ts.snap | sha256sum` 即 v6 收口值）；**v6-C2c 重钉**：`.snap` **`30276f3b…5b7f` → `56b74c96…0c8c`**（原因 = 17 页 messages 摘要各追加 `agent` / `loopId` 两列；`git diff --stat` → **1 file changed, +116 / −116**、条数仍 35；唯一写入入口仍是 `SNAPSHOT_UPDATE=1 npx vitest run -u`，不带该变量的 `-u` 仍 `EXIT=1` 且哈希不变）；**页 18–20 重钉**：`.snap` **`56b74c96…0c8c` → `5a3da307…e9fc06`**（原因 = 3 页新增 6 条快照，条数 35 → 41；`git diff --stat` → **1 file changed**，仍是纯新增）；`npx vitest run tests/snapshot.test.ts` → `Tests 42 passed (42)`（**原值 36 → 新值 42**，+6 = 3 页 ×（`doc.md` + messages））；**2026-11-23 复核（本卡 `k9a`，master `6230e66`）**：`snapshot.test.ts.snap` 条数**与表一致**（`rg -c 'exports\[' tests/__snapshots__/*.snap` → `snapshot.test.ts.snap:41`），但盘上另落两档快照文件，本条登记：`dual-stack-pages.test.ts.snap` **20 条** + `batch2-pages.test.ts.snap` **20 条**（双栈改造 20 页 × 2 栈的结构快照，`3077a40` / `d04e6a3`）；`.snap` 哈希 **`5a3da307…e9fc06` → `6aead8ef…b441e6`**（条数 41 未变；原因 = `bd4259c` 双栈契约改了快照内容 → 哈希 `6b4d8c49…`，`d04e6a3` batch2 再改写 → 现值；逐笔可复现：`git show <commit>:tests/__snapshots__/snapshot.test.ts.snap | sha256sum`） |
| 门 2b | **20/20 页**（分母 = `pattern-catalog.md` §1 的 10 行 + §2 的 10 行 = **20 页**；手写 **17** + 框架 **3**，框架页 = 4 orchestrator-workers / 11 supervisor / 15 durable-run；页 17 loop-interop 为手写）。实测：`npx vitest run tests/scenario-gates.test.ts` → `Tests 59 passed (59)`（**页 18–20 重钉：17/17 页、45 条 → 20/20 页、54 条**，+9 = 3 页 ×（ok + fail + silent）；**2026-11-23 WIP 转正：54 → 59**，+5 = 门 2b 两桶审计 4 条（解析 §2b.1 表格）+ 门 5 注入档两次等值 1 条，在本卡 worktree 实跑 `Tests 59 passed (59)`）。两态断言已改**事件类型 + 一个精确字段**（`matchesEvidence`：`guard.block.rule` / `step.name` / `note.text` / `note.textPrefix`），字段名有白名单（只许 `rule|name|text|textPrefix`），另有「期望表键集合 == registry id 集合」护栏；**U14 已关闭**（`af4c787`）：`rg -n "toContain\(expected" tests/scenario-gates.test.ts` → 零命中。**合规例外照实写**：页 7 structured-output 的 fail 证据是 `note{textPrefix:'error: json-parse-failed: '}`，因为该页的教学点就是「这条校验连 `guard.block` 都没有」，不要读成"全部页面都用 `guard.block`" |
| 门 3 | **轻量版 12 条用例已落地**（`tests/gate3-lite.test.ts`，`c5a8468` 起 10 条、`e6f1f5f` 加 2 条；实测 `npx vitest run tests/gate3-lite.test.ts` → `Tests 12 passed (12)`）。用户裁定**不做**严格 Playwright E2E：`e2e:no-framework-chunk-on-handwritten` **保留但改静态形态**（读 `dist/.vite/manifest.json`，entry 递归闭包 + 字节层双侧断言），`e2e:run-fail-button` / `e2e:cost-render-matches-events` **不适用（自用项目，需真浏览器）**。Playwright **未进仓库**（`devDependencies` 无、`node_modules` 无）——这是裁定后的现状，不是待办。**构建口径（v5.17，G2 收口）**：门 3 的 `beforeAll` 在 vitest 进程内构建，此前继承 `NODE_ENV=test`，验的是非生产产物（终验复核单变量实测：entry 212.81 kB / gzip 78,492 B，而生产构建 182.59 kB / 66,180 B，虚高 +18.4%）；`e6f1f5f` 起 `childEnv()` 剥掉 `NODE_ENV` / `MODE` / `VITEST*` / `VITE*`，并加一条逐字节对照（测试内构建 == 显式 `NODE_ENV=production` 构建：文件集相同 + 每文件 sha256 相等，对照目录用完即清）。变异：`tests/gate3-lite.test.ts:67` 去掉 `|| k === 'NODE_ENV'` → **2 failed**（`childEnv() 还带着 NODE_ENV=test` + 两棵产物树文件集不同），QA 卡 `t_feba5cdb` 复核。**生产构建体积**（v5.18 `pnpm build` → `✓ built in 837ms`；复跑 453 ms，耗时随负载浮动）：entry `index-C0FguD9D.js` **186,583 B**（gzip 67,750 B）/ worker `worker-DWdUtz_p.js` **213,756 B** / framework `worker-framework-D8PzI5Y1.js` **1,194,506 B**。**原值 → 新值**：entry 185,345 → **186,583 B**（+1,238 B），原因是 U6/U7 的横幅真源 `src/render/banners.ts` + `App.vue` 模板接线进了入口 chunk（`aeb650d` / `3c50361`）；worker / framework 两个数字**一字未变**（横幅不进 worker）。替代方案覆盖不到的部分写在 §3。**v6 合并后重钉（`t_0bf80191`，master `89c5b1f` 实测，命令同上）**：entry `index-BdTQlt1O.js` **313,521 B**（gzip 120,098 B）/ worker `worker-Du6kxziE.js` **220,037 B** / framework `worker-framework-DyGK7pcP.js` **1,200,801 B**；**原值 → 新值 + 原因**：entry **186,583 → 313,521 B**（+126,938）、worker **213,756 → 220,037 B**（+6,281）、framework **1,194,506 → 1,200,801 B**（+6,295），归因见 §7「v6-C1fix + C2b 补记」（v6-C1 的 markdown-it + CodeMirror + 三栏骨架、C2a / C4 的 runtime 变更、C2b 的两个新组件；C1fix / C2b 对 worker / framework **零贡献**）。**v6 收口重钉（`63a685f`，PM 2026-11-13 实测）**：entry `index-B-wsnxrr.js` **375,249 B**（gzip 142,405 B）/ worker `worker-CHYVEobr.js` **221,634 B** / framework `worker-framework-RQZe-Bl5.js` **1,202,398 B**；**原值 → 新值**：entry 313,521 → 375,249、worker 220,037 → 221,634、framework 1,200,801 → 1,202,398（原因 = C5b1/C5b2 的十六页文案与 C3b 的页 17 / 注册表进了入口 chunk，宿主 worker 随 registry 与 fixtures 增长）。**页 18–20 重钉（`wt/t_3cee10fc`，基线 master `269dfa8` 实测）**：entry `index-ACJCSqZH.js` **421,761 B**（gzip 157,459 B）/ worker `worker-CiYOXVdK.js` **223,829 B** / framework `worker-framework-D_tE2sKn.js` **1,204,593 B**；**原值 → 新值**：entry **375,249 → 421,761 B**（+46,512）、worker **221,634 → 223,829 B**（+2,195）、framework **1,202,398 → 1,204,593 B**（+2,195）（原因 = 页 18–20 的 `scenario.ts` 与 `doc.md` 正文随 registry 进入口 chunk，宿主 worker 随 registry / fixtures 增长） |
| 门 4 | **最小实现（用户裁定：概念优先，不做完整功能）、5/5** —— 时间线：先「延后（用户裁定 2026-11-08）、0/5」（v5.17 按 `4cae018` 原样补回条文，**补条文不实现**）→ 后按同一裁定落地最小实现（`3ad7c14`，`scripts/lib/sandbox/`）。**边界写死在 §4.3**：做 = 任务挪出主线程执行（`node:worker_threads`）+ 超时 `terminate()` + 坏了重建可继续 + 五类判别器；**不做** = 内存上限、CPU 配额、fs/net 权限隔离、浏览器端 E2E、页面级回归（§7.1 五条隔离门仍**预登记·未生效**）。宿主 `scripts/lib/sandbox/host.ts`（导 `runInSandbox` / `settleWorker` / `liveSandboxWorkers` / `sandboxWorkerPath`）+ worker `scripts/lib/sandbox/worker.mjs`（**只做消息桥**，不判上限不判超时）+ 任务表 `scripts/lib/sandbox/tasks.mjs`（worker 与「同进程直调」变异共用同一份）。**为什么不在 `src/`**：门 7 `scope:no-server-runtime` 禁 `src/**` import node 内置模块 —— 把 `host.ts` 复制成 `src/runtime/sandbox.ts` → `npx vitest run tests/gate7-scope.test.ts` **EXIT=1**（`Tests 1 failed \| 9 passed`，报 `from 'node:worker_threads'`），删除后回绿（QA `t_463c212b` 独立复现 E2）。**本版实跑**（探针 `timeoutMs=1000` / `maxEvents=5`，**三次连跑判决字段逐字相同**，`ms` 随负载浮动）：`ok`=ok/completed/3 · `infinite-loop`=timeout/0 · `sync-block`=timeout/**1** · `throws`=error/boom/0 · `never-resolves`=timeout/0/**pending=1** · `emit-flood`=flood/**5**（三次 ms 区间：31–47 / 1003 / 1003–1005 / 30–41 / 1003–1006 / 32–44）；`threadId` **1→6** 递增 = 每次新线程，`liveSandboxWorkers()=0` = 零残留。`npx vitest run tests/sandbox.test.ts` → `Tests 10 passed (10)`（**原值 7 → 新值 10**，原因 = `d93a924` 新增 `settleWorker()` 3 条 fail-safe 用例；原 5 条五类判别器 + 2 条结构性用例未动）。**浏览器侧**对应 Web Worker（`src/runtime/runner.ts` 有 Worker + `terminate()` + 超时 `stub` 的 C1/C2 雏形，`rg -n createRunner tests/` 零命中 = 零测试）—— **本仓只在 Node 侧验机制**，浏览器侧无门 |
| 门 5 | **已落地（含 `no-error-exit`）——口径 = mock 档（2026-11-23 重钉）**。实测：`npx vitest run tests/gates.test.ts` → `Tests 10 passed (10)`（与表原记一致），`determinism:*` **5 条保留、一条不删**（`rg -n "it\('determinism:" tests/gates.test.ts` → 5 命中：date-must-be-injected / globalThis-date-blocked / math-seeded / ok-fixture-stable / no-error-exit）。**含义降级**：这 5 条保证的是 mock 档内「同一输入 + 同一注入 `{now, seed}` 两次跑等值」，**不再充当真模型的行为保证**——真模型不可复现，差分门锁不住它，口径边界见 §5.2。替代证据 = `tests/live/smoke.live.test.ts` 的单次完整性断言（`pnpm test:live` → `Tests 2 passed (2)`，EXIT=0；真跑 1 页 × 1 栈 + 硬闸门 1 条零外呼用例） |
| 门 6 | **三档实况：离线 ✅ / 路径触发 ✅ / 在线全量 ✅（v5.18 起有 nightly：hermes cron `0392d77e275a`，`40 22 * * *` Asia/Shanghai）**。实测四条：① `pnpm verify:fast` 内的 `node scripts/verify-docs.mjs --now-today`（2026-11-23 实跑，master `6230e66`；`6230e66` 起 `gate:docs` 归属 fast 档，`pnpm verify = gate:docs && verify:fast && test:live`）→ `门 6：20 页，词表 15 条，fixtures=29/29，sources=20/20（离线·未取网），相对链接 2 条 / 违规 0 条，措辞=20 页/命中 0，framework=3/3（langgraph 1.7.2；ai-sdk 7.0.173 自检，读已装包 `version`、读不到 fail-closed），docs=20/20，now=2026-11-23 → 绿`（EXIT=0；20 页 / 15 条 / 29 / 20 / 3 / 20 **与 2026-11-13 记录逐项相同**，本次重钉只把 `now=` 推进到当天；**页 18–20 重钉：17 页 / 23 / 17 / 17 → 20 页 / 29 / 20 / 20**，词表零新增）；② `--file src/scenarios/base/routing/doc.md` → `sources=1/1（路径触发·只跑本次文件的源·未取网）`；③ `--online --dry-run` → `sources=16/16（在线·dry-run·未取网）`，逐条打印 16 条 `would-GET`，**一次网络都没打**；④ **真取网**（v5.18，在线全量档）：`node scripts/verify-docs.mjs --online --now 2026-11-08` → `门 6：16 页，词表 15 条，fixtures=21/21，sources=16/16（在线·GET ok 16/fail 0），相对链接 2 条 / 违规 0 条，措辞=16 页/命中 0，framework=3/3（langgraph 1.7.2），docs=16/16，now=2026-11-08 → 绿`（EXIT=0，**18.73s**）；**调度器 22:41 自动首跑那次是真红**（1 个源 `TypeError: fetch failed`，同源在 22:35 / 22:37 / 22:47 三次全 200 = 网络层假红）→ wrapper 已改成「首跑红则复核一次，**连续两次红才推通知**」，双向自测见 §6 在线全量行。`fixtures=` 分子 = **声明标签总数**（20 页共 **29** 条标签：页 18/19/20 各 +2），不是 fixture 数；`docs=16/16` 与「相对链接 2 条 / 违规 0」由 `1fbd32d` 新增的静态链接检查兑现。**分母双向闭合（v5.17，G4 收口）**：`docs=N/16` 的 N 取自 `src/registry.ts`，此前盘上多出来的页（有 `doc.md`、registry 里没注册）只是 notice，分母会静默缩水；`e6f1f5f` 起 `page.unregistered` 是**违规**（指名页 id、按字典序输出，汇总行追加 `scanned=/未注册`），registry 有页但没扫到则由 `links.page-missing` 报红。变异：删 `src/registry.ts` 的 `self-consistency` 条目（盘上 `doc.md` 保留）→ 门 6 **EXIT=1**（旧行为是 EXIT=0 + `docs=15/15`）、报 `page.unregistered` 指名该页、汇总 `docs=15/15（scanned=16，未注册 1）`，QA 卡 `t_feba5cdb` 复核。A1–A13 全部实现并有用例。**v5.18 起汇总行多了两个 U 判读 token**：`措辞=16 页/命中 0`（U15：扫了 16 页 `cost.source: mock-fixtures` 的页，正文「实测」命中 0 处）与 `framework=3/3（langgraph 1.7.2）`（U16：已扫 3 页 / registry 里 `runtime: 'framework'` 的分母 3，括号内是重试机制自检读到的 langgraph 版本）。**未闭合：无**（v5.18：U1 后半 / U15 / U16 全部关闭；本表只剩预登记的 D3，见登记表）。**已关闭**：U2 / U4（v5.14）、U10（`9ec51a6`）、U12（v5.13 / v5.15）、**U3 / U5 / U13（`95324d5`）**、**U14（`af4c787`）**、**U11（`781cf3f`：`llm.call.promptHash` 必填 + `schema:prompt-hash` 断言）**、**U1 后半（v5.18，hermes cron `0392d77e275a`）/ U6 / U7 / U15（`50282b8`）/ U16（`50282b8`）** |
| 门 7 | **6 条断言：3 条有断言守，3 条报告制**。有断言 = `scope:deps-allowlist`（`dependencies` 集合 == 白名单集合，多一个少一个都红）、`scope:no-server-runtime`（三层：`src/**` 与 `index.html` / dev 中间件白名单 / 构建产物字节）、`bundle:handwritten-pages-exclude-framework`（由 `tests/gate3-lite.test.ts` 兑现，**不依赖 Playwright**）。报告制 = `bundle:first-load-gzip` / `bundle:worker-gzip` / `bundle:framework-chunk-gzip`：只打印实测值，**永不因体积返回非零**。实测：`npx vitest run tests/gate7-scope.test.ts` → `Tests 17 passed (17)`（2026-11-23 收尾实测；删除台账两条护栏后由 19 条降为 17 条，白名单真源并回 §7）；`node scripts/bundle-report.mjs` → `report-only: 三条都不设上限、不参与退出码（§7，用户 2026-11-08 裁定）`，EXIT=0（唯一非零退出 = 算不出数，码 2） |
| 测试基线 | **两档（2026-11-23 实测重钉，master `6230e66`）**：mock 档 `pnpm verify:fast`（= `test:fast && gate:docs && build && gate:bundle`；`test:fast` = `vitest run --exclude 'tests/live/**'`）→ `Test Files 46 passed (46)` / `Tests 1019 passed (1019)`（**2026-11-23 K9 WIP 转正后重钉**：981 → **986**（+5 = 门 2b 两桶审计 4 条解析 §2b.1 + 门 5 注入档两次等值 1 条；本卡 worktree 实跑 `pnpm verify:fast` EXIT=0，45 文件；余下表内 fast 数字未动）；此前的 **2026-11-23 K12 UI 回归修复后重钉**：974 → 972（收尾删两条护栏用例）→ **981**（K12 三处 UI 修复新增 **9** 条 = state-panel +4 / ui-shell +3 / code-panel +2；证据 = 合并后 master `e1eadd4` 实跑 `pnpm verify:fast` EXIT=0，见本表末条「K12 重钉」）。本条为当前真值，下文历史链里的 974 / 972 是各时点记录。**已落地（2026-11-24 PM 合并 K9 补账 `t_5c890d43`）**：fast 档 986 → **987**（+1 = 门 6 汇总行「两个版本 token」用例 `tests/verify-docs.test.ts`），且门 6 汇总行新增 `ai-sdk 7.0.173 自检`；实跑 `Test Files 45 passed (45)` / `Tests 987 passed (987)`，门 6 绿（master `e1eadd4`+ 之上，2026-11-24 00:2x）；**扩展点预留卡 `t_50a0b6c4` 落地后重钉（2026-11-24 PM 复测）**：987 → **1019**（+32 = 新建 `tests/extension-points.test.ts`：4 个插入点文件 × 接口/锚点断言 + `docs/extension-points.md` 矩阵与磁盘文件一一对应守卫），文件数 45 → **46**；首屏 191,676 → **192,085 B**（+409 = 页 6/9 两栈 `scenario.ts` 各 +4 行注释随 registry 进入口 chunk）；**代码页签反相填充卡 `t_3f7d2fb0` 落地后重钉（2026-11-24 PM 复测）**：首屏 192,085 → **192,156 B**（+71 = 入口 CSS `index-DW28TMNU.css` 4,725 → 4,792 的新 token 与注释，`index.html` 240 → 244），测试基线仍 **46 / 1019**（未新增用例）；worker 59,189 / framework 471,415 两数**一字未变**EXIT=0（耗时随负载浮动）——这一档的**零外呼是断言不是承诺**（`tests/mock-no-egress.test.ts`：mock 档跑完 base/react 手写栈，`fetch` 调用数 = 0 且 `terminatedBy === 'completed'`）；真模型档 = `pnpm verify` 额外跑 `pnpm test:live`（= `vitest run --config vitest.live.config.ts --bail=1 --reporter=verbose`）→ `Test Files 1 passed (1)` / `Tests 2 passed (2)`（真跑 1 条 + 硬闸门 1 条），EXIT=0，证据行 `live: page=base/react stack=langgraph fetch_calls=1 ms=3186 terminatedBy=completed` + 通道库计数行 `live: calls=1 promptTokens=187 completionTokens=226 failures=0 elapsedMs=10462 models=qwen3.8-flash×1`（`ms` / `elapsedMs` 随负载浮动）（`ms` 随负载浮动；覆盖 **1 页 × 1 栈**，口径边界见 §5.2）。**原值 → 新值 + 原因**：**32 文件 / 689 条**（单档 `pnpm verify`，2026-11-13 实测记录）→ fast **45 文件 / 974 条** + live **1 文件 / 1 条**；原因 = `269dfa8` → `6230e66` 之间 master 收了双栈改造全程（K1–K10：20 页 × 2 栈实现与结构快照、ctx 数据面、按栈选 worker、增量导入 UI、后端 `server/`），`tests/**` 新增用例文件，再由 `6230e66`（`test(gates): split verify into fast (mock, zero egress) and live (real-model smoke)`）把 `verify` 拆成 fast / live 两档。净增 13 文件 / +285 条（fast 档对拆档前单档基线之差），**本卡未做逐文件归因**。同档实跑的构建与体积：`pnpm build` → `✓ built in 922ms`；三份 gz（`node scripts/bundle-report.mjs`，report-only EXIT=0）首屏 **192,156 B（187.65 KiB）** = `index.html` 244 + 入口 JS 187,120 + 入口 CSS 4,792（页签反相填充卡 `t_3f7d2fb0` 落值；原 192,085 / 240 / 4,725）、worker **59,189 B（57.80 KiB）**、框架 chunk **471,415 B（460.37 KiB）**；`gzip -9 -c dist/assets/*.js | wc -c` → **1,049,657 B**；入口 JS 原始 **575,522 B**（`index-q45WWLYb.js`）/ worker 原始 234,267 B / 框架原始 1,810,490 B。**体积原值 → 新值 + 原因**（§7 上一版钉值——页 18–20 卡 `wt/t_3cee10fc` @ `269dfa8` 记录——→ 本卡实测）：首屏 161,936 → 191,615（+29,679）、worker 55,073 → 59,189（+4,116）、框架 318,687 → **471,415（+152,728）**、`gzip -9` 合计 697,053 → 1,049,619（+352,566）、入口原始 421,761 → 575,433（+153,672）；最大一笔在框架宿主（原始 1,204,593 → 1,810,490 B）= 双栈改造把 `ai` 模块注入框架 worker（`7a2fc34` / `3f96ceb`）且 20 页 × 2 栈实现进其引用面；首屏 / 入口增长来自按栈选 worker、导入坞与 registry 引用面扩大。**未做逐字节归因，按实测重钉**；体积三条仍报告制、不设上限。**以下为历史链（带时点记录，原样未改写）**：**本轮原值 → 新值 + 原因（页 18–20 补页卡 `t_3cee10fc`）**：**32 文件 / 656 条 → 32 文件 / 689 条**（文件数不变、+33）。逐文件实测（同一命令 `npx vitest run --reporter=json`，两次都取 `assertionResults` 长度）：`tests/fail-fixtures.test.ts` **71 → 83**（+12：每个新页的每个标签都真的跑一遍 fail 档）、`tests/scenario-gates.test.ts` **45 → 54**（+9 = 3 页 × 3 档）、`tests/snapshot.test.ts` **36 → 42**（+6 = 3 页 × 2 类快照）、`tests/spine.test.ts` **37 → 43**（+6：按页遍历的结构不变量）；其余 28 个文件条数不变。**注**：本行上一版写的是 31 / 631，父卡 `t_fb989b82`（master `269dfa8`）已加到 32 / 656 但未重钉本表，故本条的「原值」按实测基线 32 / 656 计。**上一轮原值 → 新值 + 原因**（v6-C2c）：**31 文件 / 618 条 → 31 文件 / 631 条**（文件数不变、+13 条）= `tests/messages.test.ts` **+10**（loop 归属三判据 6 条反向 + 反向成对 1 条 + 正向同给/同缺/闭集 1 条 + 写入侧语义 2 条）+ `tests/twin-view.test.ts` **+3**（C2c：loop 嵌套 / 平面页不误标 / tool 再嵌一层）；其余文件条数不变。**上一轮原值 → 新值 + 原因**（v6 收口）：**29 文件 / 578 条 → 31 文件 / 618 条**（+2 文件 / +40 条）——**逐 commit + 逐文件实测**（两次合并各在独立 worktree 跑 `vitest --reporter=json` 取每文件条数，不推算）：`572bbb8`（merge `wt/t_fb764044` = C4fix + C5b1 + C5b2）**30 / 593**，+15 全部落在新建的 `tests/live-tolerance.test.ts`；`c37e0e9`（merge `wt/t_5d852d69` = C3b 页 17）**31 / 618**，+25 = `tests/loop-interop.test.ts` 新建 **14** + `tests/fail-fixtures.test.ts` **+4** + `tests/scenario-gates.test.ts` **+3** + `tests/snapshot.test.ts` **+2** + `tests/spine.test.ts` **+2**。**上一轮原值链**：**22 文件 / 428 条 → 29 文件 / 578 条**（+7 文件 / +150 条），**逐 commit 实测**（每笔都 detach 到该 commit 的独立 worktree 跑全量 `npx vitest run`，不推算）：① `e493137`（v6-C2a 合并）**23 / 460**（+1 文件 +32 条：新增 `tests/messages.test.ts`，`message` 闭集与 `Trace.messages` 互链）；② `bf806d9`（v6-C4 live llm 合并）**26 / 507**（+3 文件 +47 条：`tests/llm-config.test.ts` / `tests/llm-provider.test.ts` / `tests/llm-artifact-safety.test.ts`）；③ `d230157`（v6-C1 合并）**28 / 532**（+2 文件 +25 条：`tests/doc-panel.test.ts` 11 条 + `tests/ui-shell.test.ts` 14 条）；④ **C1fix `c2f09a8`（`wt/t_495fbd81` @ `e002e89`）28 / 552**（+20 条、文件数不变 = `tests/ui-shell.test.ts` 扩写：`'组数 = section 种数（3），组顺序 = section 首次出现顺序'` / `'外壳 + 四条 SplitHandle：恰好 4 个 separator，方向/分列行/tabindex 逐个正确'` / `'A 线：260 + 37px → 297px；未 begin 时 move 不消费、end 幂等'` / `'键盘微调前必须重抓基线（否则双击复位后方向键跳 56px）'` / `'入口 CSS 里 --font-body:15px、--font-code:13px 仍在（不许降级）'` 等）；⑤ **C2b `89c5b1f`（`wt/t_25d5e6ff` @ `b33ca8a`）29 / 578**（+1 文件 +26 条 = 新增 `tests/twin-view.test.ts` 26 条：`'react：两侧条数都等于 messages.length，且每条 eventIndex 指回同 seq 的 message 事件'` / `'copyPayload 就是 serializeMessages 的输出（16 页逐字节相等，且能 JSON 往返）'` / `'state 日志的每一行都能拿到 eventIndex 并按它回到事件日志'` 等；`tests/ui-shell.test.ts` 把「占位文案照卡面」那条换成「双视角面板真接线（C2b）」一条，**一删一增净 0**）。**紧接上一条原值链**：**22 文件 / 425 条 → 22 文件 / 428 条**，原因 = `d93a924`（本卡 `t_b60e91b4`）在 `tests/sandbox.test.ts` 里新增 `settleWorker()` 3 条 fail-safe 用例（terminate 被拒 / 线程迟迟不退也必须 resolve），**文件数不变**、其余文件条数不变。**再上一轮原值链**：**21 文件 / 418 条 → 22 文件 / 425 条**，原因 = `3ad7c14` 新增 `tests/sandbox.test.ts` **7 条**（门 4 五类判别器 5 + `ok→flood→ok` 重建链 1 + 连跑 3 轮指纹 1），`src/**` 零改动、其余文件条数不变。**上一轮原值链保留**：21 文件 / 416 条 → 21 文件 / 418 条，原因 = `t_a9a43b82`（`a13a075`）为 author-estimate notice 文案补了 **2 条**断言 —— `tests/verify-docs.test.ts` 单测 1 条（notice 文本包含 `src/render/banners.ts` 的 `AUTHOR_ESTIMATE_BANNER_TEXT`、且不含错字）+ `--file` CLI stdout 1 条（stdout 带该文案、`EXIT=0` 不变）；文件数与其余用例数不变（v5.17 的 19 文件 / 371 条 → v5.18 新增 `tests/banners.test.ts` 20 条 + `tests/gate6-u15-u16.test.ts` 25 条 = 416，即本次原值）。`node scripts/verify-docs.mjs --now 2026-11-08` → 见门 6 行（EXIT=0）。`pnpm build` → `✓ built in 611 / 668 / 620ms`（本版三次实跑；耗时随负载浮动）。三份 gz（`node scripts/bundle-report.mjs`，逐文件 `gzip -9`，本卡 worktree 实跑）：首屏 **146,903 B（143.46 KiB）= `index.html` 239 + 入口 JS 142,806 + 入口 CSS 3,858**、worker **54,358 B（53.08 KiB）**、框架 chunk **317,958 B（310.51 KiB）**；`gzip -9 -c dist/assets/*.js | wc -c` → **680,953 B**；入口 JS 原始 **375,249 → 376,562 B**。**本轮原值 → 新值**：首屏 146,268 → 146,903（+635）、worker 54,281 → 54,358（+77）、框架 317,883 → 317,958（+75）、合计 680,398 → 680,953（+555）；原值 = master `954596d` 同机复测，增量全在 `src/runtime/{schema,core,messages}.ts` 的归属注入与三条判据、无新依赖（门 7 白名单未动）。**体积原值 → 新值 + 原因**：首屏 **68,565 → 124,096 B**（+55,531）、worker **51,059 → 53,407 B**（+2,348）、框架 **314,648 → 316,985 B**（+2,337）、合计 **433,457 → 656,321 B**（+222,864）；逐项归因（哪一笔来自哪张卡）见 §7「v6-C1fix + C2b 补记」。**v5.19 那句「四数逐字节未变、原因 = 门 4 宿主在 `scripts/lib/` 不进前端产物」只对门 4 成立**——v6 的 `src/**` 变更是真进了产物的，故此处不再沿用；入口现为 `index-B-wsnxrr.js`。**基线抖动的如实记录（E1，历史上的现象记录；下列数字是 v5.18 原值口径 416 下的观测，不是 418 基线）**：本版多次全量 `npx vitest run`，其中 **2 次**出现失败（其余全绿，含落 master 后的复跑）——① 首跑（依赖刚装、缓存冷）`Test Files 3 failed / 18 passed`、`Tests 3 failed / 413 passed`；② 其中一次 `Tests 1 failed / 415 passed`，红的是 `tests/gate6-u15-u16.test.ts` 的「U15 变异…恢复回绿」那条；其余 6 次（含落 master 后的两次）均 21/416 绿；同文件单独跑 3/3 绿（25/25），`npx vitest run tests/banners.test.ts tests/gate6-u15-u16.test.ts` 45/45 绿。当时未能稳定复现（原假设「副本仓 + `spawnSync` 子进程抖动」），已由 `t_005e9440` 追根因并定性（**E2**，见 §6 末尾「基线抖动（已定性并修复）」条）：真因是 **vitest 默认 5s 用例预算小于端到端用例满载实测 10.8s**，门 6 判据一次都没判错；处置为 `vitest.config.ts` 的 `testTimeout: 120_000` + 门 6 CLI 的 30s `spawnSync` 上限与 `[gate-diag]` 诊断（**断言零改动**）。默认配置实跑 4/10 红（全部是 `Error: Test timed out in 5000ms.`）→ 修复后 10/10 绿（含 3 次冷缓存）、单文件 3/3 绿。**上面这组 416 口径的抖动观测数字保留为原值记录**，不代表本版基线失败；v5.19 基线 425 条下本卡全量跑 1 次 + 逐组跑 6 次（门 1 / 2 / 2b / 3 / 7 + `-u` 护栏），无红、无 `Test timed out` |

## 1. 门 1 · 事件契约不变量

真源 `src/runtime/events.schema.json`。

> v5.16 起 `llm.call` 的 `promptHash` 是**必填字段**（U11 关闭）：A13 的同输入判据从"`promptChars` 等长"升级为"同一 `promptHash`"，等长异文 / 同长重排不再能蒙过。

| 断言 | 状态 |
|---|---|
| `schema:types-in-whitelist` | ✅ |
| `schema:first-start-last-end` | ✅ |
| `schema:terminated-by-enum` | ✅ |
| `schema:handoff-target-exists` | ✅（框架页的 `from/to` 是运行时真实节点名） |
| `schema:tool-name-declared` | ✅ |
| `schema:limit-override-rejected` | ✅ API 契约：调用方不能传非默认上限。**可红证据（v5.17，G1 收口，`e6f1f5f`）**：`tests/schema-limit-override.test.ts` 7 条（①真 `execute({maxSteps:10})` 路径 ②手工 trace ③`maxSteps=41` 报实际值 ④两条负向对照：默认上限 / `limit: undefined` 不许报 ⑤`MAX_STEPS` 取自 `events.schema.json`）；变异 `sed -i '71d' src/runtime/schema.ts` → **3 failed / 4 passed**，断言 `expected [] to deeply equal ['limit-override-rejected:10']` / `:41`，恢复后 7 passed（QA 卡 `t_feba5cdb` 复核） |
| `scenario:no-maxsteps-in-source` | ✅ 页面级静态门（正则足够，**不升 AST**） |
| `schema:budget-exhaustion-typed`（**v5 新增**） | ✅ 已实现（`19d01ad`，变异可红，见 §1.1） |
| `schema:prompt-hash`（**v5.16 新增，U11 的落地**） | ✅ 已实现（`781cf3f`）：`llm.call` 必须有 `promptHash`（`src/runtime/events.schema.json` 的必填字段，`mock.ts:50` 按 `src/runtime/hash.ts` 的裸 SHA-256 填），同输入相等、改一字必变；`tests/prompt-hash.test.ts` **12 条**（①自实现 SHA-256 == `node:crypto` ②真 `execute` 契约 ③schema 真源 ④调用点钉死）。**可红证据（v5.17，G5 收口，`e6f1f5f`）**：④ 三条分别断言「调用点收到的 prompt == 原文且 `event.promptHash == promptHash(整条)`」「长 prompt 且差异落在第 10 字符之后 → 两指纹必不同（专治 `slice(0,10)`）」「真 16 页 × ok/fail 每条 `llm.call` 的指纹 == 该次调用实参的哈希（按索引对齐）」；变异 `src/runtime/mock.ts:50` 改 `promptHash(prompt.slice(0, 10))` → **3 failed / 9 passed**，恢复后 12 passed（QA 卡 `t_feba5cdb` 复核） |
| `schema:steps-under-max` | ⚠️ 降级为一致性检查，不计入门数 |
| `schema:message-closed`（**v6 C2a 新增**） | ✅ 已实现：`message` 的必填字段 = `seq/role/content`；闭集 = 必填 + `closures.message.optional`（**v6-C2c：5 个可选字段 → 7 个**：`eventIndex/parentSeq/tool_calls/tool_call_id/name/agent/loopId`），真源是 `src/runtime/events.schema.json`。未知字段报 `field-closed:message.<k>`、role 非枚举报 `message-role-enum:<v>`、`tool_calls` 形状不符报 `tool-call-field-{closed,required,string}`。**`agent` / `loopId` 三条取值判据（v6-C2c 新增）**：只写一个 → `message.loop-fields-paired`；`agent` 不是非空字符串（空串 `''` / 数字 `123`）→ `message.agent-invalid`；`loopId` 不是非负整数（`-1` / `'0'`（字符串）/ `1.5`）→ `message.loop-id-invalid`；两者同给或同缺都合法（同缺 = 老形态，不归属任何 loop）。**可红证据（本卡亲手变异，E2）**：注释掉成对判据 → `AssertionError: expected [] to include 'message.loop-fields-paired'`（`Tests 2 failed | 6 passed`），恢复后 `tests/messages.test.ts` 全绿；另两条同理（agent 取值 / loopId 取值各一条变异，红-绿各一次，恢复后 sha256 一致）。**闭集只对新类型生效**，老类型一字未改。用例 `tests/messages.test.ts`（v6-C2c **+10 条**） |
| `schema:message-link`（**v6 C2a 新增**） | ✅ 已实现：`Trace.messages` 与 `message` 事件一一互链 —— 条数相等（`message-event-count`）、`seq` 稠密 0..n-1（`message-seq-dense`）、`Msg.eventIndex` 必须取到**同一条** message 事件且 seq/role/content 一致（`message-event-link` / `message-event-mismatch`）。16 页 ok 档全量 `validate` 为空；用例 `tests/messages.test.ts`（16 条，含 3 场景的 `llm.call ↔ assistant` 窗口断言） |

### 1.1 `schema:budget-exhaustion-typed`（v5 新增，已实现 `19d01ad`）

**问题**：`terminatedBy` 只有 4 值，而"步数上限耗尽"现在报成 `error`（`core.ts:59` 抛 `steps-over-max`），
于是"预算耗尽"和"用户代码抛异常"在事件层**不可区分**。这是教程最不能含糊的一条界线——
supervisor 的典型坏法就是**零成本地烧预算**（AIM 实测：18 次 handoff、1 次模型调用、比值 1.0×）。
学习者看到 `error` 会得出"这个模式会崩"，而事实是"这个模式没有终止条件，被预算拦住"。

**裁定**：不改 enum（改动面太大），改为**要求类型化证据**：

> 任何因步数上限终止的 trace，事件流里必须有 `guard.block{rule:'steps-over-max'}`，
> 且页面文案必须写"被预算拦住"，不得写"崩溃/报错"。

`guard.block` 已在白名单（第 1 页的 `checkpoint-failed` 用的就是它），**零 schema 变更**。

**已实现（`19d01ad`）**：`core.ts` 的上限路径**不能用 `emit`** 发这条证据——`emit` 自己就是限流器
（`events.length >= limit` 时再抛一次），所以直接 `events.push({type:'guard.block', rule:'steps-over-max'})` 再抛，
`budgetBlocked` 标志位保证页面把 `emit` 包进 `try/catch` 反复调用时也只留一条。`schema.ts` 的 `validate` 增
`budget-exhaustion-typed` 判据（trace 里出现预算耗尽 note ⇒ 必须有该 `guard.block`），并把这条 runtime 收尾
从 `steps-under-max` 的计数里按位置排除（避免"超限"与"违反上限"互相误报）。`terminatedBy` enum 未改。
**变异证据（v5.15 本卡实测，16 页基线）**：删掉那行 `events.push` → `Test Files 9 failed | 2 passed`、`Tests 22 failed | 233 passed (255)`，
门 6 `EXIT=1`，3 条 `fixture.no-evidence` 精确指到 `evaluator-optimizer` / `react` / `supervisor` 的 `no_termination_condition`
（消息给出实际 `terminatedBy=error` 与事件类型列表）；恢复后 `Tests 255 passed (255)` + 门 6 绿。
（v5.14 同一变异在 12 页基线是 `22 failed | 205 passed`：失败数不变、通过数随新增四页上升——说明新页没有把这条证据的判据稀释。）

### 1.2 静态门必须绑 registry（v4 提出，已实现 `e46c93a`）

`expect(files.length).toBe(scenarios.map((s) => s.id).length)` + 逐页断言 `<id>/scenario.ts` 在扫描集合内
—— **N 由被保护对象（registry）决定，不由扫描器自己报**。
**已实现（`e46c93a`）**：`tests/scenario-gates.test.ts` 的 `scenario:no-maxsteps-in-source` 段落按此判据；
期望值表与 registry 的 id 集合另有严格相等护栏（少了 = 新页静默跳过断言，多了 = 删页留鬼）。
**变异证据（v5.15 本卡实测，16 页基线）**：从 `src/registry.ts` 撤掉页 `self-consistency` → 该段 2 failed：
页数断言 `扫到的非夹具源文件数与 registry 页数 15 不等 … expected 16 to be 15`（扫到 16 个页面源码文件 ≠ registry 15 页），
另有期望表与 registry 的页面集合不等（16 项 vs 15 项）；恢复后 `tests/scenario-gates.test.ts` **36/36** 绿。
（v5.14 同一变异在 12 页基线报 `expected 12 to be 11`；形态相同，N 仍由 registry 决定，不由扫描器自己报。）

### 1.3 消息域（v6 C2a）：`message` / `state.snapshot` 与「投影不占步数」

用户要的「开发者视角」是「由 N 个 message 组成的 message 数组，展示实际持久化存储的消息结构」。落地口径：

- **两个新事件类型**（老类型一字未改，向后兼容）：`message{seq,role,content}` 与 `state.snapshot{seq,memory}`。`role` 枚举 = `system/user/assistant/tool`；`tool_calls` 形状固定为 `{id,name,argsShape}[]`（mock 档暂时产不出来，契约先立、C4 的 live provider 落）。
- **产出通道唯一**：只有 provider（mock / live）能落消息 —— `execute` 给 ctx 工厂的 `emit` 上挂第二条通道 `record`，走它的事件不占用户步数。`state.snapshot` 由 runtime 在**每条 `memory.write` 之后**派生（页面自己 emit `memory.write` 也算）。
- **页面不能自己发投影事件**：`ctx.emit({type:'message'|'state.snapshot'})` 直接抛 `projection-not-emittable:<type>` 并收敛为 `terminatedBy=error`；页面拿到的 `ctx.emit` 还是不挂 `record` 通道的薄包装（`typeof ctx.emit.record === 'undefined'`，有用例）。否则「投影不占步数」就成了页面绕开 `maxSteps` 的后门。
- **投影不占步数**（`events.schema.json` 的 `projections` 是真源）：`steps-under-max` 的计数与 `emit` 的限流都排除它们。理由是实测出来的（E2）：`reflection` 的 fail 档当前**恰好用满 40 步**（43 条事件 = 40 条用户事件 + 预算证据 3 条），消息域若计入步数，页面会在拿到自己的失效证据之前先被预算拦住 —— 那会把「这一页怎么坏」变成「沙箱没预算」。用例：`tests/messages.test.ts` 的「19 次 llm 调用仍 completed（39 步 < 40，总事件 77 条）」。
- **页面 emit 仍按次数计步**：限流器数的是 `emit` 调用次数（不是 `events.length`），所以页面直发的事件照样吃预算；`run.start` 与旧口径一样占一格。
- **消息 ↔ 事件互链**：`Msg.eventIndex` 指回事件流下标，`validate` 强制两边 seq/role/content 一致；`Msg.seq` 由 runtime 分配（稠密 0..n-1），页面没有分配权。`parentSeq` 是树边：assistant 挂最近一条 user（就是这次请求）、tool 挂最近一条 assistant、人工通道的 user 决定挂那条 system 问句。
- **单次 llm 调用 = 一次单轮请求**：先落 `user`（prompt 原文）再落 `assistant`（回复原文），于是「assistant 消息 ⇔ `llm.call`」双向一对一。抛异常的调用没有回复，也就没有 assistant 消息（例：`routing` 的 `fixture:unmatched-prompt` 档）。
- **人工通道**：`ctx.human` 落 `system`（问句，`name:'human-gate'`）+ `user`（决定，`name:'human'`）；assistant 角色只留给模型输出，这样上面的双向一对一才成立。
- **loop 归属（v6-C2c）**：`message` 增 `agent` / `loopId` 两个可选字段（必须成对出现）。写入侧**唯一注入点**是 `src/runtime/core.ts` 的 record 通道端点 —— `handoff{from,to}` 成功落库即 `agent = to`、`loopId += 1`（回边重入天然开新 id），mock / live provider 与页面 `scenario.ts` 零改动。视图侧（`MessagePane.vue` + `src/ui/messageView.ts` 的 `messageGroups`）只按这两个字段切组：顶层 `agent==='main'`（或缺省）保持平面、零缩进；非 main 的**连续**区间包成 `[data-loop-id]` 块、块内整体缩进**恰好一级（12px）**，`tool` 行在块内再嵌一层（左边框 + 底色 + `tool: <name>` 标题）但**不加缩进**；层级**不沿 `parentSeq` 数**（它是「上一跳消息」指针，回边会绕回去）。会产生非 main loop 的页只有三页：4 orchestrator-workers / 11 supervisor / 17 loop-interop，其余 14 页全部 `agent='main'`、`loopId=0`。
- **体积**（`pnpm build` + `node scripts/bundle-report.mjs` 实测，master `210a9bb` ↔ 本卡 worktree）：首屏 gzip **68,565 → 69,250 B（+685）**、worker **51,059 → 51,702 B（+643）**、framework chunk **314,648 → 315,293 B（+645）**；增量全部是 `src/runtime/{messages,schema,core,mock}.ts` 的消息域与校验分支，无新依赖（门 7 白名单未动）。

## 2. 门 2 · 快照（钉死，不许 `-u`）

`snapshot.update: 'none'` + `.snap` 入库；`snapshot:no-obsolete`。快照只证明"没变"，必须配门 1。

**落地形态（v5.16，`af4c787`，实测见 §0.1 门 2 行）**：`vitest.config.ts` 写 `test.update: 'none'`（vitest 5.1 的
配置键名，对应文档里的 `snapshot.update`）并显式并回 `configDefaults.exclude`（`**/.worktrees/**`、`**/dist/**`
——覆盖 `exclude` 会丢掉 vitest 的默认排除项）；`tests/global-setup.ts` 在开跑前拒掉可写模式。

**更新入口（唯一）**：`SNAPSHOT_UPDATE=1 npx vitest run -u`。这是门 2 的代价，必须照付：
**任何页面文案改动都会红**，`.snap` 的 diff 必须**单独提交审阅**，不许混在业务改动里顺手消化掉。
实测（本版）：直接 `npx vitest run -u` → EXIT=1，`.snap` sha256 前后一致。

**消息域结构快照（v6 C2a；v6-C2c 追加两列）**：`.snap` 的 messages 摘要 **17 条**（`门 2 · 消息域结构（每页 messages 摘要）`；v6 收口随页 17 从 16 增至 17），每条钉一页的消息数组**结构**：`seq|role|eventIndex|parentSeq|content 非空(y/n)|tool_calls 数|tool_call_id|name|agent|loopId`（后两列 v6-C2c 追加 —— 归属漂了，版面就会把消息归错 loop）。**不钉正文** —— 正文是 prompt 与 fixture 的产物，C5 的文案改写会成批改它；这里守的是「少一条 / 角色错位 / 互链断掉」，那才是双视角面板的地基。`snapshot:no-obsolete` 的期望键集合同步 +16。实测（本卡）：`npx vitest run -u`（**不带** `SNAPSHOT_UPDATE=1`）→ **EXIT=1** 且 `.snap` sha256 前后一致；`SNAPSHOT_UPDATE=1 npx vitest run -u` → `Snapshots 16 written`，diff **+184 行 / 0 删除 / 新增 16 条**。**v6-C2c 实跑**：`SNAPSHOT_UPDATE=1 npx vitest run -u` → `.snap` **1 file changed / +116 行 / −116 行**（17 页 messages 摘要逐行换尾，`doc.md` 快照 0 变化、条数仍 35）；不带 `SNAPSHOT_UPDATE` 的 `-u` → **EXIT=1** 且哈希前后一致。**2026-11-23（K9 补账 D2，去长度耦合）**：messages 摘要的 content 列由 `${m.content.length}`（精确字符数）改为 `${m.content ? 'y' : 'n'}`（非空标记）—— 钉长度等于把「fixture 文案多一个字」也算成结构变化，而形状根本没变；`.snap` sha256 **`6aead8ef…b441e6` → `ab5ef08…6dad`**（`git diff --stat` → 1 file changed / **+139 / −139**，条数仍 **41**；`doc.md` 原文那 20 条**未动** —— 文档防漂移是门 2 的另一半，不是内容列）。**反证（E2，本卡实跑）**：给 `src/scenarios/base/routing/fixtures.ts` 的 ok 档文案加 1 个字符（`ticket=T-1042` → `ticket=T-1042!`）→ `npx vitest run tests/snapshot.test.ts` **42/42 绿**；为证明该字符真的进了消息域（不是「改了没人读」），临时在摘要末尾加一位探针 `${m.content.includes('T-1042!') ? '!' : ''}` → **恰 1 条红**（`routing messages`：`3|assistant|9|2|y!|0|-|-|main|0` vs 快照的 `…|y|…`），去掉探针 + 还原 fixture 后复绿、`.snap` 哈希不变（`ab5ef08…6dad`）。

**跨机器常量归本门管**：`performance.timeOrigin`、`process.pid`、`navigator.*` 在进程内稳定，
差分门永远看不见，只有换机器跑同一份 `.snap` 才会红。
**前提是该值被 emit 进事件流**——没被 emit 的没人知道，残余风险记在这里，不假装解决。

## 2b. 门 2b · 场景 fixture 两态

- **ok 态**：本页 ok marker 出现 + `terminatedBy === 'completed'`。
- **fail 态**：`terminatedBy === '<该 fail fixture 确定的那个值>'`（**精确值**，禁 `!= completed`）+ 本页 fail marker **作为类型化事件**（如 `guard.block{rule:'…'}`），不能只是文案含子串。
- **两态共同**：`validate` 为空、无 `fallback:used`、无 `cost_measured === true`。

**fail marker 禁止子串匹配**（v5 补）：`expect(json(trace)).toContain('x')` 会被异常消息满足——
第 1 页 `guard.block{rule}` 与 `Error('checkpoint-failed: …')` 同字符串，删掉 emit 那行测试照样绿。
断言必须读 **事件类型 + 字段**。

**落地形态（v5.16，`af4c787`）**：`tests/scenario-gates.test.ts` 的 `EXPECTED` 表每页两态各写
`terminatedBy` + **一个精确字段**（`guard.block.rule` / `step.name` / `note.text` / `note.textPrefix`），
由 `matchesEvidence` 逐事件比对；字段名有白名单（只许这四种），并另有一条「期望表键集合 == registry id 集合」护栏
（少一页 = 新页静默跳过，多一页 = 删页留鬼）。**U14（单测层子串断言）已关闭**：
`rg -n "toContain\(expected" tests/scenario-gates.test.ts` 零命中。

**覆盖分母 = 20 页**（`pattern-catalog.md` §1 的 10 行 + §2 的 10 行），**手写 17 + 框架 3**
（框架页 = 4 orchestrator-workers / 11 supervisor / 15 durable-run；页 17 loop-interop 为手写）。
**2026-11-23 更正**：本段 v5.16 的结论「`/16` 才对、`/20` 是旧口径残留」**说反了** —— `/16` 是页 18–20 落地**之前**的分母
（catalog §2 当时 6 行）；页 18–20 落地后 §2 增至 10 行，分母已是 20，§0.1 门 2b 表行的 `20/20` 才是实测真值
（依据 `tests/scenario-gates.test.ts` 的 `EXPECTED` 顶层 **20 页** + `Tests 54 passed (54)`）。判据真源是那张表，不是本段文字。
**合规例外**：页 7 structured-output 的 fail 证据是 `note{textPrefix:'error: json-parse-failed: '}` 而不是
`guard.block` —— 该页的教学点就是「这条校验连 `guard.block` 都没有」，不要把它当成规格外的破例。

**`fail_kind`（v4）**：

| `fail_kind` | 含义 | 断言期望 |
|---|---|---|
| `mechanism` | 输入与任务合法，失败来自"模式不适配任务" | 必须看到错误被传递/被拦住的结构化证据 |
| `model-uncertainty` | 该模式核心失效本就是模型侧不确定性 | `doc.md` 明写"演示模型不确定性，非模式误用"，只此一类可用 |

`supervisor` 属于 `mechanism`，其证据事件即 §1.1 的 `guard.block{rule:'steps-over-max'}`（已实现，见 §1.1）。

**范围上限**：每页 `fails_when` ≤3 标签，fail fixture 数 = 标签数。

### 2b.1 两桶审计归档（2026-11-23）

审计对象：§2b 的 20 条 **fail 态**证据。页清单与证据字段逐字取自 `tests/scenario-gates.test.ts` 的 `EXPECTED`
（`Tests 54 passed (54)`）；**标签与 `fail_kind` 逐字取自机器真源 `src/registry/fail-fixtures.json`**。
**数据不编码** —— 改 fixture 或改表，这张表都要跟着改。

**本表是两桶的唯一真源**：`tests/scenario-gates.test.ts` 的「门 2b 两桶审计」四条用例**解析本表**取桶
（[`readFileSync(GATES_DOC)` + 正则抓本表行]，与 `tests/gate7-scope.test.ts` 解析 §7 白名单同一写法）。
所以**代码里没有第二份桶名单** —— 早先 WIP 在测试里把报废桶硬编码成 `new Set([...])` 的形态已撤销：
同一事实两处维护（`5ce8a0d` 废掉的 `SCOPE_EXPANSIONS` 反模式）会让一处改了另一处漂。

**桶判据（原卡口径）**：**保留桶** = 故障由**代码路径确定性触发**（`guard.block` / 抛错 / 数据集越界 / 步数超）；
**报废桶** = 故障依赖**模型行为**（`fail_kind: model-flake` ⇒ 同一输入两次模型行为可能不同），
即「同输入两次模型行为不同」这条主张在 mock 档外不可复现、不可门禁。桶列只允许 `保留` / `报废` 两种取值。

| 页 id | 标签（fail 态） | `fail_kind` | fail 态证据（事件类型 + 精确字段） | 触发形态 | 桶 | 理由 |
|---|---|---|---|---|---|---|
| `prompt-chaining` | `no_schema_retry` | `mechanism` | `guard.block{rule:'checkpoint-failed'}`，`terminatedBy=error` | 检查点缺失 → 页面 emit `guard.block` 后抛错 | 保留 | 走的是「检查点没写进去」这条代码分支，同输入必现 |
| `routing` | `ambiguous_class_boundary` | `silent` | `guard.block{rule:'quality-gate:misrouted'}`，`terminatedBy=completed` | 错分也照样跑完 → 末尾质量门拦下 | 保留 | 质量门是页面自己的固定判据（分票 ↔ 工单线），跑完必判 |
| `parallelization` | `hidden_branch_dependency` | `mechanism` | `guard.block{rule:'hidden-branch-dependency'}`，`terminatedBy=error` | 并行分支互相覆盖 → 拦下并抛错 | 保留 | 隐藏依赖由页面代码检出，不靠模型自述 |
| `orchestrator-workers` | `unplannable_subtasks` | `mechanism` | `guard.block{rule:'unplannable-subtasks'}`，`terminatedBy=error` | 子任务不可规划 → 拦下并抛错 | 保留 | 框架页同样由页面判据触发（框架只提供图运行时） |
| `evaluator-optimizer` | `no_termination_condition` | `mechanism` | `guard.block{rule:'steps-over-max'}`，`terminatedBy=error` | 循环没有终止条件 → 撞预算器 | 保留 | 预算器是 runtime 的上限路径（§1.1），确定性 |
| `react` | `unverifiable_tool_result` | `model-flake` | `guard.block{rule:'unverifiable-tool-result'}`，`terminatedBy=error` | 工具结果无法核验 → 拦下并抛错 | **报废** | `fail_kind: model-flake` —— 真实模型下「这次是否给出可核验的结果」依赖模型行为，同输入两次可能不同 |
| `structured-output` | `no_schema_retry` | `model-flake` | `note{textPrefix:'error: json-parse-failed: '}`，`terminatedBy=error` | `JSON.parse` 抛错，**没有任何 guard 接住**（本页教学点） | **报废**（合规例外） | `fail_kind: model-flake` —— 「模型这次是否输出坏 JSON」是模型行为；证据形态本身仍是 runtime 收尾写的具名 note |
| `memory` | `no_eviction_policy` | `silent` | `guard.block{rule:'quality-gate:stale-memory'}`，`terminatedBy=completed` | 读到过期记忆仍作答 → 质量门拦下 | 保留 | 过期判定由数据（记忆时间）与页面判据决定 |
| `guardrails` | `stale_rule_definition` | `mechanism` | `guard.block{rule:'stale-rule:order-id-format'}`，`terminatedBy=error` | 旧格式规则误杀合法单号 → 拦下并抛错 | 保留 | 规则集是写死的，误杀可复现 |
| `hitl` | `approval_fatigue` | `silent` | `guard.block{rule:'quality-gate:approval-fatigue'}`，`terminatedBy=completed` | 5 次审批全放行 → 质量门拦下 | 保留 | 判据数审批通过率，不读模型态度 |
| `supervisor` | `no_termination_condition` | `null`（§2b 判 mechanism） | `guard.block{rule:'steps-over-max'}`，`terminatedBy=error` | 零成本烧预算（多次 handoff、几乎不调模型） | 保留 | 预算器路径（§1.1），框架页同形；JSON 只缺 `fail_kind` 字段，不影响证据形态 |
| `reflection` | `no_termination_condition` | `mechanism` | `guard.block{rule:'steps-over-max'}`，`terminatedBy=error` | 自评永不判通过 → 撞预算器（主档） | 保留 | 同页 5：预算器路径 |
| `self-consistency` | `correlated_samples` | `model-flake` | `guard.block{rule:'vote-disagreement'}`，`terminatedBy=error` | 多票结论不一致 → 拦下并抛错 | **报废** | `fail_kind: model-flake` —— 「这次几票是否分票」依赖模型采样行为（相关样本可能全一致） |
| `rag` | `unsupported_by_retrieval` | `silent` | `guard.block{rule:'quality-gate:unsupported-by-retrieval'}`，`terminatedBy=completed` | 无据作答 → 质量门拦下 | 保留 | 判据是「答案里的数字能否在检索结果里找到」，确定性算式 |
| `durable-run` | `non_resumable_state` | `mechanism` | `note{text:'marker:durable-run 检查点不可解析 重跑 3 步'}`（全文精确相等），`terminatedBy=error` | 检查点反序列化失败 → 抛错 + 页面具名 note | 保留 | 反序列化失败由输入形态决定；证据全文相等，重跑步数变了就得改表 |
| `cost-budget` | `unmeasured_cost` | `silent` | `guard.block{rule:'quality-gate:unmeasured-cost'}`，`terminatedBy=completed` | 成本未测量却报比值 → 质量门拦下 | 保留 | 判据是 `cost_measured` 标志与三个比值的算式 |
| `loop-interop` | `no_termination_condition` | `mechanism` | `guard.block{rule:'steps-over-max'}`，`terminatedBy=error` | 回边无上限 → 两个 loop 互相踢 → 撞预算器 | 保留 | 预算器路径；回边结构是代码事实 |
| `complaint-triage` | `same_source_judge_no_signal` | `mechanism` | `guard.block{rule:'process-change-unapproved'}`，`terminatedBy=error` | 自称已获审批、跳过 HITL 改参数 → 拦下并抛错 | 保留 | 审批状态在信封（数据）里，缺审批即拦，确定性 |
| `procurement-sourcing` | `hidden_branch_dependency` | `mechanism` | `guard.block{rule:'hidden-branch-dependency'}`，`terminatedBy=error` | 三个并行分支互相覆盖 → 拦下并抛错 | 保留 | 同页 3：覆盖由页面代码检出 |
| `equipment-triage` | `non_resumable_state` | `mechanism` | `guard.block{rule:'checkpoint-unparsable'}`，`terminatedBy=error` | 检查点写成一句人话 → 解析不出进度 → 抛错 | 保留 | 解析失败由检查点内容形态决定 |

**结论：报废 3 条 / 保留 17 条**。三条报废全部是 `fail_kind: model-flake`（`react/unverifiable_tool_result`、
`structured-output/no_schema_retry`、`self-consistency/correlated_samples`）—— 与 WIP 自述名单一致，但**依据是机器真源，
不是 WIP 的转述**（PM 2026-11-23 更正卡面措辞：用户 2026-11-22 裁定的是「门 5 降为 mock 档口径」，不等于逐条认定名单）。
**处置 = 不删 fixture、只降级标注「不作确定性证据」**：删了会把 §2b 打到 17/20 且要改 `EXPECTED` 的断言语义；
mock 档内它们仍是可复现的失败形态，只是**不能**作为「真模型上同输入必现」的证据。四条守门判据见
`tests/scenario-gates.test.ts`（覆盖全集 / 报废桶全是 model-flake / 保留桶不许有 model-flake / 本表每个标签在
`fail-fixtures.json` 里都存在且 `fail_kind` 两处一致）。

**6 条 `silent` 档证据**（`reflection` / `self-consistency` / `loop-interop` / `complaint-triage` / `procurement-sourcing` / `equipment-triage` 的专项档）同为 `guard.block{rule:'quality-gate:…'}`，不在本表 20 行内，全部落在保留桶。

**审计边界**：本表审的是「证据的确定性来源」，不是「证据是否已被真跑过」—— 后者由 §2b 的 `Tests 59 passed (59)` 兑现（本表落地时该行是 54 条，K9 WIP 转正后为 59 条）。



## 3. 门 3 · E2E（自用项目：轻量版静态门，不做 Playwright）

**用户裁定（2026-11-08）：自用项目，不做严格 E2E。** 需要真浏览器的点击/渲染断言不立项；
Playwright **未进仓库**（`devDependencies` 无、`node_modules` 无，实测），本仓库不装。

落地形态 = `tests/gate3-lite.test.ts`（`c5a8468`，**10 条用例**；`npx vitest run tests/gate3-lite.test.ts` → `Tests 10 passed (10)`），
读构建产物 `dist/.vite/manifest.json` 做静态断言，分三层：① 分页层（分母来自 `src/registry.ts`，16 页 = 13 手写 + 3 框架，
手写页不得 `import` 框架 runtime、框架页必须 `import @langchain/langgraph`）② manifest 层（唯一 `isEntry`；entry 的
`imports`/`dynamicImports` 递归闭包里**不得**出现 `worker-framework*`；框架 chunk 只准以 `assets`（`new Worker(new URL)`）挂载）
③ 字节层（手写宿主不含框架 runtime，框架宿主必须含 `@langchain/langgraph` 的 `PregelNode` 标记 —— 两侧 fail-closed，
另有一条「合成 manifest 第 3 层的框架 chunk 必须被找到」的闭包递归用例：只走一层不算数）。

**构建口径（v5.17，G2 收口）**：本门验的是**生产产物**，不是 `NODE_ENV=test` 产物。`tests/gate3-lite.test.ts` 的 `childEnv()` 剥掉 `NODE_ENV` / `MODE` / `VITEST*` / `VITE*` 再起子进程，并有一条逐字节对照用例：测试内构建的产物树必须与显式 `NODE_ENV=production` 构建**文件集相同、每文件 sha256 相等**（对照目录 `.gate3-prod-dist/` 用完即清、已 gitignore）。变异（QA 卡 `t_feba5cdb`）：`tests/gate3-lite.test.ts:67` 去掉 `|| k === 'NODE_ENV'` → **2 failed**（① `childEnv() 还带着 NODE_ENV=test`；② 两棵产物树文件集不同，entry chunk 名 `index-CE_JTMor.js` vs `index-DDos5mNi.js`）。终验复核的单变量实测差异：`NODE_ENV=test` 构建的 entry 212.81 kB / gzip 78,492 B，生产 182.59 kB / 66,180 B——虚高 **+18.4%**，这就是「验错产物」会虚报体积的量级。

三条原断言的现行处置：

| 原断言 | 现行状态 | 兑现方式 / 为什么不做 |
|---|---|---|
| `e2e:no-framework-chunk-on-handwritten` | **保留（改静态形态）** | 由本文件兑现：manifest 递归闭包 + 字节层双侧断言。**这不依赖 Playwright**，也不读网络日志 |
| `e2e:run-fail-button` | **不适用（自用项目）** | 需真浏览器点 `[data-testid="run-fail"]` 后读 `data-state` 并验证能回到 ok 态，本版不做 |
| `e2e:cost-render-matches-events` | **不适用（自用项目）** | 需真浏览器按 `data-ratio` + `data-task-id` 逐个重算，本版不做 |

**这条替代方案覆盖不到的部分（写清，不许当成已解决）**：

1. **点击层不验**：「点 run-fail 能否回到 ok 态」「按钮与 `data-state` 是否同步」没有机器断言，只有人肉点过。
2. **渲染层不验**：`data-ratio` 是否存在、页面上的数字是否等于事件流算出的数字（§6.1 规则 6「可追性」）没有门守。
3. **证据正确性不由本门承担**：本门只证明「手写页的加载路径里没有框架字节」，不证明页面行为对不对；
   行为正确性由**门 2b**（两态金值）与**门 6**（fixture 证据）承担。

**为什么第三条必须留成门**：体积门只管"文件多大"，不管"谁加载了它"。`bd581a7` 的教训是动态 import 会把框架内联进
**所有**页面的宿主（47 → 320 KB gz）；改回去一次，两个体积门全绿，手写页却悄悄涨 5 倍。静态形态用的是同一份
构建产物（`manifest.json` + chunk 字节），所以这条判据没有随 Playwright 一起消失。

**硬规则（保留）**：变化型断言必须断言**新值恰好等于期望值**，禁止 `a !== b`。人工跑过 ≠ 门。

## 4. 门 4 · 沙箱容错 5 类

### 4.1 宿主契约

`run(code, {now, seed, timeoutMs}) → {terminate(), rebuild()}`：

| # | 契约 |
|---|---|
| C1 | 超时后 `terminatedBy === 'timeout'`，宿主仍可用 |
| C2 | `terminate()` 能打断同步阻塞（不只 await） |
| C3 | `rebuild()` 后同页能再跑一次并回到 `completed` |
| C4 | 跨 run 不共享状态 |

5 类故障在**任一**宿主上按 C1–C4 断言。**状态：最小实现（用户裁定：概念优先，不做完整功能）、5/5**（`3ad7c14`，node 侧 `scripts/lib/sandbox/`；五类实测判决见 §4.2，边界见 §4.3）。
**时间线（旧记录不改写）**：先「延后（用户裁定 2026-11-08），本版不做 —— 0/5」—— 理由照原样留档：`for(;;){}` 在 node 侧直接挂死进程，没有可中断宿主就没有一条能跑的断言；后按同一裁定（「沙箱按最简实现即可，重要的是概念和实现方法，不需要实现完整功能。」）做出可中断宿主，门转 **5/5**。
**条文一条不删**：章节、5 类故障（清单见 §4.2）、C1–C4 契约全部保留，将来扩到完整沙箱（§4.3「不做」列）时按本节验收，不重签。
worker 侧只做消息桥，业务逻辑在 `core.ts`。改架构只需新增一个满足 C1–C4 的宿主，不重签本节。
**node 侧现在有可中断宿主了**：`scripts/lib/sandbox/host.ts` 把任务挪进 `worker_threads`，计时在父线程、到点 `terminate()` 杀线程，同步阻塞（`Atomics.wait` 10s）也拦得住（C1 / C2）；浏览器侧 `src/runtime/runner.ts` 仍是 Worker 宿主 + `terminate()` + 超时 `stub` 的雏形（C1/C2 形态，`rg -n createRunner tests/` 零命中 = 零测试）—— **本仓只在 Node 侧验机制**。

### 4.2 五类故障清单（v5.17 补回条文；v5.19 按用户裁定做最小实现，5/5）

> **补回记录**：本清单在 `4cae018` 里还在，自 `a833caa`（v4 重写）起从文档消失，而 §0.1 / 本节一直写「条文一条不删」——终验复核（G3）判定这句与事实不符。v5.17 按 `git show 4cae018:docs/acceptance-gates.md` **原样补回清单**；门 4 状态仍是 **延后（用户裁定 2026-11-08）、0/5**，不因补条文而改口径。**v5.19 追记**：同一裁定随后落地为**最小实现**（`3ad7c14`），状态改为 **最小实现（用户裁定：概念优先，不做完整功能）、5/5**；上一句的「0/5」是 v5.17 当时的说法，**保留不改写**（时间线：先延后 → 后按裁定做最小实现）。

`sandbox:infinite-loop` / `sandbox:sync-block` / `sandbox:throws` / `sandbox:never-resolves` /
`sandbox:emit-flood`，每类验「超时 → terminate → 重建 → 页面可继续跑」。

（原文其后一句「当前仓库只覆盖 syntax-error 与 step-limit 两类」是 v1 的现状描述，v4 起已被 C1–C4 契约与 0/5 状态取代，**不随清单补回**——补回的是清单本身，不是那句过期的现状。**v5.19 注**：句中「0/5 状态」同为 v5.17 原文，现状态见下表与 §4.3。）

| # | 故障（条文，原样） | 状态（v5.19 实测判决） |
|---|---|---|
| 1 | `sandbox:infinite-loop` | ✅ **最小实现 · 5/5**：`status=timeout` / `terminatedBy=timeout` / `events=0` / `pending=0`（三次实测 1003 ms，`timeoutMs=1000`）—— 忙循环一个事件都没发，父侧计时到点 `terminate()`。用例：`sandbox:infinite-loop → timeout + events=0（忙循环一个事件都没发）`（`tests/sandbox.test.ts`，`3ad7c14`） |
| 2 | `sandbox:sync-block` | ✅ **最小实现 · 5/5**：`status=timeout` / `terminatedBy=timeout` / `events=**1**`（三次实测 1003–1005 ms）—— 先 `emit` 过 1 条再 `Atomics.wait` 睡 10s，父侧据 `events=1` 与 infinite-loop 分开，且证明**同步阻塞**也拦得住（C2）。用例：`sandbox:sync-block → timeout + events=1（与忙循环靠事件数区分：先发过 start）` |
| 3 | `sandbox:throws` | ✅ **最小实现 · 5/5**：`status=error` / `terminatedBy=error` / `events=0` / `error=boom`（三次实测 30–41 ms）—— 同步抛出收敛成 `error`，**不当超时/成功处理**。用例：`sandbox:throws → error + 错误文本含 boom（不当超时处理）` |
| 4 | `sandbox:never-resolves` | ✅ **最小实现 · 5/5**：`status=timeout` / `terminatedBy=timeout` / `events=0` / `pending=**1**`（三次实测 1003–1006 ms）—— worker 侧先报 `pending`，父侧据此把「卡在 await」与「忙循环」分开。用例：`sandbox:never-resolves → timeout + events=0 + pending=1（卡在 await，不是忙循环）` |
| 5 | `sandbox:emit-flood` | ✅ **最小实现 · 5/5**：`status=flood` / `terminatedBy=flood` / `events=**5**`（== `maxEvents`，三次实测 32–44 ms）—— 十万条事件里父侧只收到 5 条就判 flood 并 `terminate()`，**上限先于超时**。用例：`sandbox:emit-flood → flood + events === maxEvents（上限先于超时）` |

**矩阵计数：5/5**（原 0/5）。五条指纹两两不同：`timeout/0`（infinite-loop）、`timeout/1`（sync-block）、`timeout/0 + pending=1`（never-resolves）、`error/boom`（throws）、`flood/5`（emit-flood）；另有两条结构性用例守 C3/C4：`同一沙箱连跑 ok → flood → ok（§4.1 C3/C4：坏了能重建、跨 run 不共享状态）`、`连跑 3 轮五类故障：每次返回都「已终止」，进程内零残留 worker，五类指纹互不相同`（`tests/sandbox.test.ts` 共 **7** 条）。

### 4.3 最小实现的边界（写死；别读成“完整沙箱已完成”）

用户裁定（逐字，2026-11-08）：

> 「沙箱按最简实现即可，重要的是概念和实现方法，不需要实现完整功能。」

本门证明的是**机制**（把任务挪出主线程、按时间掐断、坏了能重建、五类故障可判别），**不是隔离**。下表两列是硬边界：右列每一项都**没有实现、没有测试、没有门**，不许当成“顺手做了”。

| 维度 | ✅ 最小实现（已落地，可验） | ❌ 不做（本仓无实现、无门） |
|---|---|---|
| 执行位置 | 任务挪出主线程：`node:worker_threads` 新线程跑 `tasks.mjs` 的任务（`host.ts` → `worker.mjs`） | 进程级隔离（`child_process` / 容器 / WASM 沙箱） |
| 中断 | 父线程墙上计时，到点 `worker.terminate()`；同步阻塞（`Atomics.wait` 10s）也拦得住（C2） | CPU 配额 / cgroup / 线程优先级 |
| 重建 | 每次调用都是新 Worker（`threadId` 1→6），失败后同页可继续跑（C3 / C4） | 断点续跑、跨 run 状态快照 |
| 判别 | 五类判别器：`status` + `events` + `pending` + `terminatedBy` 四条指纹两两不同（`tests/sandbox.test.ts` 7 条） | 真实模型抖动 / 网络故障的判别（本门只判宿主行为） |
| 资源 | 无上限兜底 —— 任务只拿一个 `emit()`，不发事件就不产生数据 | **内存上限**（RSS 封顶 / OOM 前 kill）、**CPU 配额**、事件体积/频率上限（除 `maxEvents` 这一条 flood 判据外） |
| 权限 | 无 —— 任务表不碰 fs / net / 进程，**没有可越权的东西可拿** | **fs 权限隔离**、**net 权限隔离**、禁子进程、禁 `eval`：§7.1 的 `sandbox:no-net-egress` / `no-fs-escape` / `no-proc-spawn` / `resource-cap` / `run-isolated` 五条仍**预登记·未生效** |
| 宿主差异 | **Node**：`scripts/lib/sandbox/{host.ts,worker.mjs,tasks.mjs}`（`worker_threads`；放 `scripts/lib/` 是为了不撞 §7 `scope:no-server-runtime`） | **浏览器端 E2E**：浏览器对应 Web Worker（`src/runtime/runner.ts` 已有雏形），**本仓只在 Node 侧验机制**；另无**页面级回归**（点击 / 渲染 / 真页面点“运行失败”按钮） |

**为什么不做**：用户裁定“概念和实现方法优先”（上文逐字引用）；且 §7.1 五条隔离门是**条件门** —— 只有“本站公开部署且服务端执行任何外部可控输入”才触发。当前站点是静态自用项目，`scope:no-server-runtime` 仍成立（`src/**` 零 node 内置 import；本版实跑 `npx vitest run tests/gate7-scope.test.ts` → `Tests 10 passed (10)`）。

## 5. 门 5 · 两次运行等值（差分门）

**名称即边界**：证明"两次运行等值"，不是"确定性"。

### 5.1 注入契约

宿主必须注入 `{now, seed}`，**遮蔽窗口覆盖模块求值段与调用段**。

| 已覆盖 | 手段 |
|---|---|
| `Date.now` / `new Date()` | `class FakeDate extends Date`，无参构造回注入 T（`parse`/`UTC`/`instanceof` 不变） |
| `globalThis.Date.now()` | 窗口含调用段 |
| `Math.random` | `Object.create(Math)` 覆写 |
| `performance.now` | 桩 |

**补偿断言（强制）**：`determinism:no-error-exit` —— ok fixture 不许以 `error` 收尾。
凡扩遮蔽清单，必须先确认这条仍能红。

**不覆盖**：`crypto.getRandomValues`（靠差分抓到，红但非确定性）；
`performance.timeOrigin` / `process.pid` / `navigator.*`（进程内稳定 → 门 2）。

**代价**：`Date`/`Math`/`performance` 是注入物，每页 `injected_globals:` 必须写明。

### 5.2 口径边界（2026-11-23）

**差分门的保证只到 mock 档，这是物理原因不是实现借口**：真模型对同一输入的两次调用，措辞、步数、工具选择、handoff 路径都可以合法地不一样——「两次运行等值」在这种上游上锁不住任何一条能长期为绿的 `expect`。

- **本门保证什么**（`tests/gates.test.ts` 5 条 `determinism:*`，fast 档）：在注入 `{now, seed}` + §5.1 遮蔽清单下，**mock 档内**同一输入两次跑等值。这 5 条**条数不变、含义降级**：从「真模型行为保证」中摘除。
- **本门不保证什么**：真模型行为。真模型侧改由 `tests/live/smoke.live.test.ts` 的**单次完整性断言**承担（命令 `pnpm test:live`）：`fetch_calls >= 1`（真出了门）、`terminatedBy === 'completed'`、事件流无 `llm-fallback` 留痕、`validate()` 为空、`llm.result.model !== 'mock'`（另有事件非空、messages 非空且正文非空）。它证明「出了门真能把一页跑完」，**不证明两次跑等值**。
- **覆盖面照实写明**：live 只覆盖 **1 页 × 1 栈**（`base/react` × langgraph），**不是 20 页保证**；其余页面/栈型在真模型档没有任何断言。
- 取数命令：`pnpm test:live`（2026-11-23 实测 → `live: page=base/react stack=langgraph fetch_calls=1 ms=3823 terminatedBy=completed`、`Tests 1 passed (1)`、EXIT=0）；`npx vitest run tests/gates.test.ts` → `Tests 10 passed (10)`。
- **注入档全量两次等值（2026-11-23，本条补的是覆盖面不是新口径）**：`tests/scenario-gates.test.ts` 的「门 5 的替代判据」用例把 **20 页 × 各自档位**（ok / fail / failSilent）各跑**两次**，
  断言 `events` 与 `terminatedBy` **逐字段相等**，并对组合数设下限（一档都没跑 = 这条判据没有对象）。它仍在 mock / 注入档内，**零模型调用**；
  与上面 5 条 `determinism:*` 的区别是覆盖面（全页全档）与判据形态（逐字段比较，不是哈希）。真模型侧仍然**没有**两次等值保证。
- **live 通道库（2026-11-23）**：`scripts/lib/live-gate.mjs`（≤230 行）是 `pnpm test:live` 的**唯一**通道实现 —— 把 `/api/llm` 映射到上游兼容端点、
  进程内计数（调用数 / token / 耗时）、`GATE_MODE !== 'live'` 时**发请求前**抛错（硬闸门，见 §6.0 入口契约的 fast 档零外呼）。
  它**不**服务 `verify`，**不**做全量档 / 限流 / 进程内缓存 / 花费估算（裁定 A）；`GATE_MODEL_CALLS_LOG` 只记次数，不记 prompt 与回复。

## 6. 门 6 · 文档（三档）

| 档 | 时机 | 内容 | 阻塞 | 实现状态（v5.18 实测） |
|---|---|---|---|---|
| 离线 | PR | front-matter schema / `verified` ≤90 天 / license 机器来源 / **`doc.md` 正文相对链接可解析** | 是 | ✅ `e31dbdc`；相对链接 `1fbd32d`（`docs=16/16`、`相对链接 2 条 / 违规 0 条`）；**分母双向闭合 `e6f1f5f`**（G4：`page.unregistered` / `links.page-missing` 各一个方向，变异见 §0.1 门 6 行）；**v5.18 起同一趟还跑 U15 `措辞=` 与 U16 `framework=` 两个 token**（实测 `措辞=16 页/命中 0`、`framework=3/3（langgraph 1.7.2）`） |
| 路径触发 | PR 改到 `doc.md` | 只跑改动文件里的源（≤4 URL） | 是 | ✅ `781cf3f`（U1 前半关闭）：`--file <doc.md>` 真缩源，实测 `sources=1/1（路径触发·只跑本次文件的源）`；全量档对照 `sources=16/16` |
| 在线全量 | nightly | 全量源（真取网） | 否，红则**该页写 `stale:` + cron 通知**（本仓无 issue 通道，见右） | ✅ **U1 后半关闭（v5.18）**：命令 `node scripts/verify-docs.mjs --online --now-today`（= `pnpm gate:docs:online`）。**本版真取网实跑**：`sources=16/16（在线·GET ok 16/fail 0）`、`EXIT=0`、**18.73s**（父卡 `t_c99445b5` 另跑 5 次绿：14.02 / 14.53 / 14.62 / 14.75 / 17.72 s，中位 14.6s；主仓同命令 14.75s）。**调度面**：hermes cron job **`0392d77e275a`**「门 6 在线全量 nightly（agent-patterns-lab）」，`40 22 * * *`（Asia/Shanghai，每天 22:40，错开 22:30 的 honcho 窗口），`no_agent`（不跑 LLM），脚本 `~/.hermes/scripts/gate6-online-nightly.sh`（入口 `~/.hermes/profiles/dt-pm/scripts/gate6-online-nightly.sh` 转发），日志 `~/.hermes/logs/gate6-online-nightly.log`（每次追加 `HEAD=<sha>` + 门 6 全文 + `EXIT=`；加了复核后同一次调度可能有两段，头部分别是 `RUN=1` / `RUN=2-confirm`），**单次最坏 ≈485s**（16×(15s×2 重试+0.3s)）、含复核最坏 ≈970s（job 未设额外 `max_runtime`，超时只可能来自调度器默认值）。**投递目标** `feishu:oc_1a79116b01e33c2e39852cddc063e2ce`（dt-pm 与用户的 1:1 会话）：22:41 首次调度按默认 profile 的群 chat 投递**失败**——`[230002] Bot/User can NOT be out of the chat`（机器人不在那个群里）→ 已改到 1:1 会话，并用一次性自测 job 验证投递 `last_status=ok`（自测 job 已删除）。**装配自测（E1，含 cron 裸环境 / 手动 `run` / 调度器自动首跑 / 抖动的两个分支）**：① 裸 cron 环境（`env -i PATH=/usr/bin:/bin`）跑一次 → 绿、stdout **0 字节**、日志落完整条目；② 22:39:26 手动 `run` 一次 → `last_status=ok`、日志 `HEAD=fb5d896` + `EXIT=0`；③ **22:41:20 按 `40 22 * * *` 自动触发的那次是红的**：`reflection/doc.md` 的 `sources[0].url` 报 `TypeError: fetch failed（已重试 1 次）`、`sources=16/16（在线·GET ok 15/fail 1）`、`EXIT=1`，而前后 22:35 / 22:37 / 22:47 三次同源 `GET ok 16/fail 0` → **网络层假红实例**；④ 因此 wrapper 加了**复核一次**：首跑红则同一命令再跑一遍，**两次都红才推通知**，两次全文都进日志（`RUN=1` / `RUN=2-confirm`）；实测抖动分支（副本仓先弄红、15s 后自动还原）→ 首跑 `EXIT=1`、复核 `EXIT=0`、stdout **0 字节**（不打扰）；⑤ 双红分支（副本仓保持红）→ stdout 出 `[gate6-online] … FAIL（连续 2 次红，已复核）` + `门 6：` 汇总 + 违规行 + 处置提示（wrapper 恒 `exit 0`，失败靠 stdout 通知，不伪装成引擎错）。**失败时的行为**：本仓**没有 issue 通道**（无 `.github/workflows`、无 issue bot），「红则开 issue」在本仓**不存在**；替代形态 = **cron 把失败行推给用户 + 人工给该页写 `stale:`**（横幅由 `tests/banners.test.ts` 静态断言守，见本节末）。失败路径父卡双证：DNS 不存在 → `EXIT=1` + `GET ERR` + `issue source-unreachable page=routing file=…` + `stale …` + 违规 `:1:sources[0].url`（15.236s）；真 404 → `EXIT=1` + `GET 404`。**已知噪声（v5.18 实测，正是为此加了复核）**：取回偶发 `TypeError: fetch failed` —— 同一批 16 源在 22:35 / 22:37 / 22:47 三次全 200，而 22:41 那次 1 个源失败、约 6 分钟后同一 URL 又 200（`doc-sources.mjs:64` 丢掉 `cause.code`，分不清 DNS 写错与本机断网）；同源 URL 也未去重（16 GET 可降到 7），同 host 连打是噪声源之一。所以：**单次红只说明「可能失效」**，wrapper 的复核把「首红即绿」判为抖动（不打扰、只留日志），**连续两次红才推通知**，人再判「源真失效 → 写 `stale:`」还是「网络问题 → 修网络」。**禁止**：拿 `--online --dry-run` 或离线档当 nightly（源全坏也 `EXIT=0`，父卡实测假绿）、裸 PATH 起跑（`node` NOT FOUND）、指向 `.worktrees/**`、用 `--now` 钉死日期、为回绿删 `sources` 条目 |

`license: unknown` 合法（须有 `license_source: none-found`，该行标 ⚠️）。

**ai-sdk 栈的 no-retry 守卫归谁（2026-11-23，K9 补账 D3 入档）**：门 6 的 `framework=` 扫描集合 = registry 里
`runtime: 'framework'` 的 **3 页，全是 langgraph 栈**（4 orchestrator-workers / 11 supervisor / 15 durable-run）；
**ai-sdk 栈页的 no-retry 守卫不在这个集合内** —— 它落在 `tests/dual-stack-pages.test.ts:133` 的**正面锚点**
（ai-sdk 栈源码必须显式 `maxRetries: 0`，因为 `ai` 默认重试 2 次会静默违反「重试次数 = 1」）。
所以门 6 对 ai-sdk 栈只承担**版本自检**这一半：汇总行写出已装 `ai` 的版本（`node_modules/ai/package.json`，
读不到即 fail-closed），**不替这一栈判重试次数**。不要把这句读成「ai-sdk 栈没人守」——守它的是
`tests/dual-stack-pages.test.ts` 的那条正面锚点，门 6 只补版本。

**门 6 汇总行的两个版本 token（2026-11-23 起）**：`framework=已扫/分母（langgraph <ver>；ai-sdk <ver> 自检）`。
两个版本都读**已装包**的 `package.json`（`scripts/lib/framework-determinism.mjs` 的
`checkLanggraphRetryMechanism` / `checkAiSdkPackage`），因此升级依赖那天汇总行会跟着变；写死版本号会让升级日变成假红，
`tests/verify-docs.test.ts` 的「汇总行必须同时带 langgraph 与 ai-sdk 两个版本 token」按实测值比对。

**`stale:` 必须渲染横幅（v5.18 钉死文案，U6 关闭）**：页级横幅文案**逐字**为
`本页来源已过期（stale），请以最新源为准`（真源 `src/render/banners.ts` 的 `STALE_BANNER_TEXT`），
渲染位置 `src/App.vue`（`</header>` 之后、内容区 `.grid` 之前），钩子 `data-testid="stale-banner"`。
**触发判据与门 6 的 notice 同一条**：页 `doc.md` front-matter 写了 `stale` 且不是 `false` / `null` ⇒ 必须出横幅
（`stale: 2026-10-01` 这种日期形态也出，宁可多提示一条）。
**兑现方式 = 静态断言**（`tests/banners.test.ts` **20 条**，`3c50361` + `aeb650d` + `fb5d896`），**不再「靠门 3」**——
门 3 已按用户裁定降级为静态轻量版（不跑浏览器），所以横幅改由三层断言守：
① **判据层**（纯函数 `bannersFor` / `frontOfDoc`，合成 front-matter 进、横幅数组出，含 `false` / `null` / `undefined` 反例）；
② **接线层**（读 `src/App.vue` 源码：必须 `import` 并调用 `bannersFor`、两个字面量 `data-testid` 都在、文案**不许**在模板里复制第二份）；
③ **构建产物层**（`vite build` 到临时目录后，入口 chunk 里必须能搜到这两句文案与两个 `data-testid`）——
「函数写好了但模板没接线」在第 ③ 层红。
**变异（v5.18 本卡自跑 E2）**：只删 `src/App.vue` 里 `stale-banner` 那一段、保留 `bannersFor` →
`Tests 2 failed`（`expected '<script setup lang="ts">…' to contain 'data-testid="stale-banner"'` +
`入口 chunk 里没有 stale-banner：模板那一段被删了或没渲染`），恢复 → `Tests 20 passed (20)`。
**边界照实写**：现网 16 页**没有**任何一页声明 `stale`，横幅在真页面上从未渲染过（用例全用合成 front-matter）；
`tests/banners.test.ts` 有一条「事实锚」：哪天某页真加了声明，那条会红并要求同步，这是刻意的，不是漏测。

**必填字段**：`fails_when:`（1–3 标签）、`fail_kind:`、`injected_globals:`、`cost:`（见 §6.1）。

**`injected_globals:` 的闭集与相等要求（v5.16，`95324d5`）**：取值只能是
`Date` / `Math` / `performance`（门 5 §5.1 的遮蔽清单），且必须**等于**该页 `scenario.ts` 实际引用到的注入源 ——
**多写、少写都红**（`injected.orphan` / `injected.missing`）。判据来自 sucrase 词法器扫页面源码的 token：
字符串、注释、模板串、对象键、类型位置、他人属性上的同名标识**不算**引用（例如 `obj.Date` 不算用到全局 `Date`）。
词法层解析不出来即 `injected.parse` fail-closed。
**已知边界（保守方向，`t_a258adf1` 申报）**：判据是「源码引用」而非「运行时执行到」——`if (false) Date.now()` 也算使用，宁可要求多声明。这是刻意的 fail-closed 方向，不是缺陷。

**报告口径**：`gate:docs` 在 `--now-today` 下按真实日期判过期，所以**绿只对输出里那行 `now=` 有效**。
引用门 6 结论必须连 `now=` 一起引用；同一提交 90 天后无声变红是日历触发，不是 flake。

### 6.0 入口契约（PM 定，实现只能对齐）

| 项 | 值 | 约束来源 |
|---|---|---|
| 脚本 | `scripts/verify-docs.mjs` | 两页 `doc.md` front-matter 注释已写死此路径（工件先承诺，实现对齐） |
| 命令 | `pnpm gate:docs`（独立二进制） | 文档红不得表现成单测红；红因要看 `file:line:field`，不是 vitest 堆栈 |
| 唯一阻塞入口 | `pnpm verify = gate:docs && pnpm verify:fast && pnpm test:live`；`pnpm verify:fast = test:fast && gate:docs && build && gate:bundle`、`pnpm test:fast = vitest run --exclude 'tests/live/**'`（**2026-11-23 同步 `package.json` 实测值**：`6230e66` 把入口拆成 fast（mock 档，零外呼）+ live（真模型烟测）两档，v5.16 原口径 `test && gate:docs && build && gate:bundle` 自此失效；`gate:bundle` 仍是**报告制**，只打印体积、永不因体积失败） | 现无 `.github/workflows`，不存在 CI 口径，故先定本地单入口 |
| 退出码 | 违规 **非零**退出，禁止只打日志 | 没有退出码的门 = 没有门 |
| 单文件 | 支持 `--file <doc.md>` | 路径触发档要求只校验改动页 |
| 报错格式 | `file:line:field` | 可定位 |
| 词表 | 从本 catalog §3 **解析**，禁止硬编码副本 | 硬编码等于把词表漂移从文档搬进代码 |
| 时钟 | `--now <ISO>` 注入，且**禁止 shell 拼接**（`$(date -I)` 在 Windows 直接失败）；入口改用脚本内 `--now-today`，由脚本解析当天日期并**固定打印** `now=YYYY-MM-DD` | `verified ≤90 天` 若读真实时钟，门 6 自己不确定，与门 5 的注入原则冲突；跨平台由脚本承担，不由 `package.json` 的 shell 方言承担 |
| 缺省语义 | 不传 `--now` 也不传 `--now-today` → **跳过**过期检查并打 notice，脚本永不隐式读时钟 | 同一份 doc 在任意日期结论一致，`verified: null` 不产生假红 |
| flag 冲突 | `--now` 与 `--now-today` **同时给** → 用法错误 **退出码 2**，不猜谁优先 | 两路日期来源冲突时选一个就是替用户下结论 |

**2026-11-23 裁定 A（用户裁定，收窄「唯一阻塞入口」的档位）**：K9 门禁口径第 5 条里
「`pnpm verify` 默认 = **真模型全量档**（限流 + 进程内缓存 + 首败即停，5–40 分钟）」**作废**。
现行 = `verify = gate:docs && verify:fast && test:live`，其中 `test:live` 覆盖 **1 页 1 栈**（`react` × `langgraph`），
只证明「通道通」，**不是 20 页 × 2 栈的真模型保证**。因此 **K9 验收合同 2 的「缓存命中数 / 花费估算」也随之不适用**
（没有缓存层、没有批量真跑），**不追补**。理由一句话：自用项目 YAGNI —— 全量真模型档每次 5–40 分钟且烧钱，
收益不足以覆盖成本（用户裁定）。**别把这条读成「验证变松了」**：mock 档的断言一条没减（§0.1 测试基线两档里的 fast 档），
减掉的只是「用真模型把同样的 20 页再跑一遍」这一步。

**反向门**：catalog §3 与脚本解析结果不一致时也必须红（一条测试即可），否则"词表真源"随时会分家。
**反向门第二层**（TM 加，PM 认）：catalog **§1/§2 表格里的标签必须 ⊆ §3 词表**。这两处曾各自漂移一次（§2 写 `unclear_agent_boundary`、页上写 `no-termination-condition`），现在由机器守；`verifyCatalog` 不依赖被校验的 `doc.md` 是否存在。

**用例下限**：字段缺失 × 值非法 × 词表外标签 × 过期 `verified` 四类都必须各有一条红用例；只测"值非法"不算实现。

**已生效的收紧项**（确定性检查，PM 认，实现与本节同步）：

| 规则 | 判据 |
|---|---|
| `measured:false` 时 `range[0] == range[1]` | 红（单值等于宣称实测） |
| `unit: token-ratio` | 必须 `measured: true`（mock 阶段只准 `char-ratio`） |
| 未知 front-matter 字段 | 红（新增字段先改本节） |
| `license: unknown` | 必须配 `license_source: none-found`，且打 ⚠️ notice |
| `--fail-map <json>` | **仅测试注入面**：默认必须读 `src/registry/fail-fixtures.json`；`gate:docs` / `verify` 里**不得出现**该 flag；不满足即红（防"交一份手写好表骗绿"） |
| JSON 类违规定位 | `line` 恒为 `1`，定位以 `field` 的 JSON 路径为准；同一文件多条按 `field` 字典序输出。**不加行号索引**：JSON 重排一次行号全变，行号只是"精确"的错觉 |

### 6.0.1 U2 验收判据（fail fixture 层，PM 定）

**"演示过"的判据化定义**：一条标签算**演示过它会坏**，当且仅当存在一次**门侧独立执行**产生的 trace，
在剔除 fixture 自带 `expect` 字段之后，仍满足该标签的规范证据。只有 doc.md / JSON 里的文字、没有 trace 的，一律算**声明**。

| # | 断言 | 违规码 |
|---|---|---|
| A1 | `∀` 页 `∀` 标签 ∈ `fails_when`：映射表里有条目 | `fixture.tag-missing` |
| A2 | `∀` 表条目：该标签确实在该页 `fails_when` 里（无死条目） | `fixture.tag-orphan` |
| A3 | 证据 `kind ∈ {terminatedBy, guard.block, note}`；`expect` 一律不采信 | `fixture.evidence-kind` |
| A4 | `∀` 证据在**门侧实跑**的 trace 上成立 | `fixture.no-evidence` |
| A5 | `mechanism` / `model-flake` ⇒ 必须有 `terminatedBy ≠ completed` | `fixture.evidence-weak` |
| **A6** | **`silent` ⇒ 必须有 `guard.block{rule:'quality-gate:*'}` 且 `terminatedBy == completed`**；doc 的 `fail_kind` 含 `silent` ⇒ 该页至少 1 条 silent 形态条目 | `fixture.evidence-kind` |
| **A7** | 跑了 fixture 层的仓库内页：`实跑标签数 == Σ 这些页 fails_when 条目数`；跳过时必须显式标 `skipped`，**不得与"跑了但 0 条"共用同一句话** | `fixture.coverage-mismatch` |
| **A8** | 不带 flag 时读的是 `src/registry/fail-fixtures.json`；入口（`package.json`）禁 `--fail-map` | `fixture.map-override` |
| A9 | 变异测试：真表任一 `rule`/`contains` 改一字 → 必红，改回必绿 | 用例 |
| A10 | `guard.block` 的 `rule` 精确匹配，不接受前缀/子串 | `fixture.no-evidence` |
| **A11** | **多档页**：同页不同标签可各绑一条 fail fixture。`fixture` 取值扩为 `/^fail[A-Za-z0-9]*$/`（`fail` = 通用档，`failSilent` 等 = 该页专项档），必须与 `fixtures.ts` 的导出同名；trace 按 `(pageId, fixture)` 建键，`checkEvidence` 按标签自己的 `fixture` 取 trace；**对称覆盖**：doc 的每个 `fail_kind` 值至少有一条标签归属该档 | `fixture.tone` / `fixture.no-evidence` / `fixture.evidence-kind` |

**实现状态**：A1–A8、A10 已实现（`5f05a3e` + `90bac1f`，A6 正面判据用仓库副本 + 独立 silent 页验证，`fixtures=3/3` 绿）；A9 已实现（`tests/verify-docs.test.ts` 变异用例）；**A11 + A7.1 已实现并合并**（`442bcee`，PM 于 `9d164d0` 合并后重跑：8 文件 / 117 条、门 6 `fixtures=2/2` 绿）；**A12 已实现并合并**（`20e1fe6`，合并 `8851005`：`guard.block` 改 `isStr(ev.rule)` fail-closed + `mechanism` 加 `hasLocator` 下限，空壳在形状层与形态层各拒一次；`tests/mechanism-locator.test.ts` 4 条含旧实现对照）；**A13 已实现并合并**（v5.12，`f453e1c` → 合并 `6495a97`）：`scripts/lib/fail-fixtures.mjs` 的判别器闭集 `FLAKE_DISCRIMINATORS` + `diffSet` / `sameInput` + `checkFlakePairs`（A13.1–A13.6，报错打印实际 `D`）、`tones` 并入 `also` 对照档（trace 键仍 `(pageId, fixture)`）、`tests/flake-pair.test.ts` 17 条（四类新红 + 绿 + `diverges` 改一字变异 + 端到端 `pair-identical`）、页 6/7/13 三页与 catalog §1 行 6 第二标签；PM 复跑 10 文件 / 156 条、门 6 `fixtures=6/6` 绿，并把同一批反例喂给旧实现（全绿）确认判据确实是新的。

**A7.1 的分子与守恒口径（PM 裁定，`5e2c9bd` 后续补，依据 QA/TM 双向实测）**：

- **M = 该次检查的声明标签总数；N = 有 trace 的标签数**。分子**不是** fixture 数——`fixtures=` 这个数字唯一的存在理由是"每条标签都被演示过"，退化成"跑了几个 fixture"就失去意义。
- **守恒断言（v5.8 定为最终口径）**：出现 N<M 时，**归不上任何码就红**（`fixture.coverage-mismatch`），归得上就不另报。这就是 A7 的守恒断言本身，**已实现**（`442bcee`）。
  - v5.7 曾把它改写成"归因等式 `ran + Σaccounted === expected`"，理由是 QA 追码后判定"无归因分支端到端不可达，等于死断言"。**该前提已被证伪**：`verifyFailFixtures` 的 `runPage` 是注入面，`runPage → undefined`（fixture 导出跑完不返回 trace）会产生 `ran=0 / expected=1` 且**不抛错、不报 run-failed** 的差额，正是"无归因"形态；`tests/multi-tone.test.ts:299` 就是这么构造红用例的。既已可红，归因等式降级为**可选加固**（它能额外抓"重复归因"，即 Σaccounted 超过差额），当前**不列为待办**，理由是无观测到的重复归因缺陷（YAGNI）。
  - 教训写在这里，因为它会被再犯：**"分支不可达"必须用"能否构造一条真实路径"证伪，而不是用"现有代码里没有这条路径"证明**——注入面本身就是路径。

**A11 落地细则（TM 卡 `t_d26af09e` 按此实现，六条都是硬约束）**：

1. `fixture` 值闭集 = `/^fail[A-Za-z0-9]*$/`（`ok` 不收，`fail-xxx` 连字符不收）；须与 `fixtures.ts` 的同名导出对应。
2. trace 键 = `(pageId, fixture)`。**同绑一个 fixture 的多个标签共享同一条 trace**——这是正常语义不是缺陷：它们的证据必须能被同一条 trace 同时满足；作者撞上时按此改标签或拆 fixture，不要报 gate bug。
3. `checkEvidence` 按**标签自己的 `entry.fixture`** 取 trace；取不到 → `fixture.no-evidence`（说明该档没跑）。
4. **对称覆盖**（H2 裁定：签进 A11，不记 U9）：doc 的**每一个** `fail_kind` 值都必须至少有一条标签归属该档。**注意已有的一半别重做**：`checkKinds` 里 `entryKinds = 'fail_kind' in entry ? … : pageKinds.length === 1 ? pageKinds : []` 已强制**多值页条目显式写 `fail_kind`**（缺省继承只对单档页生效），所以不存在"继承整页导致互斥失效"的洞；A11 只需补剩下那一半——"每个 `fail_kind` 值至少有一条标签归属该档"（`pageKinds` 已在手上）。
5. `run-failed` 粒度 = `(pageId, fixture)`，**只扣除该档绑定的标签**，同页其它标签照常取证（N 按标签计）；报错**定位指向该页 `fixtures.ts` 的导出**（`field: export:<fixture>`），不再指向 `doc.md`——现在那句 `doc.md:1:fixtures ✗ … fixtures.ts 里没有导出 "fail"` 把缺陷指到了没有缺陷的文件上。
6. 单档页行为不变：`442bcee` 落地后现有 2 页仍须 `fixtures=2/2`。

**A12（PM 裁，v5.9）：`mechanism` 必须有定位证据，且 `guard.block` 的匹配 fail-closed**

- **根因在 `:54`**：`evidenceHolds` 的 guard.block 分支是 `(!ev.rule || e.rule === ev.rule)`——缺 `rule` 就退化成"有一种 guard 拦过"，与它上面 `:53` 的注释（"「有一种 guard 拦过」不是证据"）相反。**先 fail-closed**（删 `!ev.rule || `），再加下限；顺序反了的话，新下限自己能被 `{kind:'guard.block'}` 这种空壳满足。
- **下限（只管 `mechanism`）**：`mechanism` 条目除 `terminatedBy ≠ completed` 外，至少一条**定位证据**：`guard.block`（`rule` 必填）或 `note`（`contains` 必填）。现状 `:276–285` 只要求"崩了"，不要求"怎么崩的"；14 页待写，最省事的过法就是让 mock 抛错——这是 silent 侧那个洞的镜像。实测：把 `prompt-chaining` 条目的 `guard.block` 删掉只留 `notEquals`，门 6 绿（`fixtures=2/2`，EXIT=0）。
- **`model-flake` 不框**（理由用 dt-aim 的更正版）：`evidenceHolds` **能**表达 flake 形态（`note{contains}` 在=白名单内），真正的问题是**单条 trace 证明不了抖动**——同输入两次不同结果需要**trace 对**，现格式一档一条。这是格式扩展（设计卡），不是规格一句话。登记 **U9**；第一批**不碰** §9.1 里的 model-flake 页（6/7/13）。
- **零回归**：现仓两页本来超下限（`prompt-chaining: guard.block{rule:checkpoint-failed}`、`supervisor: note{contains:steps-over-max}`），两条都是 TM 与 dt-aim 各自独立读 registry 核过的，不是互引。（v5.13 起 supervisor 的证据已随 §1.1 落地升级为 `guard.block{rule:'steps-over-max'}`；此句保留 v5.9 时点状态。）

**A13（PM 签，v5.11）：`model-flake` 必须有可判别的对照证据（pair），且差异恰好等于声明**

- **为什么单列一条**：A12 已裁定单条 trace **证明不了**抖动（`evidenceHolds` 能表达 flake 形态 ≠ 能证明两个结局不同）。这是格式扩展，不是规格一句话。判据、参考实现与三页草案见 `docs/u9/README.md`；判据非空转的证据是 `node docs/u9/probe.mjs`（6 组红绿，EXIT=0）与 `--mutate`（把第③组预期写反 → EXIT=1）。
- **字段（仅允许出现在含 `model-flake` 的条目上）**：
  - `also`：对照档名，`/^fail[A-Za-z0-9]*$/` 且 ≠ `fixture`，必须是该页 `fixtures.ts` 的导出名。
  - `diverges`：非空数组，取值 ⊆ 判别器闭集 `{terminatedBy, event-count:<结构事件类型>, guard.block.rule, outputChars}`；`event-count` 只数**结构事件**（`note` / `run.start` / `run.end` 不计）；至少含一个**结构**判别器（`outputChars` 是辅助，不得单独出现）。

| # | 断言 | 违规码 |
|---|---|---|
| A13.1 | 含 `model-flake` 的条目必须有 `also` 与非空 `diverges`；不含 `model-flake` 的条目**不得**有这两个字段 | `fixture.flake-pair` |
| A13.2 | `fixture` 与 `also` 两档都必须有 trace（按 `(pageId, fixture)` 取）；缺任一条即违例，消息必须指明是哪一档（`also` 跑不起来由 A4 既有的 `fixture.run-failed` 先报，不另设码） | `fixture.no-evidence` |
| A13.3 | **同输入**：两条 trace 的 `llm.call.promptHash` 序列公共前缀长度 ≥ 1（逐项相等；v5.16 起看 `promptHash`，不再看 `promptChars` —— U11 关闭后缺 hash 记 `null` 且不与任何值相等，fail-closed）；两档必须共享同一 `now`/`seed` | `fixture.pair-input` |
| A13.4 | 在闭集上算差异集合 `D`（排除 `note`、`runId`、`run.start`/`run.end` 计数）；`D = ∅` → 拒 | `fixture.pair-identical` |
| A13.5 | `D` 必须**恰好等于** `diverges`（集合相等，对齐 §3「变化型断言禁 `a !== b`」）；报错必须打印实际 `D` | `fixture.pair-undeclared` |
| A13.6 | `diverges` 至少含一个结构判别器；`note` / `note.text` / `event-count:note` / 整条 trace 深比较一律非法 | `fixture.pair-weak` |

**违规码语义（码 = 为什么，不是标签）**

| 违规码 | 触发 | 语义 | 修复动作 |
|---|---|---|---|
| `fixture.flake-pair` | pair 字段缺失，或出现在不含 `model-flake` 的条目上 | 单档只有声明没有对照；反向半边是：`mechanism` 不许借 pair 免掉 A12 的定位证据 | 补 `also`+`diverges`；该页造不出 pair 则改判 `fail_kind`（停机条件） |
| `fixture.no-evidence` | `fixture` 或 `also` 没有 trace | A13 的证据是**两条 trace 之间的关系**，缺一条则关系无从谈起（与 A4 同码同语义） | 把 `also` 加进 `tones` 集合；确认两档都在 `fixtures.ts` 导出且档名合规 |
| `fixture.pair-input` | `promptChars` 公共前缀 = 0，或两档 seed/now 不同 | 不是同输入对照，差异可能来自任务本身或种子，归因失效 | 两档共享同一任务输入与同一 seed/now，差异只能来自 `Fixture.llm` |
| `fixture.pair-identical` | `D = ∅` | 两档在任何判别器上一致：抖动是**声明**出来的 | 没有真实差异就不该标 `model-flake`，改 `mechanism`（要 locator）或 `silent`（要 quality-gate） |
| `fixture.pair-undeclared` | `D ≠ diverges` | 未声明的差异 = 作者不知道/不承认自己造了什么差异，证据无法归因 | 照抄报错里的实际 `D`（或消掉多余差异） |
| `fixture.pair-weak` | 无结构判别器 / 判据在闭集外 / 只有 `outputChars` | 「多一个字符就算抖动」「改一个字就算抖动」 | 把差异落到 `terminatedBy` / `event-count:<结构>` / `guard.block.rule` |

**不变量（防后续回退）**

1. trace 键不扩：仍是 `(pageId, fixture)`；`also` 只扩"要跑的档集合"（`fail-fixtures.mjs:449` 的 `tones`）。
2. `also` **不产生**标签覆盖（A11 对称覆盖仍按标签计；否则一个 `mechanism` 标签 + 一个 `also` 档就能让 `model-flake` 假装 covered）。
3. A5 仍只看主档（`also` 档不做 `terminatedBy ≠ completed`，否则 pair 退化成"两次同样的崩"）；A7/A7.1 的 `fixtures=ran/expected` 口径不变。
4. 零 `events.schema.json` 变更、零 runner / worker 契约变更、零快照变化。

**已知局限（写进门里，不许当成已解决）**：同输入判据只到**长度**（`llm.call` 无内容字段 → 等长异文 / 同长重排假绿，见 U11）；`guard.block.rule` 的语义仍靠人审（与 A12 同款残余风险）；A13 只证明「同输入 + 模型行为不同 ⇒ 可观测结局不同」，不证明真模型会抖（mock 档天花板，catalog §5 已排除）；`note{contains}` 仍可作**单档**定位证据（A12 白名单内），但**不作差分判别器**。

**登记表新增**（目标仍是"`可守·未实现` 栏空"）：

| 条目 | 可守性 | 现状与证据 | 处置 |
|---|---|---|---|
| **U10** `fixtures.ts` 里的 `expect` 字段 | **已关闭（v5.13）** | 无任何执行器消费（`fail-fixtures.mjs:115` 自己写明"fixture 自己的 expect 不算证据"，`scripts/`+`src/runtime/` grep 仅注释命中）；dt-aim 突变里 `expect: error` 实跑 `completed` 一声没吭 | **已关闭（删除 `expect`，提交 `9ec51a6`，合并 `90a66cb`）**：batch-1 删掉全部 `fixtures.ts` 的 `expect` 字段（含页 2 与 supervisor 桩），期望值只留在 `tests/scenario-gates.test.ts` 的 `EXPECTED` 表 + `src/registry/fail-fixtures.json`（唯一真源）。关闭证据（v5.13 本卡实跑）：`rg -n "expect:" src/scenarios --glob '**/fixtures.ts'` **零命中**（`EXIT=1`，无输出） |
| **U11**（v5.11 登记，**v5.16 关闭**）`llm.call` 没有内容标识，同输入判据只到「等长」 | **已关闭（`781cf3f`）** | 关闭前：`events.schema.json` 的 `llm.call` 只有 `model`/`promptChars`，等长异文 / 同长重排 / ReAct args 内容不可比。关闭后：`llm.call.promptHash` 成为 **schema 必填字段**（`src/runtime/hash.ts` 裸 SHA-256，`mock.ts:50` 写入），门 1 新增 `schema:prompt-hash`（`tests/prompt-hash.test.ts` 9 条：自实现 == `node:crypto`、同输入相等 / 改一字必变、schema 真源）；A13.3 的同输入判据改为 **`promptHash` 序列公共前缀 ≥ 1**，缺 hash 的位置记 `null` 且不与任何值相等（fail-closed，报错会点名「U11 之前的事件流没有内容标识」） | 关闭。接真模型（proxy）档时按 `promptHash` 复放对齐，判据闭集不变 |
| **U12**（新）多 `fail_kind` 页的标签数不足 | **已关闭（v5.13，PM 逐条签）** | `pattern-catalog.md` §1 每页只列 1 个 `fails_when` 标签，而 §9.1 页 1/5/6/12 是多值；`checkKinds` 互斥（`fail-fixtures.mjs:269–278`）+ A11 对称覆盖 ⇒ 多值页必须 ≥2 标签 | **收口（v5.13）**：三个多值页的第二标签全部取自 §3 现有 15 条词表（词表仍 15 条、**零新增词**），语义对应各自第二个 `fail_kind`，并已进 catalog §1：<br>· 页 6 `no_termination_condition`（v5.12，`f453e1c`）<br>· **页 1 `no_schema_retry`**（`mechanism` 侧：步间只靠自由文本、无 schema 校验与重试 → 校验点直接失败 `guard.block{rule:'checkpoint-failed'}`；`silent` 侧仍 `no_checkpoint_between_steps`）<br>· **页 5 `no_termination_condition`**（`mechanism` 侧：终止条件全挂在裁判身上、裁判永不给够分 → 撞 `steps-over-max`；`silent` 侧仍 `same_source_judge_no_signal`）<br>catalog §1 行 1 / 行 5 已在 v5.13 补齐，§9.1 备注写明第二标签对应哪一档。**页 12（reflection）已建页（`c0d6be8`）且 `fail_kind: silent` 单档 → 不需要第二标签**：v5.15 按实况收口（旧写「建页时适用同一规则」已兑现为「无需新增词、无需第二标签」，catalog §2 行 12 保持 1 个标签）。门 6 现读 `fixtures=20/20`（分子 = 16 页 20 条声明标签，v5.16 实跑），EXIT=0 |
| **U13**（v5.12 登记，**v5.16 关闭**）页 13 的 `silent` 侧无处表达 | **已关闭（`95324d5`）** | 关闭前只裁了处置（页 13 保持 `model-flake`，`silent` 侧无 fixture）。关闭后：页 13 `doc.md` 的 `fail_kind` = `[model-flake, silent]`、`fails_when` 加第二标签 `same_source_judge_no_signal`（词表零新增）、新增 `failSilent` 档，证据 = `terminatedBy: completed` + `guard.block{rule:'quality-gate:unverified-consensus'}`（由 `scenario.ts` 的算式质量门 `firstDayBelow()` 产生，不靠文案子串）；门 2b 加 silent 金值；门 6 `fixtures=19/19 → 20/20`。**变异实测（`t_a258adf1`）**：`failSilent` 的 llm 改成答对（`16`）→ 质量门放行 → `EXIT=1`，`fail-fixtures.json:1…same_source_judge_no_signal.evidence[1] ✗ 事件流里没有 guard.block{rule=quality-gate:unverified-consensus}` | 关闭。catalog §1 行 13 / §9.1 页 13 行同步为双标签双档 |

**A6 的规格依据**（PM 签，同时修订 catalog §9.1 的实现口径）：
`silent` 的规范证据是 `terminatedBy: completed` + `guard.block{rule:'quality-gate:*'}`。
因此映射表条目必须带**可选 `fail_kind`**（取值 ⊆ 该页 doc 的 `fail_kind`），证据规则按 kind 分支：
`mechanism`/`model-flake` 强制 `terminatedBy ≠ completed`；`silent` 强制上述 quality-gate 形态。
不许"每条标签一律要求 notEquals: completed"——16 页里 7 页是 silent，那条规则会让合规页**无路可走**：
要么删标签（违反 catalog §3 硬约束），要么伪造 mechanism 证据（教错失效模式，正是 §9.1 要治的盲区）。

**已知差距登记（门 6 到位 = `可守·未实现` 这一栏为空）**

登记口径：只登记**规格已写、代码未守**的条目，并标注可守性。永远守不住的条目单列在表下，不许混进来把这张表变成摆设。

| 条目 | 可守性 | 现状与证据（PM/QA 实测） | 处置 |
|---|---|---|---|
| **U1** §6 三档表：路径触发档「只跑改动文件里的源（≤4 URL）」、在线全量档（nightly 全量源） | **已关闭（v5.18：前半 `781cf3f` / 后半 hermes cron `0392d77e275a`）** | 前半：`--file <doc.md>` **真缩源**（只跑本次文件、每页上限 4 条），实测 `sources=1/1（路径触发·只跑本次文件的源）` vs 全量 `sources=16/16`。后半（v5.18 关闭）：① **真取网实跑** `node scripts/verify-docs.mjs --online --now 2026-11-08` → `sources=16/16（在线·GET ok 16/fail 0）`、`EXIT=0`、18.73s（父卡 5 次绿跑中位 14.6s）；② **调度面** = hermes cron `0392d77e275a`（`40 22 * * *` Asia/Shanghai、`no_agent`、日志 `~/.hermes/logs/gate6-online-nightly.log` 带 `HEAD=`），2026-11-08 22:39:26 由调度器真触发一次 `last_status=ok`；③ 失败路径双证（DNS 不存在 → `EXIT=1` + `GET ERR` + `issue source-unreachable` + `stale …`；真 404 → `EXIT=1` + `GET 404`） | **关闭**。本仓无 issue 通道，「红则开 issue」在本仓**不存在**，替代形态已写进 §6 三档表现行（cron 通知 + 人工写 `stale:`）；顺手记下两条残余：网络层抖动会假红（`cause.code` 被 `doc-sources.mjs:64` 丢弃）、同 URL 未去重（16 GET 可降到 7）。**fake-red 已实测一次**（22:41 自动首跑）→ wrapper 加「首红复核一次、连续两红才通知」，已在副本仓双向自测 |
| **U2** catalog §3 硬约束：每个标签必须有该页可触发的 `fail` fixture 及其事件证据 | **已关闭（v5.14，v5.15 复核仍成立）** | 本行原写「**缺 A6/A7/A8**」，那是 v5.4 的旧账：三条在 `5f05a3e` + `90bac1f`（v5.5，早于 batch-1 合并 `90a66cb`）就已落地，只是这行没跟着更新。v5.14 按实况逐条复核，v5.15 在 16 页基线上再复核一次：A6 `fixture.evidence-kind`（`scripts/lib/fail-fixtures.mjs:330/346/357/369/384/423`；`silent` 走 `completed` + `quality-gate:*`）、A7 `fixture.coverage-mismatch`（`:725`）、A8 `fixture.map-override`（`:653`）；`grep -n "fail-map" package.json` → EXIT=1 零命中。门 6 现读 `fixtures=20/20`（16 页 **20** 条声明标签全部有门侧实跑证据；v5.16 页 13 补 silent 侧后由 19 升为 20）。**A6 反向对照（v5.14 E2 自跑，v5.15 未重跑）**：把页 8 的 `quality-gate:stale-memory` 改一字 → 门 6 `EXIT=1`，精确报 `pages.memory.tags.no_eviction_policy.evidence[1]`（打印实际 `terminatedBy=completed` 与事件类型），恢复即绿 | **关闭**：A1–A13 全实现且在 16 页上生效；新页按 §6.0.1 走，不再单独立项 |
| **U3** §6.1 规则 1/2：`oneshot` 基线、无基线只准 `stepRatio`、禁「贵 N 倍」 | **已关闭（v5.16，`95324d5`）** | 关闭前：`cost` schema 连基线位都没有，门 6 不读它（`rg oneshot` 只命中 docs 与页 16 的 `ONESHOT` 常量）。关闭后：`scripts/lib/cost-baseline.mjs` 落地 —— `doc.cost.oneshot` ⟺ `fixtures.ts` 逐项相等（五个违规码 `missing` / `mismatch` / `orphan` / `tone-drift` / `unreadable`）、`cost` 键改闭集（拼错 `oneShot` → `schema.unknown`）、无基线时正文数字锚定「贵 N 倍」开火（`cost.premium-wording`）。**变异实测（`t_a258adf1`）**：删掉页 16 doc 的 `oneshot` 三行（fixture 仍声明）→ `EXIT=1`，`src/scenarios/quality/cost-budget/doc.md:1:cost.oneshot ✗ [cost.oneshot.missing]`；恢复 → EXIT=0 | 规则 1 的措辞半边仍是人审（见「不可守三条」第 2 条），机器只守「数字与基线同真同假」 |
| **U4** catalog §9.1：标 `silent` 的页必须有 quality-gate fixture | **已关闭（v5.14，v5.15 复核并扩容）** | v5.16 起 **9** 个 `silent` 页各有一条 `guard.block{rule:'quality-gate:*'}` 证据（页 13 于 `95324d5` 补入：`quality-gate:unverified-consensus`），且都在门 6 实跑下通过：页 1 `chapters-drift` / 页 2 `misrouted` / 页 5 `revision-degraded` / 页 8 `stale-memory`（`aab4b8f`）/ 页 10 `approval-fatigue`（`452419d`）/ **页 12 `self-judge-no-signal`（`c0d6be8`）/ 页 14 `unsupported-by-retrieval`（`d237047`）/ 页 16 `unmeasured-cost`（`8148303`）**；`rg -c "quality-gate:" src/registry/fail-fixtures.json` → **9** 条命中（v5.16 本卡实测，页 13 补入后 8 → 9）| **由 A6 一并兑现**（反向对照见 U2 行的改字实验）；本条关闭，后续新 `silent` 页由 A6 自动守 |
| **U5** §5/§6：`injected_globals` 必须与页面**实际用到的注入源**一致 | **已关闭（v5.16，`95324d5`）** | 关闭前只验「字段存在 + 字符串数组」；两页写 `[]` 且恰好都没用 `Date`/`Math`，没有门把两者对上。关闭后：`scripts/lib/injected-globals.mjs` 用 sucrase 词法器取页面实际引用的注入源（`Date`/`Math`/`performance`），与 `injected_globals` **严格相等**：多写 → `injected.orphan`、少写 → `injected.missing`、解析不出 → `injected.parse`（fail-closed）；字符串 / 注释 / 模板 / 对象键 / 类型位置 / 他人属性不算引用。**变异实测（`t_a258adf1`）**：页 2 `scenario.ts` 加 `Math.random()` 而 doc 仍写 `[]` → `EXIT=1`，`src/scenarios/base/routing/doc.md:6:injected_globals ✗ 页面源码实际用到了注入源但没声明：Math`；恢复 → EXIT=0 | 新页按 §6 必填字段一节写 `injected_globals`，门自动守 |
| **D3** catalog §9.3：`task_id` 只在该页确有「同任务两栏」时才写 | `可守·未实现` | 在 `TOP_KEYS` 内放行，`task_id: chaining-v1` 实测绿 | 预登记，当前无页面写该字段，不扩范围 |
| **U6** §6：`stale:` 必须渲染横幅 | **已关闭（v5.18，`3c50361` + `aeb650d` + `fb5d896`）** | 关闭前：脚本只打 notice、`rg stale src/` 零命中、渲染侧无门。关闭后：文案钉死为 `本页来源已过期（stale），请以最新源为准`（`src/render/banners.ts` 的 `STALE_BANNER_TEXT`）+ `data-testid="stale-banner"`（`src/App.vue`，`</header>` 后、内容区前），由 `tests/banners.test.ts` **20 条**三层静态断言兑现（判据层 / `App.vue` 源码层 / **构建产物层**吃掉了「函数写好了没接线」）。**变异实测（本卡 E2）**：只删 `App.vue` 的 `stale-banner` 渲染块、保留 `bannersFor` → `Tests 2 failed`（`to contain 'data-testid="stale-banner"'` + `入口 chunk 里没有 stale-banner`），恢复 → `Tests 20 passed (20)`。实况：现网 16 页无一页声明 `stale`，真页面未渲染过横幅（用例用合成 front-matter，另有事实锚守「有人偷偷加声明」） | **关闭**，不再「靠门 3」。`stale:` 的写入仍是人判读（在线全量档红时由人或 cron 通知触发），渲染侧已由静态断言守 |
| **U7** §6.1：`source: author-estimate` 页面须显示「作者估计，未经实测」横幅 | **已关闭（v5.18，同 U6 一条断言链）** | 关闭前：脚本只打 ⚠️ notice、不改退出码（`e31dbdc` 起）；横幅本身无人守。关闭后：文案**逐字** `作者估计，未经实测`（`AUTHOR_ESTIMATE_BANNER_TEXT`，**一字未改**）+ `data-testid="author-estimate-banner"`，与 U6 共用 `tests/banners.test.ts` 的三层断言（构建产物层同样断言该 testid 进入口 chunk）。实况：现网 16 页无一页写 `author-estimate`，真页面未渲染过。**notice 文案错字已修（`a13a075`）**：`scripts/verify-docs.mjs` 的 author-estimate notice 现逐字引用 §6.1 文案 `作者估计，未经实测`，由 `tests/verify-docs.test.ts` **2 条**用例守（单测断言 notice 含 `AUTHOR_ESTIMATE_BANNER_TEXT` 且不含旧错字；`--file` CLI 断言 stdout 带该文案、`EXIT=0` 不变） | **关闭**（状态不变）。notice 仍只是 notice，不进退出码（`EXIT=0` 不变） |
| **U14**（v5.14 登记，**v5.16 关闭**）§2b「fail marker 禁止子串匹配」在**单测层**仍有残留 | **已关闭（`af4c787`）** | 关闭前：`tests/scenario-gates.test.ts` 用 `expect(json(trace)).toContain(expected.{ok,fail}.marker)`（正是 §2b 明文禁止的子串形态）：门 6 红而该文件仍绿。关闭后（本版实测）：`rg -n "toContain\(expected" tests/scenario-gates.test.ts` → **零命中**；两态改由 `matchesEvidence` 读「事件类型 + 一个精确字段」（`guard.block.rule` / `step.name` / `note.text` / `note.textPrefix`），字段名有白名单（`rule|name|text|textPrefix`），另有「期望表键集合 == registry id 集合」护栏；`npx vitest run tests/scenario-gates.test.ts` → `Tests 41 passed (41)` | 关闭。新页只许往 `EXPECTED` 表加类型化证据，不许回到子串断言 |
| **U15**（v5.14 登记，**v5.18 关闭**）§6.1 规则 7「页面措辞不得出现实测」无机器判据 | **已关闭（`50282b8`）** | 关闭前：规格已写、脚本零检查，16 页里 **5 处正文 / 4 页**把 mock 字符比写成「实测」（页 2 `routing:63`、页 3 `parallelization:67`、页 5 `evaluator-optimizer:78`、页 10 `hitl:28`+`:63`），另有 11 处 front-matter `cost` 注释（不进渲染；本版实测 11 文件 11 处，正文 3 处全是「未实测」）。关闭后：① 判据落地 `scripts/lib/mock-prose.mjs` → 违规码 `prose.measured-claim`（三条同时成立才判：来源 `mock-fixtures` / 命中点在 front-matter 之后 / 前一字不是「未」），汇总行输出 `措辞=16 页/命中 0`；② 5 处正文由 `1d80121` 改成「mock 实跑 / 未实测」；③ 用例 `tests/gate6-u15-u16.test.ts` **25 条**（判据 + 注释反例 + 端到端副本仓红→绿）。**两条变异（v5.18 本卡 E2）**：正文加「实测」→ `EXIT=1`、`routing/doc.md:65:prose ✗ …[prose.measured-claim]`、`措辞=16 页/命中 1`；只在 `cost.range` 注释里加「实测」→ `EXIT=0`、`措辞=16 页/命中 0`（不误伤注释） | **关闭**。11 处 front-matter 注释里的「实测」按设计放行（不进渲染）；判据只管正文，页面上真渲染出来的措辞仍归人审（自用项目无门 3 兜底） |
| **U16**（v5.15 登记，**v5.18 关闭**）catalog §6 硬约束 #2 `framework:no_retry_no_jitter` 无任何实现 | **已关闭（`50282b8`）** | 关闭前：`rg no_retry_no_jitter` **零命中**（只活在 catalog 文本里）；`retryMax` / `maxRetries` 在 `src/` 也零命中；三页框架页无守卫。关闭后：`scripts/lib/framework-determinism.mjs` —— 扫描集合由 registry 的 `runtime: 'framework'` 推出（3 页，不手抄文件名），判据 = ① **重试次数 = 1 ⇔ 无任何重试配置**（9 个标识符，sucrase 词法级，注释/字符串不算）② **provider = mock ⇔ 只走注入的 `ctx.llm`**（禁 14 个真实 client 名 / provider SDK 与网络库 import / 网络出口调用点 / LLM 端点 / 凭据类 env，且须有 `ctx.llm(...)` 正面锚点）③ 解析失败 fail-closed；另加**机制自检**（每条都核 langgraph 1.7.2 的 `retry.js:69/71/75` 三个标记：框架升级改了默认重试/默认 jitter ⇒ **门自己先红**）。汇总行 `framework=3/3（langgraph 1.7.2）`（**2026-11-23 起**追加 `；ai-sdk <ver> 自检` 半句 = `framework=3/3（langgraph 1.7.2；ai-sdk 7.0.173 自检）`；ai-sdk 栈页的 no-retry 守卫在 `tests/dual-stack-pages.test.ts:133` 的正面锚点，不在门 6 扫描集合内 —— 见 §0.1 门 6 行与 §6）。**两条变异（v5.18 本卡 E2）**：`const retryPolicy = { maxAttempts: 3 }` → `EXIT=1`、2 处违规；**只加** `import { ChatOpenAI } from '@langchain/openai'`（一次都不调用）→ `EXIT=1`、2 处违规 | **关闭**。判据按实现真值写进 catalog §6 硬约束 #2（形态 + 机制依据 + 两条变异都已入档） |

**本表剩余状态（v5.19）**：与 v5.18 一致 —— `可守·未实现` 栏**只剩 D3 一条**（预登记性质、触发条件未达成：全仓当前**没有**任何页面写 `task_id`，无对象可判；首现该字段的卡必须同步落地判据，否则删掉本行，不许长期驻留）。`靠门 3` 一栏**已空**（U6 / U7 由静态断言兑现）。**v5.19 不涉及本表任何一行**：门 4 由 0/5 改 5/5（最小实现，`3ad7c14`）是 §4 的门口径变更；§7.1 五条隔离门仍**预登记·未生效**，不是本表条目。

**基线抖动（已定性并修复）**：v5.18 首版把 `tests/gate6-u15-u16.test.ts` 端到端用例的偶发失败记成「现象记录、成因未定」，并假设是「副本仓 + `spawnSync` 子进程在满载下抖动」。`t_005e9440` 在 `1c380cc` 的 worktree 上做了复现与对照实验（**E2**），**两条假设都不对**：真因是 **vitest 默认 5s 的用例预算不够**，门 6 的判据一次都没被判错。

- **复现（默认配置）**：`npx vitest run` × 10（3 次冷缓存 + 7 次热）→ **4 次红**，失败信息逐字是 `Error: Test timed out in 5000ms.`（栈指向 `tests/gate6-u15-u16.test.ts:318`）；另两次红在 `tests/batch1-pages.test.ts` / `tests/mechanism-locator.test.ts` / `tests/multi-tone.test.ts` 的同类用例上，同一条错误。冷跑那次 `Test Files 3 failed / 18 passed (21)`、`Tests 3 failed / 413 passed (416)` —— 与首版记录的分子分母逐字相同。
- **对照实验（单变量：只多传 `--testTimeout=30000`，断言不动）**：**6/6 绿**，该用例耗时 4191 / 4483 / 3856 / 4477 / **6183** / **8518** ms —— 后两次已越过 5000ms 却绿（断言全部通过），说明差的只是预算。
- **量级（为什么 5s 本来就不够）**：单次门 6 CLI（`node scripts/verify-docs.mjs --now 2026-11-08`）空载 **0.74s**；一条端到端用例要串 1–3 次真 CLI，整条用例空载 **4.1s**、21 文件满载下 **10.8s**；~15 条同类用例满载下普遍落在 3–4.8s，全都贴着 5s。
- **处置**：`vitest.config.ts` 增 `testTimeout: 120_000`（≈ 满载最差观测的 11 倍）+ `tests/gate6-u15-u16.test.ts` 的 `gate()` 增 30s `spawnSync` 上限与 `[gate-diag] status/signal/error.code/elapsedMs`。**断言、违规码、退出码判据一条未改**；子进程真挂住会在 30s 被杀并打出 `status=null signal=SIGTERM`（原来「无 timeout 一直挂着」反而更松）。
- **反证（判据没变钝）**：临时在 `src/scenarios/base/routing/doc.md` 正文追加一行「实测」→ 该文件 **5 failed**、门报 `routing/doc.md:64:prose ✗ … [prose.measured-claim]`、诊断行 `[gate-diag] status=1 signal=null elapsedMs=713`；`git checkout` 恢复 → 25/25 绿。
- **修复后实跑**：全量 **10/10 绿（含 3 次冷缓存）**；`npx vitest run tests/gate6-u15-u16.test.ts` × 3 → 每次 25/25 绿。用例条数不变（21 文件 / 416 条）。
- **残留已收口（`t_b9e695c3`）**：`tests/` 另外 8 个文件里的 11 处 `spawnSync` 原来没有各自的 30s 上限与诊断行（真挂住要等 120s 才报，且看不到 `status/signal`）。现在**全部改走 `tests/helpers/gate-spawn.ts`**（30s 上限 + `err` 末尾一行 `[gate-diag] status/signal/error.code/elapsedMs`），`tests/gate6-u15-u16.test.ts` 的 `gate()` 也改为委托同一 helper —— `rg -n "spawnSync\(" tests --glob '*.ts'` → **仅 helper 内 1 处**。**断言零改动**（`git diff -U0 -- tests | rg '^[+-].*expect\('` 零命中）；**反证**：把某处上限临时改成 1ms → 该文件 `3 failed`，失败消息里出现 `[gate-diag] status=null signal=SIGTERM error.code=ETIMEDOUT elapsedMs=3`，恢复即 4/4 绿；`npx vitest run` × 3 → 21 文件 / 418 条绿，`pnpm verify` EXIT=0。

**登记为不可守的三条**（写在此处是为了让上表能被清空，而不是被它们长期占据）：

| 规则 | 为什么机器守不住（写清机制，不许写"同上"） | 归谁 |
|---|---|---|
| `verified` 由脚本机器写入、禁止手填 | 门能读到字段值，读不到"谁写的"：`git blame` 指向提交者，而脚本提交时提交者就是同一个 agent；能被机器检查的只有"机器写入的形态"，不能检查"来源" | 流程（写入口只收在 `scripts/verify-docs.mjs` 内）+ PR 人审 |
| §6.1 规则 1 的**措辞**禁句（"贵 N 倍"） | 判据是"这句话是否在宣称一个没有基线的倍数"，同一意思有无限种说法（贵好几倍 / 大约三倍 / 比直调高 200%），判据无法穷举。机器只守得住**带数字的锚定形式**（`cost.premium-wording` 抓 `贵 N 倍`），无数字的同义句抓不到 | 人审。**自用项目不做门 3，没有渲染层兜底**——本版明确接受这条残余，不假装有门 |
| §6.1 规则 5、6 的**显示口径**（三个数分开显示、每个数字可追到 ratio） | 需要看真实 DOM：元素是否存在、数字是否由事件流算出。静态读源码只能查到"有没有写 `data-ratio`"，查不到浏览器里渲染了什么，更查不到数字与事件流是否一致 | 人审。`e2e:cost-render-matches-events` 已裁定**不适用（自用项目）**，由人工抽查承担 |

**文案纪律**：报错文案里列出的枚举/规则，必须是代码真在比的东西。出现"文案列了枚举、代码没比"（D1 的原始形态），按缺陷处理，不按文案问题处理。

### 6.1 成本：三个数分开命名（v5，采纳 AIM §7.6/§7.7）

**一个 ratio 装不下三件事**，必须分开命名、分开显示：

| 数 | 问的问题 | 分母 |
|---|---|---|
| `stepRatio` | 这个模式**内部**越走越贵吗 | 本页第一次调用 |
| `premiumRatio` | **用它比不用它**贵几倍 | `fixture.oneshot`（同任务单次直调基线） |
| `workRatio` | 它有没有在空转（`spinRatio`：`handoff 次数 / max(1, llm.call 次数)`，见 catalog §9.2） | 模型调用次数 |

规则：

1. **没有 `oneshot` 基线的页只准显示 `stepRatio`**，措辞必须是"步进放大"，**禁止**出现"比单次调用贵 N 倍"。
2. `oneshot` 由 fixture 声明（确定性、可快照），不来自实时测量。
3. **跨页可比性由 `task_id` 决定**：只有 `task_id` 相同的页面之间才允许出现对比句；不同 `task_id` 的数字不得并列比较（3.4 vs 2.2 读出来的只是"两个任务不一样"）。
4. **取整陷阱**：`charRatio` 保留一位小数，故"相等"类不变式必须比 `promptChars`/`outputChars` 的**原始和**，不比取整后的比值（2.24 vs 2.26 → 2.2 vs 2.3 会假红）。
5. **成本 ≠ 工作量**：`workRatio` 存在的唯一理由就是这条——supervisor 的 fail 态是 18 次分派 / 1 次模型调用，界面若只显示一个成本数，读者会以为"模型被调了 18 次"。
6. **可追性**：页面上每个数字必须能追到是哪个 ratio（§3 的 `data-ratio` 契约），否则三种缺口混进一个数字，门照样绿。
7. **`source` 取值枚举（PM 定，闭集）**：`catalog-v1` / `<URL>` / `author-estimate` / `mock-fixtures`。
   **实现状态：已实现（`e31dbdc`）**，PM 独立复现三例均 `EXIT=1` 且违规行只有 `cost.source` 一条：`my-guess`（保留 `range`）、`measured:true`+`value`+`mock-fixtures`、`measured:true`+`value`+`my-guess`。
   `mock-fixtures` = 数字来自本页 fixture 在 mock 下的**实跑**（确定性、可复现），不是作者估计；
   它必须与 `measured: false` + 区间同时出现（mock 数字不许冒充实测），且页面措辞不得出现"实测"。
   依据：两页现有 `cost.source` 已是 `mock-fixtures`（prompt-chaining 3.4/5.9、supervisor ok 2.2 / fail 1.0），
   枚举不收它，就等于门上放行了一条规格里没有的值。

   **机器判据（v5.18，U15 关闭，`50282b8`）**：`cost.source: mock-fixtures` 的页，**正文**（front-matter 闭合 `---` 之后）
   出现「实测」且**前一个字符不是「未」** → 违规码 **`prose.measured-claim`**（`scripts/lib/mock-prose.mjs`，
   接线在 `scripts/verify-docs.mjs`，汇总行 `措辞=<扫了几页 mock-fixtures 页>/命中 <几处>`）。三条同时成立才判：
   ① 来源是 `mock-fixtures`（`catalog-v1` / 真 URL 写「实测」是真话，不受这条约束）；② 命中点在 front-matter 之后；
   ③ 前一字不是「未」（`未实测` 是否认，放行；`mock 实跑` 是正确措辞，本来就不含「实测」）。
   **front-matter 的 `cost` 注释不算正文**（`range: [2.0, 2.5] # mock 实测…` 是给作者看的来源说明，不进渲染）——
   现网 16 页里就有 **11** 处这类注释（本版实测：`实测` 全文 11 文件 11 处，拆开 = front-matter 注释 11 处 + 正文 3 处，后者全是「未实测」），把注释扫进来只会把门变成误报源。
   **两条变异（v5.18 PM 卡自跑 E2，离线门；恢复后 `git status --porcelain` 空）**：
   ① 页 `routing` 正文加一句「本页数字是 mock fixture 实测 的结果」→ `EXIT=1`、
   `src/scenarios/base/routing/doc.md:65:prose ✗ …[prose.measured-claim]`、汇总 `措辞=16 页/命中 1 … → 1 处违规`；
   ② **只在**该页 `cost.range` 的注释里加「实测」→ `EXIT=0`、`措辞=16 页/命中 0 → 绿`（不误伤注释）。
   本版实况：5 处正文措辞已由 `1d80121` 改成「mock 实跑 / 未实测」，门读 `措辞=16 页/命中 0`。

   **`author-estimate` 必须渲染横幅（v5.18 钉死文案，U7 关闭）**：`cost.source: author-estimate` 的页必须在
   `</header>` 之后、内容区之前渲染文案**逐字** `作者估计，未经实测`（真源 `src/render/banners.ts` 的
   `AUTHOR_ESTIMATE_BANNER_TEXT`；这句自 v5.3 起就是这个写法，**一字不改**，写成「估算」「预估」都不行），
   钩子 `data-testid="author-estimate-banner"`。
   兑现 = **与 U6 同一条静态断言**（`tests/banners.test.ts` 20 条：判据层 / `App.vue` 源码层 / 构建产物层），
   **不再「靠门 3」**；同一变异手法：删 `src/App.vue` 那段 → `入口 chunk 里没有 author-estimate-banner` 红。
   边界照实写：现网 16 页**没有**任何一页写 `author-estimate`，横幅在真页面上从未渲染过；脚本侧仍只打 ⚠️ notice、
   不改退出码（`e31dbdc` 起），所以「渲染了没有」这件事完全由上面的静态断言承担。
   **notice 文案已与上文逐字对齐（已修，`a13a075`）**：`scripts/verify-docs.mjs` 的 author-estimate notice 现引用
   §6.1 逐字文案 `作者估计，未经实测`（一字不改），旧错字在 `scripts/` `tests/` 已零命中，由
   `tests/verify-docs.test.ts` **2 条**用例守（单测 + `--file` CLI stdout）；notice 仍不进退出码（`EXIT=0` 不变）。

**规则 1 / 2 的实现状态（v5.16，`95324d5`）**：`scripts/lib/cost-baseline.mjs` 已落地，五个违规码 ——
`cost.oneshot.missing`（doc 写了基线而 `fixtures.ts` 没有 / 反之）、`cost.oneshot.mismatch`（`promptChars`/`outputChars`
逐项不等）、`cost.oneshot.orphan`（doc 声明的档名在 `fixtures.ts` 里不存在）、`cost.oneshot.tone-drift`（同页多档声明互不一致）、
`cost.oneshot.unreadable`（读不出来即 fail-closed）。**规则 1 的机器形态** = 「`doc.cost.oneshot` ⟺ `fixtures.ts` 声明」：
页面是否渲染 `premiumRatio` 由 `fixture.oneshot` 决定，所以「doc 有基线」「fixture 有基线」「页面显示 premium」三者必须同真同假。
**残余（人审）**：正文是否出现"贵 N 倍"由数字锚定正则兜一层（`cost.premium-wording`，无基线时开火），真正的措辞判断仍属人审 —— 见登记表下"不可守三条"。

**`cost` 的键是闭集（v5.16）**：`unit` / `measured` / `range` / `value` / `source` / `oneshot`。
拼错的键（如 `oneShot`）→ `schema.unknown` 红。这正是 U3 的原始病因（字段写了没人读、拼错了没人管）的补丁。

```
cost:
  unit: char-ratio          # mock 阶段只能 char-ratio；接真模型 usage 才可 token-ratio
  measured: false
  range: [3, 10]            # measured:false 只准区间
  source: catalog-v1        # 或 URL；写 author-estimate 时横幅显示"作者估计，未经实测"
  oneshot:                  # 可选（规则 2）：同任务单次直调基线，非负整数且 promptChars+outputChars > 0
    promptChars: 17
    outputChars: 100
```

## 7. 门 7 · 范围守卫

**本门 6 条断言，v5.16 实况：3 条有断言守、3 条体积门为「报告制」**（用户裁定 2026-11-08）。

- `scope:deps-allowlist`：`dependencies` 必须是白名单**集合**（当前 `vue`, `sucrase`, `@langchain/langgraph`, `markdown-it`, `codemirror`, `@codemirror/lang-javascript`, `@codemirror/theme-one-dark`, `ai`, `pg`）。加包 = 改本文件 = PM 签。

  **2026-11-23 收尾（唯一真源收口）**：`ai`（框架 worker 注入 · 双栈改造）与 `pg`（`server/` 连 PostgreSQL）此前只活在 `tests/gate7-scope.test.ts` 的 `SCOPE_EXPANSIONS` 台账里，本文件的白名单是 7 条。台账的设计意图是「短命预授权」——**包一旦写进 §7 正文，台账里对应条目必须删除**，否则白名单有两个真源。本日把这两个包并入正文（7 → **9 条**），并**整体删除** `SCOPE_EXPANSIONS` 机制（连同它的两条护栏用例：台账形状、台账与正文不许重叠）。自此刻起白名单只有本行一个真源。

  v6-C1 扩容（+4，在 v6 proposal §3 的预授权额度内）：markdown-it = 说明面板渲染器；
  codemirror = basicSetup（行号 / 历史 / 括号匹配 / 默认高亮）并再导出 EditorView；@codemirror/lang-javascript = TS 语法；
  @codemirror/theme-one-dark = 深色主题高亮。**为什么不按 5 个散包拼**：行号在 @codemirror/view、括号匹配与默认高亮在
  @codemirror/language、自建双主题还要 @lezer/highlight 的 tags —— 散拼至少 7 个包，超额度；basicSetup 恰好把它们都带上。
  另外 @types/markdown-it 在 devDependencies（只供 tsc，不进包、不进本白名单；见 §7.2 的基线不变）。
  （本节续行里不许出现反引号包名：白名单就是靠上面那一行的反引号解析出来的。）

  状态 ✅（`781cf3f`）：`tests/gate7-scope.test.ts` 三条 —— 白名单解析非空且形状合法（解析失败即红，不许退化成「空集合 = 全放行」）/ `dependencies` 集合严格相等 / 加包必红变异。

- `scope:no-server-runtime`：禁运行期依赖与产物出现 server 入口。dev 中间件白名单只有 `vite.config.ts`。

  状态 ✅（`781cf3f`）：同文件三层 —— 源码层扫 `src/**` 与 `index.html`（分母护栏：扫不到 10 个文件不算通过）、dev 中间件钩子只许出现在白名单文件、产物层扫构建后的 js/html 字节（`node:http` / `createServer(` / `.listen(` 等标记）。

- `bundle:first-load-gzip`（**报告制**）：只打印实测值，不设上限。**本版 2026-11-23（本卡 `k9a`，master `6230e66`，`node scripts/bundle-report.mjs` 实测）`191,676 B（187.18 KiB）` = `index.html` 242 + 入口 JS 186,709 + 入口 CSS 4,725（原值 → 新值：161,936 → 191,676 B，+29,740；K12 UI 修复（`e1eadd4`）再钉：k9a 钉值 191,615 → 191,676 B，+61 = 三处 UI 修复的源码行进了入口 chunk，未做逐字节归因；原因 = 双栈改造（K1–K10）的按栈选 worker / 导入坞 / registry 引用面扩大进了首屏加载面，未做逐字节归因；报告制、不阻塞、不为此改结构）**。以下为历史记录。上一版（`wt/t_3cee10fc`，基线 master `269dfa8`）实测 `161,936 B（158.14 KiB）` = `index.html` 242 + 入口 JS 157,459 + 入口 CSS 4,235（原值 → 新值：147,455 → 161,936 B，+14,481；原因 = 页 18–20 的 `scenario.ts` / `doc.md` / fixtures 全部随 registry 进入口 chunk；报告制，不阻塞、不为此改结构）**。以下为历史记录。本版（master `63a685f`，v6 收口）实测 **146,401 B（142.97 KiB）** = `index.html` 241 + 入口 JS 142,405 + 入口 CSS 3,755（**原值 → 新值**：124,096 → 146,401 B，+22,305；原因 = C5b1/C5b2 十六页文案 + C3b 页 17 / 注册表进入口 chunk，逐 commit 见本节「v6 收口重钉」）。**原值 → 新值 + 原因**：**116,086 → 124,096 B（+8,010）**；其中 **+566 在 C1fix 之前就已在 master 上**（`116,086` 是 v6-C1 卡自身分支的数，master 在 C1fix 合并前 `ea9af57` 实测已是 **116,652**），**+3,383 来自 C1fix**（`c2f09a8` → 120,035），**+4,061 来自 C2b**（`89c5b1f` → 124,096），逐笔见本节「v6-C1fix + C2b 补记」。原口径 `≤150 KB` 作废（见本节末「体积门现行口径」）。
  **高亮库不在首屏**：CodeMirror 全在异步 chunk `CodeEditor-*.js`（503,933 B 原始 / 165,831 B gzip），不参与首屏口径；`tests/ui-shell.test.ts` 两侧 fail-closed 断言（入口 chunk 搜不到高亮库特征串 + 那个 chunk 里必须搜得到）。

- `bundle:worker-gzip`（**报告制**）：**本版 2026-11-23（本卡，master `6230e66`）实测 `59,189 B（57.80 KiB）`（原值 → 新值：55,073 → 59,189 B，+4,116；手写页宿主随双栈 ctx / 数据面桩 / registry 增长：`worker-CGh0TKy4.js` 原始 234,267 B）**。以下为历史记录。上一版（`wt/t_3cee10fc`）实测 `55,073 B（53.78 KiB）`（原值 → 新值：54,358 → 55,073 B，+715；手写页宿主随 registry / fixtures 增长：`worker-CiYOXVdK.js` 原始 223,829 B）**。以下为历史记录。本版（`63a685f`）实测 **54,281 B（53.01 KiB）**（含 sucrase 的手写页宿主；**原值 → 新值**：53,407 → 54,281 B，+874 = 宿主 worker 随 registry / fixtures / 页 17 增长）。**原值 → 新值 + 原因**：**51,059 → 53,407 B（+2,348）** = C2a `e493137` +643（→51,702）+ C4 `bf806d9` +1,705（→53,407）；**C1fix / C2b 零贡献**（`bf806d9` / `c2f09a8` / `89c5b1f` 三处产物是同名同字节 `worker-Du6kxziE.js`）。原口径 `≤60 KB` 作废。

- `bundle:framework-chunk-gzip`（**报告制**）：**本版 2026-11-23（本卡，master `6230e66`）实测 `471,415 B（460.37 KiB）`（原值 → 新值：318,687 → 471,415 B，**+152,728** —— 最大一笔 = 双栈改造把 `ai` 模块注入框架 worker（`7a2fc34`、`3f96ceb`）且 20 页 × 2 栈实现进其引用面；`worker-framework-lc3iQ_ev.js` 原始 1,810,490 B；报告制、不设上限、不为此改结构）**。以下为历史记录。上一版（`wt/t_3cee10fc`）实测 `318,687 B（311.22 KiB）`（原值 → 新值：317,958 → 318,687 B，+729；框架宿主随 registry 引用面变化：`worker-framework-D_tE2sKn.js` 原始 1,204,593 B）**。以下为历史记录。本版（`63a685f`）实测 **317,883 B（310.43 KiB）**（含 `@langchain/langgraph` 的框架宿主；**原值 → 新值**：316,985 → 317,883 B，+898）。**原值 → 新值 + 原因**：**314,648 → 316,985 B（+2,337）** = C2a +645（→315,293）+ C4 +1,692（→316,985）；**C1fix / C2b 零贡献**（同一份 `worker-framework-DyGK7pcP.js`）。原口径 `≤380 KB`（更早 420）作废。

- `bundle:handwritten-pages-exclude-framework`：由 `tests/gate3-lite.test.ts` 兑现（`c5a8468`，10 条），**不依赖 Playwright**。

  **加载面与体积分开立门**：前者防"改回动态 import 让所有页背负框架"，后者防"框架自己发胖"。

**体积门的现行口径（用户裁定 2026-11-08）：`bundle:*` 三条从硬阈值改为「记录不阻塞」。**
自用项目**不设硬上限**；超了不阻塞构建，也**不许为此改代码结构**。原 `≤150 / ≤60 / ≤380 KB` 只作历史口径留档，
不再是门（本版起不再有"余量 22%"这类判读）。
`pnpm gate:bundle` 已接进 `pnpm verify` 末尾，**只打印、永不因体积返回非零**；唯一非零退出是"算不出数"（退出码 2）。

**基线重钉（v5.16 实测；原值 → 新值 + 原因）**：

| 项 | 原值（v5.15 记录，master `8148303` 产物） | 新值（本版实测） | 原因 |
|---|---|---|---|
| 首屏 gzip | 64.42 KiB（65,972 B） | **65.36 KiB（66,932 B）** | `8148303` 之后 master 前进 5 个提交（`af4c787` / `c5a8468` / `781cf3f` / `95324d5` / `1fbd32d`），其中 `781cf3f` 把 `promptHash` 写进 runtime（入口 JS 65,218 → 66,180 B）、`95324d5` 给页 13 加 `failSilent` 档。**未做逐字节归因**，按实测重钉 |
| worker gzip | 49.04 KiB（50,220 B） | **49.86 KiB（51,059 B）** | 同上区间，手写宿主随 runtime 变更重算 |
| framework chunk gzip | 306.99 KiB（314,353 B） | **307.27 KiB（314,648 B）** | 同上区间，框架宿主重算 |
| `gzip -9 -c dist/assets/*.js` 合计 | 430,304 B | **431,887 B** | 同上（三条 chunk 之和的 `gzip -9` 口径） |

**页数口径**：catalog 现为 **20 页**（§1 的 10 行 + §2 的 10 行；20 页大纲已全部建页。此处原写「16 页」，是 v5.16 时的真值，页 17 与页 18–20 落地后逐步改为 17 → 20）；本版重钉就是按 20 页实跑做的。
今后任何体积数值变动都要改本文件并写「原值 → 新值 + 原因」。

**v5.18 重钉（原值 → 新值 + 原因）**：

| 项 | 原值（v5.17 记录） | 新值（v5.18 实测，master `fb5d896`） | 原因 |
|---|---|---|---|
| 首屏 gzip | 67,941 B | **68,565 B（66.96 KiB）**（+624 B）= `index.html` 242 + 入口 JS 67,750 + 入口 CSS 573 | `af70e9a` 之后只有 `3c50361`（新增 `src/render/banners.ts`）与 `aeb650d`（`App.vue` 接线 + 两个 `data-testid`）动到前端代码，即 U6/U7 横幅；其余三个提交是 `scripts/**` / `tests/**` / `docs/**`（不进包）。**未做逐字节归因**，按 `node scripts/bundle-report.mjs` 实测重钉 |
| worker gzip | 51,059 B | **51,059 B（49.86 KiB）**（未变） | 横幅不进 worker chunk；`worker-DWdUtz_p.js` 原始 213,756 B 与 v5.17 一致 |
| framework chunk gzip | 314,648 B | **314,648 B（307.27 KiB）**（未变） | 同上，`worker-framework-D8PzI5Y1.js` 原始 1,194,506 B 与 v5.17 一致 |
| `gzip -9 -c dist/assets/*.js` 合计 | 432,893 B | **433,457 B**（+564 B） | 逐文件 `gzip -9` 口径的三件之和（入口 67,750 + worker 51,059 + 框架 314,648）。**口径说明**：v5.16 记录的入口 JS 是 66,180 B、v5.17 只记了首屏合计 67,941 B，故本行只对「合计」做原值→新值，不对入口分项编造中间值 |

入口 JS 原始体积同时记一份（门 3 行同源）：**186,583 B**（`index-C0FguD9D.js`），比 v5.17 的 185,345 B 增 **+1,238 B**，来源同上。

**v6-C1 重钉（原值 → 新值 + 原因）**：

| 项 | 原值（v5.18 记录，master `fb5d896`） | 新值（v6-C1 实测，本卡分支） | 原因 |
|---|---|---|---|
| 首屏 gzip | 68,565 B | **116,086 B（113.37 KiB）**（+47,521 B）= `index.html` 242 + 入口 JS 113,561 + 入口 CSS 2,283 | 两笔，**分开量过**（对照实验：把 DocPanel 换成不调 markdown-it 的桩再真构建一次，首屏落到 73,798 B）：① **markdown-it 及其依赖闭包（linkify-it / mdurl / entities / uc.micro / punycode）42,288 B** —— 说明面板要渲染 doc.md，按 C1 要求必须用 markdown-it 且内容来自 registry 的 `?raw`，无法外移；② **组件化模板 + 布局样式 5,233 B**（入口 JS +3,522、入口 CSS +1,710、index.html ±0）。注意 `linkify:false` 实测**省不了字节**（markdown-it 静态 import linkify-it），故保留默认 linkify |
| 入口 JS 原始体积 | 186,583 B | **294,521 B** | 同上（+107,938 B 原始，其中 markdown-it 闭包约 119 kB 原始） |
| 异步 chunk（新口径，不参与首屏） | 无 | **503,933 B 原始 / 165,831 B gzip**（`CodeEditor-*.js` + 151 B CSS） | CodeMirror basicSetup + lang-javascript + theme-one-dark，经 `defineAsyncComponent` 切到独立 chunk；首屏不下载，首帧显示纯文本 textarea 占位 |
| worker gzip | 51,059 B | **51,059 B**（未变） | 本卡不动 `src/runtime/**` |
| framework chunk gzip | 314,648 B | **314,648 B**（未变） | 同上 |
| `gzip -9 -c dist/assets/*.js` 合计 | 433,457 B | **645,099 B**（+211,642 B） | 入口 +45,811 B、新增异步 chunk +165,831 B（两笔之和 = 211,642）。口径是逐文件 `gzip -9` 的三（现四）件之和 |
**v6-C1fix + C2b 补记（原值 → 新值 + 原因）**

`t_495fbd81`（C1fix，worktree `wt/t_495fbd81` @ `e002e89`，合并 `c2f09a8`）+ `t_25d5e6ff`（C2b，worktree `wt/t_25d5e6ff` @ `b33ca8a`，合并 `89c5b1f`）；**基线 commit `89c5b1f`**（本卡 `t_0bf80191` 逐 commit detach 到独立 worktree，`pnpm install --prefer-offline` + `pnpm build` + `node scripts/bundle-report.mjs` + 逐文件 `gzip -9` 实测；上游卡片给的数一个都没抄，全部重跑）。

逐 commit 实测（同一套命令；`—` = 该 commit 未单独记，因该行只用于定位哪一笔涨的）：

| commit | 说明 | 首屏 gzip | 入口 JS 原始 | worker gzip | framework gzip |
|---|---|---|---|---|---|
| `4c885e3` | v6 代码合并之前（= 上文 v5.18 / v5.19 记录的那组数） | 68,565 | 186,583（`index-C0FguD9D.js`） | 51,059 | 314,648 |
| `e493137` | + v6-C2a（message 域） | 69,250 | — | 51,702 | 315,293 |
| `bf806d9` | + v6-C4（live llm） | 69,246 | — | 53,407 | 316,985 |
| `d230157` | + v6-C1（宽屏 shell / CodeMirror / doc 面板） | 116,654 | — | 53,407 | 316,985 |
| `ea9af57` | **C1fix 合并前的 master** | 116,652 | 296,468（`index-CR1_rhD4.js`） | 53,407 | 316,985 |
| `c2f09a8` | + **C1fix** 合并 | 120,035 | 304,645（`index-BZ_qNhfC.js`） | 53,407 | 316,985 |
| `89c5b1f` | + **C2b** 合并（当前 master） | **124,096** | **313,521**（`index-BdTQlt1O.js`） | **53,407** | **316,985** |

| 项 | 原值（§7 上文 / §0.1 记录） | 新值（master `89c5b1f` 实测） | 归因（逐 commit 实测） |
|---|---|---|---|
| 首屏 gzip | 116,086 B | **124,096 B（121.19 KiB）**（+8,010 B）= `index.html` 243 + 入口 JS 120,098 + 入口 CSS 3,755 | 三笔：① **+566 不属本两卡** —— `116,086` 是 v6-C1 卡自身分支的数，master 在 C1fix 合并前（`ea9af57`）已是 116,652（v6-C1 / C2a / C4 合并后的残差）；② **C1fix +3,383**（`ea9af57` → `c2f09a8`：入口 JS +2,694、CSS +688、html +1）= `ScenarioTree.vue` + 四条 `SplitHandle.vue` + `src/ui/{scenarioTree,splitLayout,persist,pointerDrag}.ts` + `ScenarioNav.vue` 移除；③ **C2b +4,061**（`c2f09a8` → `89c5b1f`：入口 JS +3,277、CSS +784）= `ChatPane.vue` + `MessagePane.vue` + `src/ui/{stateLog,linkHighlight,messageView}.ts` |
| 入口 JS 原始体积 | 294,521 B | **313,521 B**（`index-BdTQlt1O.js`） | 同链：`ea9af57` 296,468 → C1fix 304,645（+8,177）→ C2b 313,521（+8,876）；**未做逐字节归因**，按实测重钉 |
| 入口 CSS gzip | 2,283 B | **3,755 B**（`index-DY-UJxy5.css`，原始 17,603 B） | C1fix +688（2,283 → 2,971）、C2b +784（2,971 → 3,755）；两笔都是新组件的布局样式 |
| worker gzip | 51,059 B | **53,407 B（52.16 KiB）**（+2,348 B） | **只来自 v6-C2a / C4，本两卡零贡献**：C2a `e493137` +643、C4 `bf806d9` +1,705；`d230157` / `ea9af57` / `c2f09a8` / `89c5b1f` 四处产物同名同字节（`worker-Du6kxziE.js`，原始 220,037 B） |
| framework chunk gzip | 314,648 B | **316,985 B（309.56 KiB）**（+2,337 B） | 同上（C2a +645、C4 +1,692；`worker-framework-DyGK7pcP.js` 同名同字节，原始 1,200,801 B） |
| 异步 chunk `CodeEditor-*.js` | 503,933 B 原始 / 165,831 B gzip | **503,933 B 原始 / 165,831 B gzip（未变）** | 本两卡都不碰 CodeMirror 相关模块；三处构建原始字节一致（`c2f09a8` 那次 `gzip -9` 是 165,832 B，属对同长度输入的 ±1 B 压缩器差异，回到 `89c5b1f` 即 165,831 B） |
| `gzip -9 -c dist/assets/*.js` 合计 | 645,099 B | **656,321 B**（+11,222 B） | 入口 +6,537 + worker +2,348 + framework +2,337 + 异步 chunk ±0 = 11,222；口径 = 逐文件 `gzip -9` 的四件之和（不含两件 CSS） |

**体积判读**：首屏 +81%（68,565 → 124,096 B：markdown-it + 组件化模板 +47,521、C1fix 布局重构 +3,383、C2b 两个新组件 +4,061、C1fix 之前的残差 +566），其中最大一笔来自「说明面板要用 markdown-it」这一条功能需求，按 §7 现行口径**报告制、不阻塞、也不许为此改结构**；
真正需要防的「高亮库撑大首屏」没有发生 —— CodeMirror 503 kB 原始体积在异步 chunk 里，`tests/ui-shell.test.ts` 双向断言（入口无特征串 / chunk 内有特征串）守着。

**v6 收口重钉（`63a685f`，PM 2026-11-13 实测，命令同上）**

| commit | 说明 | 首屏 gzip | 入口 JS 原始 | worker gzip | framework gzip |
|---|---|---|---|---|---|
| `89c5b1f` | C2b 合并后的 master（= 上表末行） | 124,096 | 313,521（`index-BdTQlt1O.js`） | 53,407 | 316,985 |
| `572bbb8` | + merge `wt/t_fb764044`（C4fix + C5b1 + C5b2 十六页文案） | 141,140 | 359,385（`index-B8Pbt530.js`） | 53,916 | 317,509 |
| `c37e0e9` | + merge `wt/t_5d852d69`（C3b 页 17）= 当前 master | **146,401** | **375,249**（`index-B-wsnxrr.js`） | **54,281** | **317,883** |

| 项 | 原值（`89c5b1f`） | 新值（`63a685f` 实测） | 归因 |
|---|---|---|---|
| 首屏 gzip | 124,096 B | **146,401 B（142.97 KiB）**（+22,305 B） | `572bbb8` +17,044（C5b1/C5b2 的十六页文案、`live-tolerance` 相关 runtime 与 C4fix 的 `App.vue` 接线进了入口 chunk）、`c37e0e9` +5,261（页 17 + registry + fail-fixtures） |
| 入口 JS 原始体积 | 313,521 B | **375,249 B**（`index-B-wsnxrr.js`） | 同链：359,385（`572bbb8`）→ 375,249（`c37e0e9`） |
| worker gzip | 53,407 B | **54,281 B（53.01 KiB）**（+874 B） | 宿主 worker 随 registry / fixtures 增长（`worker-CHYVEobr.js`，原始 221,634 B） |
| framework chunk gzip | 316,985 B | **317,883 B（310.43 KiB）**（+898 B） | `worker-framework-RQZe-Bl5.js`（原始 1,202,398 B），随 registry 引用面变化 |
| 异步 chunk `CodeEditor-*.js` | 503,933 B 原始 / 165,831 B gzip | **503,933 B 原始 / 165,829 B gzip** | 两次合并都不碰 CodeMirror 模块；原始字节一致，gzip ±2 B 属同长度输入的压缩器差异 |
| `gzip -9 -c dist/assets/*.js` 合计 | 656,321 B | **680,398 B**（+24,077 B） | 入口 +22,305 + worker +874 + framework +898 = 24,077；口径 = 逐文件 `gzip -9` 的四件之和（不含 CSS） |

**本轮判读**：两次合并的首屏增量（+22,305 B，+18%）全部来自「十六页文案改写 + 页 17」这两条用户需求本身（markdown 正文变长、页 17 新增代码与说明），按 §7 现行口径**报告制、不阻塞**；高亮库仍未进首屏（异步 chunk 原始字节未变）。


### 7.1 条件门（预登记，未生效）

触发条件：本站公开部署且服务端执行任何外部可控输入 → `scope:no-server-runtime` 作废，替换为：

| 断言 | 触发 | 期望 |
|---|---|---|
| `sandbox:no-net-egress` | 连 8.8.8.8:53 | 失败且错误可读 |
| `sandbox:no-fs-escape` | `open("/etc/passwd")` | 失败 |
| `sandbox:no-proc-spawn` | `os.system("id")` | 失败 |
| `sandbox:resource-cap` | 8 GB 分配 / 死循环 | 被 kill，`terminatedBy` 确定 |
| `sandbox:run-isolated` | 第一轮写，第二轮读 | 读不到 |

### 7.2 类型门（预登记，未生效）

**v5.16 实测（本卡）**：`npx tsc -p tsconfig.json --noEmit` → **8 个既有错误 / EXIT=1**，逐文件：
`src/main.ts` ×1、`src/runtime/core.ts` ×1、`src/scenarios/orchestration/supervisor/scenario.ts` ×4、`tests/spine.test.ts` ×2。
与 v5.1 登记的值**一模一样（8 → 8）**：`af4c787` / `c5a8468` / `781cf3f` / `95324d5` / `1fbd32d` 五个提交零新增、零修复。

**所以门不生效**：`type:no-new-errors` 的触发条件之一"清零后才允许从预登记改成生效"没有达成 ——
基线没清零，把 `tsc` 接进 `pnpm verify` 只会让红变成常态。**本版维持预登记，登记值仍为 8**（不是 0，也不假装是 0）。

**v6-C1 复测（`t_b2777cce`）**：`npx tsc -p tsconfig.json --noEmit` → **仍是 8 个错误 / EXIT=1**，逐文件与上表**完全相同**
（`src/main.ts` ×1、`src/runtime/core.ts` ×1、`src/scenarios/orchestration/supervisor/scenario.ts` ×4、`tests/spine.test.ts` ×2）。
本卡新增 5 个组件 + 3 个渲染/切块模块 + 2 个测试文件，**零新增类型错误**；这也是 `@types/markdown-it` 进 devDependencies 的原因 ——
不加它，`src/render/docRender.ts` 会多出一条 `TS7016`，基线就从 8 变 9（那等于偷偷抬了基线）。

**入口也还没建**：`package.json` 里没有 `typecheck` 脚本（实测）。预登记形态（基线清零后才做）：

`pnpm typecheck` 独立入口 + 一张**错误数不增加**的基线门；清零前任何"接入即红"的门都只是把红当常态。

| 断言 | 触发 | 期望 |
|---|---|---|
| `type:no-new-errors` | 改任一 `.ts` | 错误数 ≤ 基线（当前 8，清零后 0） |
| `type:gate-scripts-clean` | 改 `scripts/**` | 该路径错误数必须为 0（不等基线） |

**注意**：本版门 3 已降级为静态门（§3），typecheck **不再有"寄生在门 3 里"的选项** ——
将来要做类型门，就得独立立门、独立基线，不能借别的门顺手带上。

## 8. 授权边界（/yolo）

自主执行：切片推进、测试补齐、依赖白名单内加包、路由与页面骨架、文档源采集、`docs/` 设计文档、
页面交互（只要同时配上门）。
仍须确认：**对外发布/公开 URL**、**引入后端或数据库** → **已确认（用户裁定 2026-11-14）** —— 确认的是：引入 `server/` Node 后端（`server/index.mjs` + `server/app.mjs` 路由面 + `pg` 连 PostgreSQL，入口 `pnpm serve` / `db:init` / `seed` / `ingest`），且**凭据只在一处读**：凭据名（`DASHSCOPE_API_KEY` / `DASHSCOPE_BASE_URL` / `AP_LAB_RO_PASSWORD` / `AP_LAB_RW_PASSWORD` / `AP_LAB_PG_DSN` / `DATABASE_URL`）只许出现在 `server/env.mjs`，越界即门 7 第二层红（`tests/gate7-scope.test.ts`）；另无其它后端/数据库裁定事项、**超白名单运行期依赖**。

## 9. 变更记录

| 版本 | 变更 | 依据 |
|---|---|---|
| v1–v3 | 见历史提交 | — |
| v4 | 门 4/5 改宿主契约；§7.1 预登记五条隔离门；`limit` 拆两条；门 2b 加 `fail_kind`；成本改元组 | QA 宿主耦合批评、TM 实现、AIM §7/§8 |
| v5 | 新增 `schema:budget-exhaustion-typed`（预算耗尽必须类型化，不改 enum）；门 2b 禁子串匹配；门 3 增 `no-framework-chunk-on-handwritten` 与 `data-ratio` 契约；成本拆 `step/premium/work` 三数 + `task_id` 可比性 + 取整规则；体积门补 `framework-chunk ≤380`；白名单加 `@langchain/langgraph` | TM `bd581a7`（3′ 落地、双 worker 入口）、AIM 的分母/空转/取整实测、PM 复核 `core.ts:59` 把预算耗尽混进 `error` |
| v5.1 | 门 6 落地（`260f62e`）：§6.0 入口契约 + 反向门第二层（§1/§2 ⊆ §3）+ 四类红用例下限 + 四项收紧；§6.1 第 7 条 `source` 闭集加 `mock-fixtures`；§7.2 类型门预登记（基线 8 错，未生效）；`--now` 禁 shell 拼接，改脚本内 `--now-today` | TM 门 6 交付与 21 条用例；PM 实测 `tsc --noEmit` = 8 错 / 退出码 1，四文件均非门 6 范围 |
| v5.2 | §0.1 门 6 与测试基线按 `271c764` 重写；§6.0 加 flag 冲突条款（两 flag 同给 → 退出码 2）与**已知未守规则表**（D1 source 闭集/配对未实现、D3 `task_id` 无守卫）+ 文案纪律；§6.1 第 7 条标「实现状态：未实现」；把"总结论随 `now=` 一起引用"写进门 6 报告口径 | TM `271c764`（51/51）；QA 复验 D1/D3 与 8 个红用例；PM 独立复现：`source: my-guess` 绿、`measured:true`+`value`+`mock-fixtures` 绿、两 flag → `EXIT=2` |
| v5.3 | D1 关闭：§0.1 门 6 改「**仅离线档**」并带 U1；§6 三档表加「实现状态」列（离线 ✅ / 路径触发 ⚠️ 缩源未实现 / 在线全量 ❌）；§6.1 第 7 条改「已实现（`e31dbdc`）」；差距登记表重构为带**可守性**四列，收 U1–U5 + D3 + U6/U7（`靠门 3`），并单列**不可守三条**；目标改为「`可守·未实现` 栏空」 | TM `e31dbdc`（56/56）；QA 扫出 U1–U6 并复核 D1；PM 独立复现 D1 三例（`EXIT=1`，违规行仅 `cost.source`）+ 用 `import` 清单确认脚本零网络、不读 registry/fixtures |
| v5.4 | 新增 §6.0.1 U2 验收判据 A1–A10（PM 签）；**A6 修订 catalog §9.1 实现口径**：映射表条目带可选 `fail_kind`，`silent` 走 `completed` + `quality-gate:*` 分支，废除"每条标签一律 notEquals: completed"；§6.0 加 `--fail-map` 契约（仅测试注入面、入口禁用）与 JSON 定位口径（line 恒 1、以 field 为准、不加行号索引）；A7 要求"跳过"与"跑了 0 条"在输出里可区分 | TM `54bc833`（76/76，A1–A5/A10）；QA 复核 D1 签 + 提 U2-1/U2-2/U2-3；PM 独立复现：合规 silent 条目被 `fixture.evidence-weak` 拒（P0 属实）、仓外 `--file` 打 notice 后整层跳过且汇总与"跑了 0 条"同句（故把 QA 的"静默跳过"更正为"豁免有声明、但状态不可区分"） |
| v5.5 | A1–A10 落地：§6.0.1 加**实现状态**行（A1–A8/A10 `5f05a3e`+`90bac1f`，A9 变异用例已有）；新增 **A11 多档页**（`fixture` 闭集扩为 `/^fail[A-Za-z0-9]*$/`、trace 按 `(pageId, fixture)` 建键、`checkEvidence` 按标签自己的 fixture 取 trace、doc 含 silent ⇒ 至少一条非 `fail` 专项档）；登记表加 **U8**（多档页不可表达，机制是 `FIXTURES_TONES` 单值 + `traces[pageId]` 按页覆盖） | TM 卡 `t_08b1cc9d` 交付（99 条主树基线）；QA 子卡 `t_583a9feb` 四条判据实质全过、指出卡文期望值写错一处、并实测出 U8（`fail_kind: [silent, mechanism]` 自建页必红）；PM 复核：`npx vitest run` 11 文件/194 ≠ `--exclude '.worktrees/**'` 6/99（TM 的虚报一倍属实）、门 6 `fixtures=2/2` 绿、源码确认 `traces[pg.pageId]` 按页覆盖是 U8 的机制 |
| v5.9 | 新增 **A12**（`mechanism` 必带定位证据 + `guard.block` 匹配 fail-closed，顺序先 fail-closed 再下限），并裁 `model-flake` 不框（单 trace 证明不了抖动）；登记表加 **U9**（model-flake 证据形态，`靠后续设计卡`）与 **U10**（`fixtures.ts` 的 `expect` 字段 = 死规格源，删除）；catalog §9.1 页 1 改 `mechanism + silent` | dt-aim 实测 mechanism 侧假绿（删 `guard.block` 只留 `notEquals` → 门绿 EXIT=0）并指出 `:54` 与 `:53` 注释相反；TM 独立读码确认根因在 `:54` 并把 `model-flake` 排除理由收窄（能表达 ≠ 能证明）；PM 复核 registry 两页均超下限，零回归 |
| v5.10 | **A12 实现并合并**（`20e1fe6`，合并 `8851005`）：`evidenceHolds` 的 guard.block 改 `isStr(ev.rule) && e.rule === ev.rule`（堵 `undefined === undefined`），`checkKinds` 给 `mechanism` 加 `hasLocator` 下限（`guard.block{rule}` / `note{contains}`，空壳在形状层 `fixture.evidence` 与形态层 `fixture.evidence-weak` 各拒一次）；§0.1 门 6 改 A1–A12、基线改 **9 文件 / 121 条**，未闭合项显式列 U1/U9/U10；§6.0.1 实现状态补 A12 | `wt/t_da890410`（dt-tm）交付后编排会话合并并独立复现：`npx vitest run` 9/121 全绿、`gate:docs --now 2026-11-08` → `fixtures=2/2` EXIT=0、`pnpm build` 613 ms；反例两枚均红且违规码正确（真表去掉 `guard.block` 只留 `terminatedBy` → `EXIT=1` 仅 `fixture.evidence-weak`；换空壳 `{kind:'guard.block'}` → `fixture.evidence` + `fixture.evidence-weak`、`fixtures=0/2`），恢复真表 → 绿 |
| v5.8 | A11 + A7.1 **已实现并合并**（`442bcee`）：`fixture` 形态闭集、trace 按 `(pageId,fixture)`、`checkEvidence` 按标签取、对称覆盖、`run-failed` 按标签扣除且定位改指 `fixtures.ts` 的导出、无归因 N<M 开火 `coverage-mismatch`。**撤回 v5.7 的归因等式**（其前提"无归因分支不可达"被证伪：`runPage → undefined` 就是可达路径，红用例 `tests/multi-tone.test.ts:299`）；U8 从登记表删除（D1 同例）；测试基线改 **8 文件 / 117 条**；§0.1 门 6 行改为"A1–A11 全部实现，未闭合仅 U1" | PM 合并 `wt/t_a1efd818`（`c84bbb4`）+ `wt/t_d26af09e`（`9d164d0`）后重跑：8 文件 / 117 条全绿、`fixtures=2/2` 绿、`.worktrees/` 已进 `.gitignore` 且有用例守卫。**两张卡 done 时分支都未合并**——completion-contract=local-only 的语义是 worker 只提交到 worktree 分支，合并与合并后复跑是 PM 的活 |
| v5.7 | **A7.1 守恒口径改写为"归因等式"** `ran + Σaccounted === expected`（每条归因违规带 `accounted`；不成立 → `fixture.counts-drift` 且打印三数），取代 v5.6 的"归因穷尽"——后者在端到端上不可达（QA 追码：N<M 成因恰好只有三条，故"无归因"分支是死断言）；A11 细则第 4 条注明**多值页必填 `fail_kind` 已在 `checkKinds` 实现**，只补"每档至少一条标签归属" | QA 认 (b) 标签级并给出唯一期望值（`2/3` + 一条 `run-failed` + 无 `coverage-mismatch` + `file=fixtures.ts`）；PM 复核 `checkKinds:206` 确认多值页必填已存在，撤回"成本 4 行"里重复的那一半 |
| v5.11 | 新增 **A13**（`model-flake` 必须有可判别的对照证据）：条目级 `also` / `diverges` 两字段；判别器闭集 = `terminatedBy` / `event-count:<结构事件类型>` / `guard.block.rule`（`outputChars` 仅辅助、不得单独声明）；六条断言 + 六个违规码（`fixture.flake-pair` / `no-evidence` / `pair-input` / `pair-identical` / `pair-undeclared` / `pair-weak`）；四条不变量（trace 键不扩、`also` 不产生标签覆盖、A5 只看主档、零 schema/零 runner 契约变更）；登记表 **U9** 由「靠后续设计卡」改 **`可守·未实现`（规格已签，等落地）**并给出关闭条件；新登记 **U11**（`llm.call` 无内容标识 ⇒ 同输入只到"等长"，接 proxy 档前必做）、**U12**（多 `fail_kind` 页标签数不足；PM 裁定页 6 的第二标签复用 `no_termination_condition`，词表 15 条不变；页 1/5/12 由 batch-1 按同一规则提出、PM 逐条签，不许自造新词）、**U13**（页 13 的 `silent` 侧待判）；合并 `docs/u9/`（`ffb82d3` → 合并 `efcf89a`） | 设计卡 `t_806ca133`（dt-aim）交付后 PM 按 Round 2 执行视角独立复跑验收：`node docs/u9/probe.mjs` EXIT=0（①两档相同→拒 / ②有差异未声明→拒 / ③一致→过 + 附1–3）、`--mutate` EXIT=1、`npx vitest run` 9 文件 / 121 条全绿、`gate:docs --now 2026-11-08` → `fixtures=2/2` EXIT=0、`git diff --stat master...HEAD` 仅 `docs/u9/` 三文件（+739，无越界）；判据引用的 E3 链逐条读码复核成立（`core.ts:58–60` 到上限即抛、`:96–98` 收成 note、`fail-fixtures.json:24` supervisor 同款、`fail-fixtures.mjs:74–79` `hasLocator` 接受 `note{contains}`）；Round 1 三条必修（页 6 mechanism 证据形态、A13.2 收敛为单码 + 语义表补齐、页 7 具名包装写成硬要求）逐条复验已落地 |
| v5.12 | **A13 实现并合并**（`f453e1c`，合并 `6495a97`）：`fail-fixtures.mjs` 加判别器闭集 + `diffSet` / `sameInput` / `checkFlakePairs`（A13.1–A13.6，报错打印实际 `D`）、`tones` 并入 `also`（trace 键不扩）、`tests/flake-pair.test.ts` 17 条；页 6/7/13 三页 + catalog §1 行 6 第二标签；§0.1 门 6 改 5 页 / A1–A13、基线改 **10 文件 / 156 条** 与 `fixtures=6/6`；登记表**删除 U9**（关闭条件达成），U12 记页 6 已补、页 1/5/12 待 batch-1，**U13 裁定**保持页 13 `model-flake`、`silent` 侧另开卡 | 实现卡 `t_4a09b279`（dt-tm）交付后 PM 按 Round 1 制品视角独立复验：`npx vitest run` 10 文件 / 156 条全绿、`gate:docs --now 2026-11-08` → 5 页 `fixtures=6/6` EXIT=0、逐页 `--file` 三页各绿、`pnpm build` 441 ms；四类反例（删 `diverges` 一项 → `pair-undeclared` 并打印 `D=[event-count:guard.block,guard.block.rule,outputChars,terminatedBy]`；`diverges` 改一字 → `pair-undeclared`；mechanism 带 pair → `flake-pair`；闭集外 `note.text` → `pair-weak`）在新实现上 EXIT=1、把同一批表喂给**旧实现**（`master:scripts/lib/fail-fixtures.mjs`）全部 EXIT=0 绿 ⇒ 判据确为新增；`pair-identical` 由端到端副本页用例复跑（EXIT=1 且违规仅 1 条）；与探针判定等价改用**差分实验**复核（探针 6 组假 trace 喂落地 `checkFlakePairs`，结论与码逐组一致）；改动面越卡文一处：`scripts/lib/fail-fixtures.d.mts`（新导出类型）与 `src/registry.ts`（三页注册，registry↔表↔目录同集用例要求），实现者已在 `scope_deviations` 申报，接受 |
| v5.13 | **batch-1 四页 + 门 1 两条收口，文档按真值重写**：页面 **5 → 8**（`90a66cb` 合并 batch-1：页 2 routing `fa2393f` / 页 3 parallelization `29b277a` / 页 5 evaluator-optimizer `f495606`，页 1 加 `failSilent` 档 `ca721a0`）；`fixtures` 口径 **6/6 → 11/11**（分子 = 8 页**声明标签总数 11 条**，不是 fixture 数）；`fixtures.ts` 的 `expect` 字段删除、**U10 关闭**（`9ec51a6` / 合并 `90a66cb`）；门 1 `schema:budget-exhaustion-typed` 实现（`19d01ad`：上限路径直接 push `guard.block{rule:'steps-over-max'}`、`validate` 加 typed 判据）与 §1.2 静态门绑 registry（`e46c93a`）；§0.1 门 1 / 门 2b / 门 6 / 测试基线四行按实跑真值重写（基线 **10 文件/156 条 → 11 文件/199 条**，`pnpm build` 464 ms，首屏 44.09 / worker 46.98 / 框架 304.92 KiB gz）；**U12 收口**：页 1 第二标签 `no_schema_retry`、页 5 第二标签 `no_termination_condition`（均取自 §3 现有 15 条，零新增词；页 12 建页时适用同一规则）；**U13 处置**：页 13 保持 `model-flake`，`silent` 侧开卡（标题/判据/依赖写在登记表，本卡不建卡）；**A13 与 batch-1 判据并存**：A1–A13 全部保留、`scripts/lib/fail-fixtures.mjs` 一字未改，三条撞预算标签的证据从 `note{contains}` 升级为 typed `guard.block{rule:'steps-over-max'}`（更严，非放宽） | 文档收口卡 `t_3768b478`（dt-pm）在 master `19d01ad` 基线上实跑：`npx vitest run` → `Test Files 11 passed (11)` / `Tests 199 passed (199)`；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：8 页，词表 15 条，fixtures=11/11，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 464ms`（另一次 481ms）；`rg -n "expect:" src/scenarios --glob '**/fixtures.ts'` 零命中（EXIT=1）。两条变异本卡独立复现（E2）：删 `core.ts` 的 `events.push` → `Tests 22 failed` 且门 6 EXIT=1 精确指到 evaluator-optimizer / react / supervisor 的 `no_termination_condition`；从 `src/registry.ts` 撤一页 → `expected 7 to be 8` + 期望表缺键，2 failed（恢复后 199/199 + 门 6 绿，工作区 0 dirty）。改动面仅 `docs/` 两文件（`git diff --stat master...HEAD`）。**残余**：`docs/u9/README.md:31/:212–214/:337` 仍以 E3 断言"步数上限耗尽**不是** `guard.block`"，已被 §1.1 落地推翻；按本卡改动面约束未动该文件，留单独文档修订卡 |
| **v5.14** | **batch-2 四页落地 + 文档按真值重写**：页面 **8 → 12**（合并 `e5f2704`）；`fixtures` 口径 **11/11 → 15/15**（分子 = 12 页**声明标签总数 15 条**，不是 fixture 数）；§0.1 门 2b / 门 6 / 测试基线三行按实跑真值重写（门 2b **12/20 页**＝手写 10 + 框架 2、基线 **11 文件 / 199 条 → 227 条**、`pnpm build` 444 ms、首屏 **53.47** / worker **47.68** / 框架 **305.62** KiB gz）；门 1 §1.1 / §1.2 的 ✅ 在 12 页基线重跑变异复核；**U2 / U4 关闭**（A6/A7/A8 早已落地、5 个 `silent` 页均有 quality-gate 证据）；新登记 **U14**（§2b 子串断言在 `tests/scenario-gates.test.ts:87/98` 残留）、**U15**（§6.1 规则 7 措辞无机器判据）；U12 / U13 行里的 `fixtures=` 数字同步为现值 15/15 与补完页 13 后的预期 16/16 | 文档收口卡 `t_1397706f`（dt-pm）在 master `e5f2704` 基线上实跑：`npx vitest run` → `Test Files 11 passed (11)` / `Tests 227 passed (227)`；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：12 页，词表 15 条，fixtures=15/15，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 444ms`（另两次 440 / 452 ms，master 上复跑 452 ms）；`gzip -c dist/assets/*` 实测 54,014 / 48,827 / 312,953 B。**四条变异本卡独立复现（E2）**：①删 `src/runtime/core.ts` 的预算 `guard.block` push → `Test Files 9 failed / 2 passed`、`Tests 22 failed / 205 passed`（共 227），门 6 `EXIT=1` 且 3 条 `fixture.no-evidence` 精确指到 evaluator-optimizer / react / supervisor；②从 `src/registry.ts` 撤页 `self-consistency` → `expected 12 to be 11` + 期望表集合不等，`scenario-gates` 2 failed；③页 9 映射表 `stale-rule` 改一字 → 门 6 `EXIT=1` 而 `tests/scenario-gates.test.ts` 仍 30/30 绿（U14 的证据）；④页 8 `quality-gate:stale-memory` 改一字 → 门 6 `EXIT=1` 精确报 `evidence[1]`（U4/A6 的证据）。四条恢复后 `Tests 227 passed (227)` + 门 6 绿，两树 `git status --porcelain` 空。改动面仅 `docs/` 两文件（`git diff --stat master...HEAD`） |
| **v5.14 · 页 4** | **orchestrator-workers 落地**（`02092c2`）：**框架页**（`@langchain/langgraph`）/ 标签 `unplannable_subtasks`（`mechanism`）/ fail 档 `fail`；两态 = ok `completed` + `note{marker:归并通过 3 个子任务}`，fail `guard.block{rule:'unplannable-subtasks'}` + `terminatedBy≠completed` + `note{contains:'marker:返工 1 个子任务'}`；cost `mock-fixtures` 区间 [5.3, 5.5]（4 次调用） | 卡 `t_db236f85`（dt-im）交付，QA `t_3c11b4fa` 自建探针冷跑读字段（非子串）复核两态成立；门 6 的 `fixtures=15/15` 涵盖本页 1 条标签 |
| **v5.14 · 页 8** | **memory 落地**（`aab4b8f`）：**手写页** / 标签 `no_eviction_policy`（`silent`）/ fail 档 `failSilent`；两态 = ok `completed` + `note{marker:记忆命中 7 天}`，fail `terminatedBy=completed` + `guard.block{rule:'quality-gate:stale-memory'}` + `note{marker:记忆未命中 7 天}`（`memory.read{turn-4,hit:false}`）；cost 区间 [3.6, 3.9]（ok 4 次 / failSilent 6 次调用） | 同上；本页是 U4 关闭的直接证据（`silent` 页有 quality-gate 证据），本卡用它做 A6 反向对照（rule 改一字 → 门 6 `EXIT=1`） |
| **v5.14 · 页 9** | **guardrails 落地**（`8ccdd27`）：**手写页** / 标签 `stale_rule_definition`（`mechanism`）/ fail 档 `fail`；两态 = ok `completed` + `note{marker:放行 ORD-1024}`（旧格式放行），fail `guard.block{rule:'stale-rule:order-id-format'}` + `terminatedBy≠completed` + `note{marker:误杀 合法订单号 A-2024}`；cost 区间 [1, 1.5]（ok 2 次 / fail 1 次调用） | 同上；本卡用本页 `rule` 改一字做 U14 的对照实验（门 6 红、`scenario-gates` 仍绿） |
| **v5.14 · 页 10** | **hitl 落地**（`452419d`）：**手写页** / 标签 `approval_fatigue`（`silent`）/ fail 档 `failSilent`；`hitl.ask` / `hitl.answer` 成对出流；两态 = ok 4 真 1 假 + `note{marker:审批有驳回 1/5}`，fail 5×`approved:true` + `note{marker:审批全放行 5/5}` + `guard.block{rule:'quality-gate:approval-fatigue'}`（`terminatedBy=completed`）；cost 区间 [1, 1.1]（审批是人时、不进字符比） | 同上；QA 附带指出本页正文 `:28`/`:63` 两处「实测」措辞（§6.1 规则 7）→ 本卡登记 **U15**（不动 `src/**`） |
| **v5.15** | **batch-3 四页落地 + 16 页文档收口**：页面 **12 → 16**（`c0d6be8` 页 12 / `d237047` 页 14 / `7da7c5c` 页 15 / `8148303` 页 16 —— 四个提交在 master 上**线性落地**，没有 batch-3 合并提交）；`fixtures` 口径 **15/15 → 19/19**（分子 = 16 页**声明标签总数 19 条**，不是 fixture 数）；§0.1 的门 1 / 门 2b / 门 6 / 测试基线四行按 16 页实跑真值重写（门 2b **16/20 页** = 手写 13 + 框架 3；基线 **11 文件 / 227 条 → 255 条**；`pnpm build` **467 ms**；首屏 **64.42** / worker **49.04** / 框架 **306.99** KiB gz，`gzip -c dist/assets/*` 合计 430,304 B）；§1.1 / §1.2 的门 1 ✅ 在 16 页基线重跑变异复核；**门 2 / 3 / 4 / 7 只按实况写、不预支**（门 2 = 0，待 `t_eba01e68`；门 3 = 0，用户裁定不做 Playwright E2E、轻量版 `tests/gate3-lite.test.ts` 待 `t_d5c26028`；门 4 = 0/5，已归档推迟；门 7 = 0，三条 `bundle:*` 当前只报告不阻塞）；catalog §1/§2 十六行全部标「已落地」并给 doc 路径，§9.1 补页 12/14/15/16 备注；**U2 / U4 复核仍成立**（U4 扩到 **8** 个 `silent` 页）、**U12 收口**（页 12 单档 `silent`，无需第二标签）、U13 指向已建卡 `t_a258adf1`、新登记 **U16**（`framework:no_retry_no_jitter` 零实现）、U14 行号同步为 `:103/:114` | 文档收口卡 `t_5b3c3fad`（dt-pm）在 master `8148303` 基线上实跑：`npx vitest run` → `Test Files 11 passed (11)` / `Tests 255 passed (255)`；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：16 页，词表 15 条，fixtures=19/19，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 467ms`（ff 落 master 后复跑 **495 ms**，产物字节相同）；首屏三件实测 241 / 513 / 65,218 B，worker 50,220 B，框架 314,353 B。两条门 1 变异本卡独立复现（E2，恢复后工作区干净）：①删 `src/runtime/core.ts` 的预算 `guard.block` push → `Test Files 9 failed / 2 passed`、`Tests 22 failed / 233 passed (255)`，门 6 `EXIT=1` 且 3 条 `fixture.no-evidence` 精确指到 evaluator-optimizer / react / supervisor；②从 `src/registry.ts` 撤页 `self-consistency` → `expected 16 to be 15` + 期望表集合不等，`scenario-gates` 2 failed / 34 passed。改动面 = `docs/` 两文件 + `tests/verify-docs.test.ts` **一处**（反向门用例的行 11 锚定从「写死整行」改成「行 11 最后一个单元格」正则 —— 因 §1/§2 表格新增 `落地` / `doc` 两列；语义与断言目标不变，**越卡文「只含 docs 两文件」的这一处已在交付里申报**）。**本版只记录、未修复的缺陷**：页 12↔页 5 两条互链各少一级 `../`（404）、页 15 `doc.md:80`「6 个 `step`」实测为 5 —— 两条都在 `t_45e363a0` 修；页 12 `fail_kind` 单档 `silent` 与 §9.1 row 12 的 `silent + mechanism` 冲突，**待裁**（本卡不拍板）。**v5.16 补记**：本行提到的三条「待收口」都已落地——门 2 由 `af4c787`（`t_eba01e68`）、门 3 轻量版由 `c5a8468`（`t_d5c26028`）、门 7 由 `781cf3f`；D1/D2 两条缺陷由 `b04a95f` 修复（互链双向 `test -f` OK、页 15 改为 5 个 `step`）。**仍待裁**：页 12 的单档 `silent` 与 catalog §9.1 row 12 的 `silent + mechanism` 冲突（v5.16 未拍板，等用户裁） |
| **v5.15 · 页 12 / 14 / 15 / 16（四条一记）** | **batch-3 四页一条，哈希即上行的四个提交**：<br>· **页 12 reflection**（`c0d6be8`，手写）：`silent` / `same_source_judge_no_signal` / fail 档 `failSilent`；fail 证据 = `terminatedBy=completed` + `guard.block{rule:'quality-gate:self-judge-no-signal'}`（`scenario.ts:52`）。**与页 5 的对照关系**：两页共用同一条标签、是互补的两半 —— 页 5 演「同源裁判给的只是噪音」，页 12 演「噪音的来源是缺外部判据」（任务卡带外部可核验判据 → 外部校验这一支收敛；没有 → 同源自评 `score=10` 而稿子缺监控）。对照节两边 `doc.md` 都已写；**但互链路径各少一级 `../`（实际指向不存在的目录 → 404），缺陷在 `t_45e363a0` 修，本版不记为已落地**。<br>· **页 14 RAG**（`d237047`，手写）：`silent` / `unsupported_by_retrieval` / `failSilent`；fail 证据 = `completed` + `guard.block{rule:'quality-gate:unsupported-by-retrieval'}`（`scenario.ts:42`），无据判定由 `unsupportedNumbers()` 数答案里的数字，不靠文案子串。<br>· **页 15 durable run**（`7da7c5c`，框架）：`mechanism` / `non_resumable_state` / `fail`；fail 证据 = `error` + `throw`（`scenario.ts:90`）+ note「检查点不可解析 重跑 3 步」，证据是 `parseCheckpoint()` 反序列化失败，不是「崩了」这件事实本身。（该页正文 `doc.md:80` 写「6 个 `step`」、实测 5 —— 缺陷待 `t_45e363a0` 修。）<br>· **页 16 成本预算**（`8148303`，手写）：`silent` / `unmeasured_cost` / `failSilent`；fail 证据 = `completed` + `guard.block{rule:'quality-gate:unmeasured-cost'}`（`scenario.ts:39`）；页面三个比值全由 `costBreakdown(events)` 从 `llm.result.outputChars` 算出，`fixtures.ts` 的 `oneshot` 只是 `premiumRatio` 的分母（不来自测量） | 卡 `t_5b3c3fad`（dt-pm）；QA 复核 `t_532e5853` 结论「阻断项 0」，其 D1（互链）/ D2（step 计数）两条必修进 `t_45e363a0`、D3（§9.1 row 12）待 PM 裁；门 6 `fixtures=19/19` 涵盖四页各 1 条标签 |
| **v5.16** | **门 1–7 全量对账（终版）+ 用户三条裁定入档 + 体积重钉 + 类型门基线复核**。§0.1 九行逐组按实跑重写（每行带命令与输出末行，不写"应该"）：门 1 增第 9 条 `schema:prompt-hash`（`781cf3f`，`Tests 60 passed`）；门 2 = **17 条快照入库 + `test.update:'none'` + `global-setup` 拒 `-u`**（`af4c787`；实测 `npx vitest run -u` → EXIT=1 且 `.snap` sha256 `28d03f1c…f214` 前后一致），并新增「唯一更新入口 `SNAPSHOT_UPDATE=1 npx vitest run -u`、`.snap` diff 单独审」；门 2b = **16/16 页**（分母更正 `/20 → /16`：catalog §1 的 10 行 + §2 的 6 行），**U14 关闭**（类型化 `matchesEvidence` + 字段白名单 + 期望表键集合护栏）；**门 3 降级**：`tests/gate3-lite.test.ts` 10 条静态门（`c5a8468`）为落地形态，`e2e:run-fail-button` / `e2e:cost-render-matches-events` 标**不适用（自用项目）**、`e2e:no-framework-chunk-on-handwritten` 保留但改静态形态（manifest 递归闭包 + 字节层双侧断言），并写清覆盖不到的点击层 / 渲染层；**门 4 推迟**：0/5、条文一条不删；门 6 三档实况（离线 ✅ / 路径触发 ✅ `sources=1/1` / 在线全量 ⚠️ 仅 `--dry-run` 形态、无 nightly）；**门 7 = 3 条有断言守 + 3 条体积门报告制**（`781cf3f`），`bundle:*` 不设上限、超了不阻塞、不为此改结构；**体积基线重钉并写「原值 → 新值 + 原因」**（首屏 65,972 → 66,932 B、worker 50,220 → 51,059 B、框架 314,353 → 314,648 B、`gzip -9` 合计 430,304 → 431,887 B）；§7.2 类型门复核 **8 错 → 8 错**，维持**预登记**并注明 `package.json` 无 `typecheck` 入口；登记表关闭 **U1 前半 / U3 / U5 / U11 / U13 / U14**，剩 **U1 后半 / U15 / U16**；不可守三条改成机制级理由（含「自用项目无门 3 兜底」）。`docs/pattern-catalog.md` 行 13 补回丢失的成本列（`≈2–3×`）与第二标签 `same_source_judge_no_signal`，§9.1 页 13 行改 `model-flake + silent`；`docs/u9/README.md` §0.1 那条已被 `19d01ad` 推翻的 E3 断言加「已过时，见 §1.1」标记（编排者巡检登记项） | 本卡（dt-pm `t_db074ddb`）在 master `1fbd32d` 上实跑：`npx vitest run` → `Test Files 18 passed (18)` / `Tests 353 passed (353)`（EXIT=0）；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：16 页，词表 15 条，fixtures=20/20，sources=16/16（离线·未取网），相对链接 2 条 / 违规 0 条，docs=16/16，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 781ms`（worktree；ff 落 master 后复跑 503 ms）；`node scripts/bundle-report.mjs` → report-only EXIT=0；`npx tsc -p tsconfig.json --noEmit` → 8 错 / EXIT=1；`npx vitest run -u` → EXIT=1 且 `.snap` 未变。改动面 = `docs/acceptance-gates.md` + `docs/pattern-catalog.md` + `docs/u9/README.md`（三份都是文档，零 `src/**` `tests/**` `scripts/**` 改动） |
| **v5.16 · 落地提交索引** | **页面**：页 4 `02092c2`（orchestrator-workers）/ 页 8 `aab4b8f`（memory）/ 页 9 `8ccdd27`（guardrails）/ 页 10 `452419d`（hitl）/ 页 12 `c0d6be8`（reflection）/ 页 14 `d237047`（rag）/ 页 15 `7da7c5c`（durable-run）/ 页 16 `8148303`（cost-budget）。**门**：门 2 + 门 2b `af4c787`；门 3 `c5a8468`；门 6 三档源 + 门 7 `781cf3f`；门 6 `oneshot` 基线 + `injected_globals` 对账（U3 / U5）+ 页 13 `silent` 侧（U13）`95324d5`；门 6 相对链接 `1fbd32d`；门 1 `19d01ad`（预算耗尽类型化）+ `e46c93a`（静态门绑 registry）+ `781cf3f`（`prompt-hash`）；互链与 step 计数修复 `b04a95f`。**门 4 = 用户裁定延后，无提交**（是裁定，不是遗漏） | `git log --oneline` 逐条核对（本卡基线 `1fbd32d`），每个哈希与 message 都对得上 |
| **v5.17** | **文档补账：门 4 五类故障清单补回 + 四条缺口改口 + 基线刷新**。**G3（核心）**：§4 新增 **§4.2 五类故障清单**，按 `git show 4cae018:docs/acceptance-gates.md` 原样补回 `sandbox:infinite-loop` / `sandbox:sync-block` / `sandbox:throws` / `sandbox:never-resolves` / `sandbox:emit-flood`（清单自 `a833caa` 起消失，而文档一直写「条文一条不删」）；**只补条文、不实现**，门 4 状态仍「延后（用户裁定 2026-11-08）0/5」，并把「没有可中断宿主」收窄为「只对 node 侧成立」（浏览器侧 `src/runtime/runner.ts` 有 Worker 宿主 + `terminate()` + 超时 `stub`，零测试）。**G1 / G2 / G4 / G5 改口（`e6f1f5f`；四条都是「绿了但不会红」，QA 卡 `t_feba5cdb` 逐条亲手变异复核）**：① **G1** `schema:limit-override-rejected` 新增 `tests/schema-limit-override.test.ts`（7 条：真 `execute({maxSteps:10})` 路径 / 手工 trace / `maxSteps=41` 报实际值 / 两条负向对照 / `MAX_STEPS` 取自 schema），变异 `sed -i '71d' src/runtime/schema.ts` → **3 failed**；② **G2** 门 3 的构建改**生产口径**（`childEnv()` 剥 `NODE_ENV` / `MODE` / `VITEST*` / `VITE*` + 与显式 `NODE_ENV=production` 构建逐字节对照），变异 `tests/gate3-lite.test.ts:67` 去掉 `|| k === 'NODE_ENV'` → **2 failed**（`NODE_ENV=test` 残留 + 两棵产物树文件集不同）；③ **G4** 门 6 分母双向闭合（`page.unregistered` / `links.page-missing`），变异删 `src/registry.ts` 的 `self-consistency` → 门 6 **EXIT=1**、`docs=15/15（scanned=16，未注册 1）`；④ **G5** `schema:prompt-hash` 补调用点判据（整条 prompt 的哈希 / 长 prompt 第 10 字符后 / 真 16 页 × ok-fail 按索引对齐），变异 `src/runtime/mock.ts:50` 改 `promptHash(prompt.slice(0, 10))` → **3 failed**。**页 12 两档（用户裁定 (b)，`af70e9a`）**：reflection 补 `mechanism` 档（`fail` 档 = `guard.block{rule:'steps-over-max'}` + `note{text:'error: steps-over-max:40'}`；对照实验把 limit 降到 8 → guard 恰好落在第 8 个用户事件之后，证明是真限流器不是硬编事件数组），`fixtures` 20/20 → **21/21**；catalog §1 行 12 标签补 `no_termination_condition`、§9.1 的「待裁」改为已按 (b) 补齐两档，**词表仍 15 条**（QA 卡 `t_7f107356` 冷跑三档读字段 + 两条变异：删 `core.ts:68` 的 `guard.block` push → 门 6 EXIT=1 且 4 处违规逐条点名；页 12 `rule` 改前缀 `steps` → 恰好 1 处违规）。**§0.1 按本版实跑刷新**：门 1 3 files / **64** 条（10+12+42）、门 2b **42** 条、门 3 **12** 条 + 生产构建体积（entry 185,345 B / worker 213,756 B / framework 1,194,506 B）、门 6 `fixtures=21/21` 与 `docs=16/16`、测试基线 **19 文件 / 371 条**、`pnpm build` **479 ms**、三份 gz 首屏 **67,941 B（66.35 KiB）** / worker **51,059 B（49.86 KiB）** / 框架 **314,648 B（307.27 KiB）**、`gzip -9 -c dist/assets/*.js \| wc -c` → **432,893 B** | 本卡（dt-pm `t_c3d82a67`）在 master `af70e9a` 上实跑：`npx vitest run` → `Test Files 19 passed (19)` / `Tests 371 passed (371)`（EXIT=0）；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：16 页，词表 15 条，fixtures=21/21，sources=16/16（离线·未取网），相对链接 2 条 / 违规 0 条，docs=16/16，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 479ms`；`node scripts/bundle-report.mjs` → report-only EXIT=0。上游证据：修复卡 `t_feba5cdb`（G1/G2/G4/G5 四条亲手变异）、`t_7f107356`（页 12 两档与门 6 冷跑）、终验复核 `t_0aaea645` 的 G1–G4 清单。改动面 = `docs/acceptance-gates.md` + `docs/pattern-catalog.md`（**零 `src/**` `tests/**` `scripts/**`**） |
| **v5.18** | **五条登记项全部收口（U1 后半 / U6 / U7 / U15 / U16）+ 两份文案钉死 + 基线刷新**。① **U15 关闭**（`50282b8`）：§6.1 规则 7 补上**机器判据原文**（`cost.source: mock-fixtures` 的页，正文出现「实测」且前一字不是「未」→ `prose.measured-claim`；front-matter 注释不计）；② **U16 关闭**（`50282b8`）：catalog §6 硬约束 #2 写清判据落地形态（重试次数 = 1 ⇔ 无任何重试配置；provider = mock ⇔ 只走注入 `ctx.llm`；扫描集合由 registry 推出；外加 langgraph `retry.js:69/71/75` 的机制自检，框架升级改默认重试时门自己先红）；③ **U6 关闭**：§6 钉死横幅文案 `本页来源已过期（stale），请以最新源为准` + `data-testid="stale-banner"`，由 `tests/banners.test.ts` **20 条**三层静态断言（判据 / 源码接线 / **构建产物**）兑现，不再「靠门 3」；④ **U7 关闭**：§6.1 钉死 `作者估计，未经实测`（**一字未改**）+ `data-testid="author-estimate-banner"`，与 U6 同一条断言链；⑤ **U1 后半关闭**：§6「在线全量」档改成实况（命令 / 16 源真取网 18.73s `EXIT=0` / nightly = hermes cron `0392d77e275a` 每天 22:40 / 本仓无 issue 通道 ⇒ 替代 = cron 通知 + 人工写 `stale:`）；⑥ **§0.1 与基线刷新**（21 文件 / 416 条、门 6 输出全文含新增 `措辞=` 与 `framework=` 两 token、`pnpm build` 837 ms、三份 gz 68,565 / 51,059 / 314,648 B、`bundle-report` report-only EXIT=0，并按 §7 规矩写「原值 → 新值 + 原因」）；⑦ **登记表** U1 / U6 / U7 / U15 / U16 全部移到「已关闭」，「靠门 3」栏清空；**`可守·未实现` 栏仍剩 D3 一条**（预登记、当前无对象可判），如实记账、不当成已清空 | 本卡（dt-pm `t_8aa3560a`）在 master `fb5d896` 上实跑：`npx vitest run` → `Test Files 21 passed (21)` / `Tests 416 passed (416)`（EXIT=0）；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：16 页，词表 15 条，fixtures=21/21，sources=16/16（离线·未取网），相对链接 2 条 / 违规 0 条，措辞=16 页/命中 0，framework=3/3（langgraph 1.7.2），docs=16/16，now=2026-11-08 → 绿`（EXIT=0）；`--online --now 2026-11-08` → `sources=16/16（在线·GET ok 16/fail 0）`、18.73s、EXIT=0；`pnpm build` → `✓ built in 837ms`；`node scripts/bundle-report.mjs` → 68,565 / 51,059 / 314,648 B，report-only EXIT=0。**五条变异本卡独立复现（E2；每条恢复后 `git status --porcelain` 空、门 6 回绿）**：① 页 `routing` 正文加「实测」→ `EXIT=1`、`doc.md:65:prose ✗ [prose.measured-claim]`、汇总 `措辞=16 页/命中 1 … → 1 处违规`；② **只在**该页 `cost.range` 注释里加「实测」→ `EXIT=0`、`措辞=16 页/命中 0`；③ 页 4 `scenario.ts` 加 `const retryPolicy = { maxAttempts: 3 }` → `EXIT=1`、**2 处** `framework:no_retry_no_jitter`；④ 页 4 **只加** `import { ChatOpenAI } from '@langchain/openai'`（一次不调用）→ `EXIT=1`、**2 处**同码（`import @langchain/openai` + `真实 chat client ChatOpenAI`）；⑤ 只删 `src/App.vue` 的 `stale-banner` 渲染块、保留 `bannersFor` → `Tests 2 failed`（`to contain 'data-testid="stale-banner"'` + `入口 chunk 里没有 stale-banner`），恢复 → `Tests 20 passed (20)`。**nightly 是真装上的、不是纸面**：cron `0392d77e275a`（`40 22 * * *`、Asia/Shanghai、`no_agent`、脚本 `~/.hermes/scripts/gate6-online-nightly.sh`），`env -i PATH=/usr/bin:/bin` 自测 stdout **0 字节** + 日志落 `HEAD=fb5d896` + `EXIT=0`，并由调度器 `run` 真触发一次（`last_status=ok`、日志时间戳 22:39:26）。**22:41:20 调度器自动首跑则是一次网络层假红**（`reflection/doc.md` 的 `sources[0].url` 报 `TypeError: fetch failed（已重试 1 次）`、`EXIT=1`，而同源在 22:35 / 22:37 / 22:47 三次 `GET ok 16/fail 0`）→ wrapper 随即加「**首跑红先复核一次、连续两次红才推通知**」，两分支都在副本仓自测过（抖动分支：首跑 `EXIT=1`、复核 `EXIT=0`、stdout 0 字节；双红分支：stdout 出 `FAIL（连续 2 次红，已复核）` + 违规行），两次全文都进日志（`RUN=1` / `RUN=2-confirm`）。那次投递本身也暴露了一个真问题：默认 profile 的群 chat 机器人不在群里，`[230002] Bot/User can NOT be out of the chat` 导致通知发不出去 → 投递目标已改成 dt-pm 的 1:1 会话并用一次性自测 job 验证 `ok`。**如实记账的三条**：(a) `可守·未实现` 栏仍剩 D3（预登记）；(b) `tests/gate6-u15-u16.test.ts` 端到端用例在并行压力下偶发失败（5 次全量跑中 1 次 `1 failed / 415 passed`，单跑 3/3 绿），**成因未定**、已开卡 `t_005e9440` 交 dt-qa；(c) `scripts/verify-docs.mjs` 的 notice 仍写「作者估算」，本卡不改 `scripts/**`、另开卡 `t_a9a43b82`。改动面 = `docs/acceptance-gates.md` + `docs/pattern-catalog.md`（**零 `src/**` `tests/**` `scripts/**` 改动**） |
| **v5.18.1** | **文档补账（docs-only）：notice 错字已修的过时陈述清掉 + 测试基线 416 → 418**。① **§0.1「测试基线」行**按 §7 规矩写「原值 → 新值 + 原因」：**21 文件 / 416 条 → 21 文件 / 418 条**，原因 = `t_a9a43b82`（`a13a075`）为 author-estimate notice 文案新增 **2 条**断言（`tests/verify-docs.test.ts`：单测 1 条 + `--file` CLI stdout 1 条），实测 `npx vitest run` → `Tests 418 passed (418)`；② **登记表 U7 行**把「notice 错字未修、另开卡」改成 **已修**（`a13a075`，notice 现逐字 `作者估计，未经实测`，两条用例守），U7 的「已关闭」状态不变；③ **§6.1 末「已知内文不一致（本卡不修）」整段改成「已修」**（不留半句旧账）；④ **v5.18 记账第 (c) 条已解决**：`a13a075` 修 notice 错字 + 2 条断言，基线 416 → 418 —— v5.18 那一行的 (c) 原文**原样保留、不改写**（追加账本口径）；⑤ `docs/**` 内旧错字只剩 v5.18 历史行一处（历史不改写），其余零命中。notice 仍只是 notice、不进退出码（`EXIT=0` 不变） | 本卡（dt-pm `t_084aa322`）在 master `a13a075` 上实跑：`npx vitest run` → `Test Files 21 passed (21)` / `Tests 418 passed (418)`（EXIT=0）；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：16 页，词表 15 条，fixtures=21/21，sources=16/16（离线·未取网），相对链接 2 条 / 违规 0 条，措辞=16 页/命中 0，framework=3/3（langgraph 1.7.2），docs=16/16，now=2026-11-08 → 绿`（EXIT=0，与 v5.18 逐字相同）；`rg -n 旧错字 docs/` → 只剩 v5.18 历史行；`rg -n 418 docs/acceptance-gates.md` → 本卡新增的三行（§0.1 补记 / 测试基线行 / 本行）。改动面 = `docs/acceptance-gates.md`（**零 `scripts/**` `tests/**` `src/**` 改动**） |
| **v5.19** | **门 4 从「延后 0/5」改为「最小实现 5/5」+ 边界写死 + 基线刷新**。① **§4.2 五类清单**：五条 `☐ 未做（0/5）` → 各写本版实测判决（`status` / `events` / `pending` / `terminatedBy` + 用例名 + 提交 `3ad7c14`），矩阵计数 **0/5 → 5/5**，并补两条结构性用例（C3/C4 重建链、连跑 3 轮指纹）；② **§4.1 / §4.2 状态行**改为 `最小实现（用户裁定：概念优先，不做完整功能）、5/5`，v5.17 的「延后／补回条文」记录与「没有可中断宿主」的理由**一字不删**，改成时间线（先延后 → 后按裁定做最小实现）；③ **新增 §4.3 边界条**：做 = 挪出主线程 + 超时 `terminate` + 重建可继续 + 五类判别器；不做 = 内存上限 / CPU 配额 / fs·net 权限隔离 / 浏览器端 E2E / 页面级回归，并写明宿主差异（Node `worker_threads` 在 `scripts/lib/sandbox/`；浏览器对应 Web Worker，**本仓只在 Node 侧验机制**），§7.1 五条隔离门仍预登记；④ **§0.1 刷新**：门 4 行重写；测试基线 **21 文件 / 418 条 → 22 文件 / 425 条**（原因 = `3ad7c14` 新增 `tests/sandbox.test.ts` 7 条）；`pnpm build` **454 ms**；三份 gz 68,565 / 51,059 / 314,648 B 与 `bundle-report` 三个数**逐字节未变**（沙箱宿主不进前端产物）；门 6 汇总行复跑**逐字相同**；顺手更正门 2 行的陈旧 `.snap` 哈希（`28d03f1c…f214` → `012888db…b627`，`af70e9a` / `1d80121` 两次改写后一直沿用旧值）；⑤ 登记表状态行补 v5.19 一句（本轮不涉及任何 U/D 行，**D3 仍留着**）。**QA 五条变异（`t_463c212b`）全部亲手弄红，无一条红不出来**：① `host.ts` `opts.timeoutMs ?? DEFAULT` → `60_000`：`AssertionError: expected 60059 to be less than 3000`（timeout 判据）；② 删 `if (events >= maxEvents) finish('flood','flood')`：`expected 'ok' to be 'flood'`（emit-flood）；③ **关键判别器** `runInSandbox` 改同进程直调 `TASKS[taskName]({emit})`：`expected 'ok' to be 'timeout'`（用例被 10s `Atomics.wait` 冻住 10015 ms）；④ 删父侧 `case 'error'` 分支：`expected 'worker exited before verdict (code 0)' to contain 'boom'`（throws）；⑤ 删 `worker.terminate()` + `exited` 等待：`expected 1 to be +0`（`liveSandboxWorkers`，泄漏）。五条恢复后全量 22/425 连跑 4 次全绿、工作区干净（QA 自跑）。**本卡独立复现（E1）**：自写探针（scratch，不入库）跑五类 + ok 共六条任务的判决 + `threadId` 1→6 + `liveSandboxWorkers()=0`；`npx vitest run` 22/425 绿、门 1 64 / 门 2 18 / 门 2b 42 / 门 3 12 / 门 7 10、`npx vitest run -u` → EXIT=1 且 `.snap` sha256 前后一致、门 6 EXIT=0、`pnpm build` 454 ms。**如实记账**：① 卡面写的 `src/runtime/sandbox.ts` / `src/runtime/sandbox-worker.mjs` **不存在**，实际实现是 `scripts/lib/sandbox/{host.ts,worker.mjs,tasks.mjs}`（偏离原因 = 门 7 判据，QA 已 E2 复现；本版照实际路径写，未把偏离写成“按卡面落地”）；② **已闭合（`d93a924`，本卡 `t_b60e91b4`）**：`scripts/lib/sandbox/worker.mjs:3` 的陈旧注释（曾引用不存在的 `src/runtime/sandbox.ts`）已改为 `scripts/lib/sandbox/host.ts`；`rg -n "src/runtime/sandbox" scripts/ tests/ src/` **零命中**（本文件里另有两处该字符串，都是「把 `host.ts` 复制成 `src/runtime/sandbox.ts` → 门 7 变红」的变异实验记录，刻意保留、不是陈旧引用）；③ **已闭合（`d93a924`，本卡 `t_b60e91b4`）**：`terminate()` 被拒不再挂死 —— 等「terminate + exit」抽成 `settleWorker()`（`Promise.allSettled` + 有界宽限 250ms，到点就放弃等待），`finish()` 改用它，成功路径仍是 `terminated:true` + 真退出码；新增用例 **3 条**（`tests/sandbox.test.ts` → `门 4 · settleWorker()：terminate 被拒或线程不退也不许挂死`，喂 fake 对象、不起真线程）：a 成功路径 → `{terminated:true,exitCode:0}` · b terminate 被拒 + exited 永不 settle → 宽限内 `{terminated:false,exitCode:undefined}` · c terminate 被拒但 exited 兑现 → `{terminated:false,exitCode:3}`。**变异自证**：删掉兜底只留 `Promise.all` 且不 catch → b / c 两条 `Error: Test timed out in 5000ms.`（`Tests 2 failed \| 1 passed \| 7 skipped (10)`，EXIT=1），恢复后 `Tests 10 passed (10)`。改动面 = `docs/acceptance-gates.md`（**零 `src/**` `tests/**` `scripts/**` 改动**） | 本卡（dt-pm `t_3214a364`）在 master `3ad7c14` 上实跑：`npx vitest run` → `Test Files 22 passed (22)` / `Tests 425 passed (425)`（EXIT=0，首次 27.28s）；`node scripts/verify-docs.mjs --now 2026-11-08` → `门 6：16 页，词表 15 条，fixtures=21/21，sources=16/16（离线·未取网），相对链接 2 条 / 违规 0 条，措辞=16 页/命中 0，framework=3/3（langgraph 1.7.2），docs=16/16，now=2026-11-08 → 绿`（EXIT=0）；`pnpm build` → `✓ built in 454ms`；`node scripts/bundle-report.mjs` → 68,565 / 51,059 / 314,648 B，report-only EXIT=0。上游证据：实现提交 `3ad7c14`、QA 复核卡 `t_463c212b`（五条变异 + 探针三次连跑 + 门 7 偏离 E2） |
| **2026-11-23 · 门口径收口 9a（按实测重钉）** | ① **verify 分档入档**：「测试基线」行拆两档 —— `pnpm verify:fast` **45 文件 / 974 条**（mock 档，零外呼由 `tests/mock-no-egress.test.ts` 断言）+ `pnpm verify` 额外跑 `pnpm test:live` **1 文件 / 1 条**（真模型烟测）；原值 = 2026-11-13 单档 `pnpm verify` 32 文件 / 689 条；② **门 5 口径边界**：新增 §5.2 —— 真模型不可复现，`determinism:*` 5 条保留但含义降级为 mock 档内两次跑等值；真模型侧改由 `tests/live/smoke.live.test.ts` 单次完整性断言承担（`fetch_calls >= 1` / `terminatedBy === 'completed'` / 无 `llm-fallback` 留痕 / `validate()` 为空 / `llm.result.model !== 'mock'`），**live 覆盖 1 页 × 1 栈（base/react × langgraph），不是 20 页保证**；③ 「门 6」行①按 `pnpm verify:fast` 汇总行重钉（`now=2026-11-23`，20 页 / 词表 15 / fixtures 29/29 / sources 20/20 离线 / framework 3/3 / docs 20/20 —— 数字与 2026-11-13 记录逐项相同）；④ **体积重钉**（§0.1「测试基线」行 + §7 三条）：首屏 161,936 → **191,615 B**、worker 55,073 → **59,189 B**、框架 318,687 → **471,415 B**（`ai` 进框架 worker，`7a2fc34` / `3f96ceb`）、`gzip -9` 合计 697,053 → **1,049,619 B**、入口原始 421,761 → **575,433 B**；⑤ **门 2 / 2b 现状复核结论**：门 2 `snapshot.test.ts.snap` 条数 41 **一致**，`.snap` 哈希重钉 `5a3da307…e9fc06` → `6aead8ef…b441e6`（差量归因 = `bd4259c` → `6b4d8c49…` → `d04e6a3` 现值，条数不变）+ 登记双栈新增 `dual-stack-pages` / `batch2-pages` 两档快照各 20 条；门 2b `tests/scenario-gates.test.ts` **54 条 / 20 页，一致，未改**；⑥ §8「引入后端或数据库」→ **已确认（用户裁定 2026-11-14：`server/` 后端 + 凭据只在 `server/env.mjs` 一处读）**；⑦ 门 5 行按 mock 档口径改写。其余各行本版未重跑、未改 | 本卡（dt-tm `k9a`）在 worktree `wt/k9a-gates-doc`（分支 `wt/k9a-gates-doc`，基线 master `6230e66`）实跑：`pnpm verify:fast` → **EXIT=0**，`Test Files 45 passed (45)` / `Tests 974 passed (974)`、门 6 汇总行 `…docs=20/20，now=2026-11-23 → 绿`、`✓ built in 922ms`、`bundle-report` 191,615 / 59,189 / 471,415 B + report-only EXIT=0；`pnpm test:live` → **EXIT=0**，`live: page=base/react stack=langgraph fetch_calls=1 ms=3823 terminatedBy=completed` + `Tests 1 passed (1)`；`rg -c 'exports\[' tests/__snapshots__/*.snap` → 41 / 20 / 20；`npx vitest run tests/scenario-gates.test.ts` → `Tests 54 passed (54)`；`npx vitest run tests/gates.test.ts` → `Tests 10 passed (10)`；`git diff --name-only HEAD` → 仅 `docs/acceptance-gates.md`。**反证记录（卡面 Acceptance 5）**：把文档「测试基线」行的 `974` 改成错值后重跑 `pnpm verify:fast` → 仍 EXIT=0，即该数字**没有任何门在守**（全仓只有 `tests/gate7-scope.test.ts` 解析本文档，且只解析 §7 `scope:deps-allowlist` 的反引号包名行）——测试基线/门 6 汇总/体积等重钉值仅靠人工核对，卡面要求照实申报；改回后复跑 EXIT=0 |
| **2026-11-23 · 收尾（白名单唯一真源）** | ① **`scope:deps-allowlist` 白名单 7 → 9 条**：`ai`（框架 worker 注入）与 `pg`（`server/` 连 PostgreSQL）从 `tests/gate7-scope.test.ts` 的 `SCOPE_EXPANSIONS` 台账并入 §7 正文；② **台账机制整体删除**（const + 两条护栏用例「台账形状」「台账与正文不许重叠」），门 7 用例 19 → **17** 条；白名单自此只有 §7 一个真源；③ 「测试基线」行 fast 档 **974 → 972 条**（所减 2 条即上面删除的护栏用例），「门 7」行实测 `Tests 10 passed (10)` → `Tests 17 passed (17)`（10 是 v5.16 时点值，长期未重钉）；④ `CLAUDE.md` / `AGENTS.md` 的 `pnpm verify` 公式待同步（两文件为受保护代理指令文件，写入需审批弹窗放行） | 本卡（dt-pm 亲执，worktree `wt/k9c-closeout`，基线 master `73bb501`）实跑：`npx vitest run tests/gate7-scope.test.ts` → `Tests 17 passed (17)`；**反证**：把 §7 白名单的 `ai` / `pg` 两项临时删回 7 条 → `Tests 1 failed | 16 passed (17)`、`expected [ …(8) ] to deeply equal [ …(6) ]`，还原后 17/17 绿 —— 证明白名单仍咬得住、不是空转；`pnpm verify:fast` → **EXIT=0**，`Test Files 45 passed (45)` / `Tests 972 passed (972)`、门 6 绿（`now=2026-11-23`）、`✓ built in 907ms` |
| **2026-11-23 · K12 重钉（PM 合并后）** | ①「测试基线」fast 档 **972 → 981 条**（+9 = 三条 UI 回归各配一条能红的用例：`tests/state-panel.test.ts` +4 / `tests/ui-shell.test.ts` +3 / `tests/code-panel.test.ts` +2），文件数 **45** 不变；②首屏体积 **191,615 → 191,676 B**（`index.html` 243→242 + 入口 JS 186,674→186,709 + 入口 CSS 4,698→4,725）、`gzip -9` 合计 **1,049,619 → 1,049,657 B**、入口原始 **575,433 → 575,522 B**（`index-q45WWLYb.js`）；worker **59,189 B** 与框架 **471,415 B** 未变；③门 1 / 2 / 2b / 5 / 6 / 7 的断言与数字**本轮零改动**（本卡只改 `src/App.vue`、`src/ui/stackPanel.ts`、`src/components/{SplitHandle,CodePane}.vue` + 三个 `tests/*.test.ts`，`src/registry.ts` / `src/scenarios/**` / `server/**` / `docs/**` 在此之前零改动）；④**已知分母**：同板 K9 补账 `t_5c890d43` 的 worktree 改动**尚未提交/合并**（自带 +1 条），落地后本行应再钉（fast 档 982 条 + 当次实测体积） | 本卡（dt-pm 复核并合并，worktree `wt/t_2b2f2962` @ `5ba40f1`，合并后 master `e1eadd4`）实跑：`pnpm verify:fast` → **EXIT=0**，`Test Files 45 passed (45)` / `Tests 981 passed (981)`、门 6「20 页，词表 15 条，fixtures=29/29，sources=20/20（离线）…now=2026-11-23 → 绿」、`✓ built in 887ms`、bundle 191,676 / 59,189 / 471,415 B + report-only；`pnpm build` → **EXIT=0**（`✓ built in 891ms`）；`pnpm env:check` → **EXIT=0**；`gzip -9 -c dist/assets/*.js | wc -c` → **1,049,657 B**。**先红后绿由 PM 亲手复现（非转述）**：`git archive 1b5a6fe` 基线树 + HEAD 三份测试 → `3 failed / 7 failed | 62 passed (69)`（B1 ×4 `resolveStackOnSwitch is not a function`、B2 ×2 `expected '0' not to be '0'` / `expected '2px' to be 'var(--split-w)'`、B3 ×1 `expected false to be true`）；同一命令在合并树 → `3 passed (3)` / `69 passed (69)`。**顺带记一条既有 flake（与本卡零机制关联）**：`tests/sandbox.test.ts` 门 4 在 16 核满载（load avg 21–25）下偶发红（PM 本轮首次 `verify:fast` 红在该条，同一文件单跑 **3/3 绿**，复跑全量 EXIT=0）；根因 = 3 轮循环里 `timeoutMs: 300` 容不下 worker 冷启动，改它要动 `tests/sandbox.test.ts` / `scripts/lib/sandbox/**`（本卡边界外），建议单独开卡抬预算 |
| **2026-11-23 · K9 WIP 转正（A 口径，本卡 `t_8136c9ee`）** | ① **§2b.1 两桶审计归档**（20 行，`页 id | 标签 | fail_kind | 证据 | 触发形态 | 桶 | 理由`）成为两桶的**唯一真源**：`tests/scenario-gates.test.ts` 新增 4 条用例**解析本表**取桶（与 §7 白名单同一写法），WIP 里硬编码 `new Set([...])` 的桶名单**整体撤销**（用该常量名 `rg` 全仓零命中）——同一事实两处维护正是 `5ce8a0d` 废掉的 `SCOPE_EXPANSIONS` 反模式；结论 **报废 3 / 保留 17**（三条 = `fail_kind: model-flake`），处置 = 不删 fixture、只降级标注「不作确定性证据」；② **§2b 分母改正**：`16 页 / 手写 13 + 框架 3` → **`20 页 / 手写 17 + 框架 3`**（v5.16 的 `/16` 是页 18–20 落地前的旧分母）；③ **live 通道库转正**：`scripts/lib/live-gate.mjs` **385 → 179 行**（+ `live-gate.d.mts` 23 行），只接线 `tests/live/smoke.live.test.ts`；砍掉无调用点的导出 `checkLiveTrace` / `bandFrom` / `estimateCost` / `PRICE_HINT` / `resolveUpstream`（转内部）与 `--probe` CLI、进程内缓存、限流、`maxCalls`（裁定 A：不建全量档）；`GATE_MODE !== 'live'` **发请求前**抛错的硬闸门保留并常驻化成一条用例；`GATE_MODEL_CALLS_LOG` 只记次数（`call` 一行/次）；④ **门 5 补注入档全量两次等值**：20 页 × 各档 × 2 跑，`events` / `terminatedBy` 逐字段相等（零模型调用）；⑤ **实测踩到并修掉的坑**：`execute()` 期间 `globalThis.Date` 被 runtime 换成注入物（`src/runtime/core.ts` 遮蔽窗口），通道库用 `Date.now()` 计时恒得 `elapsedMs=0` → 改 `process.hrtime.bigint()` 单调时钟。| 本卡实跑（worktree `wt/k9e-wip-adopt`，基线 master `704cbf2`）：`npx vitest run tests/scenario-gates.test.ts` → **`Tests 59 passed (59)`**（54 + 5）；`pnpm verify:fast` → **EXIT=0**，`Test Files 45 passed (45)` / **`Tests 986 passed (986)`**（981 + 5），`门 6：…docs=20/20，now=2026-11-24 → 绿`，`✓ built in 876ms`，`bundle-report` 191,676 / 59,189 / 471,415 B report-only EXIT=0；`pnpm test:live` → **EXIT=0**，`Tests 2 passed (2)`，`live: page=base/react stack=langgraph fetch_calls=1 ms=3186 terminatedBy=completed` + `live: calls=1 promptTokens=187 completionTokens=226 failures=0 elapsedMs=10462 models=qwen3.8-flash×1`。**反证（E2，原文见 kanban 卡）**：① §2b.1 删 `memory` 行 → `Tests 1 failed \| 58 passed`，报「§2b.1 有 19 行，fail-fixtures 有 20 页」；①b `routing` 行改「报废」→ 报「…fail_kind 必须是 model-flake: expected 'silent' to be 'model-flake'」；①c 标签打字 → 报「§2b.1 写了 memory/no_eviction_polic，但 fail-fixtures.json 里没有这条」；② 临时置 `GATE_MODE=mock` → `fetch_calls = 0`，`Tests 1 failed (2)`，`[ELIFECYCLE] Command failed with exit code 1`；②b 拿掉硬闸门那一行 → 硬闸门用例 `promise resolved … 404 instead of rejecting`；③ 全部还原后 `Tests 59 passed` / `Tests 2 passed (2)` 复绿。**未 push、未合并** |
| **2026-11-23 · 裁定 A（K9 补账，A 方案）** | ① **裁定 A 入档**（用户 2026-11-23 选 A）：K9 门禁口径第 5 条「`pnpm verify` 默认 = 真模型全量档（限流 + 进程内缓存 + 首败即停，5–40 分钟）」**作废**；现行 `verify = gate:docs && verify:fast && test:live`，`test:live` 只覆盖 **1 页 1 栈**（`react` × `langgraph`）、只证明「通道通」；K9 验收合同 2 的「缓存命中数 / 花费估算」随之**不适用**（无缓存层、无批量真跑）、不追补；理由 = 自用项目 YAGNI（条文写在 **§6.0**）；② **§2b 正文矛盾修正**：覆盖分母 `16 页 / 手写 13 + 框架 3` → **`20 页 / 手写 17 + 框架 3`**，并注明 v5.16 的 `/16` 是页 18–20 落地**之前**的旧分母，判据真源 = `tests/scenario-gates.test.ts` 的 `EXPECTED` 顶层 20 页 + `Tests 54 passed (54)`；③ **新增 §2b.1 两桶审计归档**：20 行（`页 id | 标签 | fail_kind | 证据 | 触发形态 | 桶 | 理由`；证据逐字取自 `EXPECTED`，标签与 `fail_kind` 逐字取自机器真源 `src/registry/fail-fixtures.json`），结论 **报废 3 条 / 保留 17 条** —— 三条报废 = `fail_kind: model-flake` 的 `react/unverifiable_tool_result`、`structured-output/no_schema_retry`、`self-consistency/correlated_samples`；**处置 = 不删 fixture、只降级标注「不作确定性证据」**（删了会把 §2b 从 20/20 打到 17/20，且要改 `EXPECTED` 的断言语义 = 本卡明文禁止；mock 档内它们仍是可复现的失败形态），**删/留由 PM 拍**；④ **门 2 去长度耦合**：messages 摘要 content 列 `${m.content.length}` → `${m.content ? 'y' : 'n'}`，`.snap` sha256 **`6aead8ef…b441e6` → `ab5ef08…6dad`**（条数 **41** 不变、`doc.md` 原文 20 条未动），**反证**：给 routing 的 ok 档 fixture 文案加 1 个字符 → `tests/snapshot.test.ts` **42/42 绿**（并用临时探针证明该字符确实进了消息域：`3|assistant|9|2|y!|…` 恰 1 条红）；⑤ **门 6 汇总行补 ai-sdk 版本**：`framework=3/3（langgraph 1.7.2）` → **`framework=3/3（langgraph 1.7.2；ai-sdk 7.0.173 自检）`**（新增 `checkAiSdkPackage` 读已装包 `version`，读不到 fail-closed；`tests/verify-docs.test.ts` 新增用例「汇总行必须同时带 langgraph 与 ai-sdk 两个版本 token」，**反证**：删掉 ai-sdk 半个 token → `Tests 1 failed`、还原后 61/61 绿）；同时入档「**ai-sdk 栈页的 no-retry 守卫不在门 6 扫描集合内**（集合 = registry `runtime:'framework'` 3 页、全 langgraph），落在 `tests/dual-stack-pages.test.ts:133` 的 `maxRetries: 0` 正面锚点，门 6 只负责读版本自检」（§0.1 门 6 行 + §6 正文） | 本卡（dt-tm，worktree `wt/t_5c890d43`，基线 master `1b5a6fe`）实跑：`pnpm verify:fast` → **EXIT=0**，`Test Files 45 passed (45)` / `Tests 973 passed (973)`（**原 972 → 973**，+1 = 新增「两个版本 token」用例），门 6 汇总行 `…framework=3/3（langgraph 1.7.2；ai-sdk 7.0.173 自检），docs=20/20，now=2026-11-23 → 绿`，`✓ built in 1.29s`，`bundle-report` 191,615 / 59,189 / 471,415 B + report-only EXIT=0；`pnpm test:live` → **EXIT=0**，`live: page=base/react stack=langgraph fetch_calls=1 ms=2759 terminatedBy=completed` + `Tests 1 passed (1)`；`rg -c 'exports\[' tests/__snapshots__/snapshot.test.ts.snap` → **41**。**如实记账**：本轮 **4 次**默认并行度的 `pnpm verify:fast` 各红过一次、唯一红项恒为 `tests/sandbox.test.ts`（门 4「连跑 3 轮五类故障」，断言 `expect(r.terminated).toBe(true)`）；根因 = `scripts/lib/sandbox/host.ts` 的 `DEFAULT_TERMINATE_GRACE_MS = 250` 在 16 核满载（套件自身并行，load avg ≈ 44）下等不到 worker 的 `exit` 事件；**与本卡改动无机制关联**（本卡不碰 `scripts/lib/sandbox/**`、`src/**`）：同套件在未改动的 `wt/k9d`（master `1b5a6fe`）上 45/972 绿、本树 `--maxWorkers=2` 下 **45/973 绿**，第 5 / 第 6 次默认并行度实跑 EXIT=0（末次 = 最终树）作为本行证据。**遗留**：这条 250 ms 宽限在重载下会假红（不属本卡文件域，建议单独开卡调宽限或把该用例的预算与负载解耦） |
