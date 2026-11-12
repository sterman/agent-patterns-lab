# v6 · 交互式演示升级（UI / 双视角 / loop 互操作 / 真实 LLM / 文案）

状态：**待用户确认后执行**（PM 起草，2026-11-11）；**2026-11-12 布局口径已按用户要求修订（C1fix），见 §7**
项目：`agent-patterns-lab`（Vue 3 + Vite + TS，纯静态 SPA，16 页场景，22 测试文件 / 425 条，门 1–7）

## 0. 用户需求（原文 5 条）

1. 高分辨率宽屏展示不友好；代码无语法高亮；各场景缺说明与拓展信息
2. 缺双视角上下文可视化：用户视角（聊天式表象）+ 开发者视角（message 数组树 + State/记忆/行为日志）
3. 补一个不同 loop 之间集成与交互的例子，含打断与继续
4. 未接真实 LLM：用百炼 `qwen3.8-flash` / `deepseek-v4.1-flash-1017` 作全局演示模型，配置文件可配
5. 演示场景提示词不够具体、不贴近现实

用户已拍板：① live LLM 走 **Vite dev 代理**（key 只留本机 `.env`）；② loop 互操作**先出 2 页设计方案**再定题材；③ 16 页文案**全部改写，分两批**。

## 1. 拆分（5 个 change，3 批）

| # | change | owner | 交付物 | 依赖 |
|---|---|---|---|---|
| C1 | 宽屏 UI 骨架 + 代码高亮 + 场景说明面板 | dt-tm | 三栏响应式布局；可编辑高亮编辑器（懒加载 chunk）；`doc.md` markdown 渲染面板；场景分组导航；保留全部既有 `data-testid` | 无 |
| C2a | 消息域契约与 runtime 产出 | dt-im | `events.schema.json` 扩消息域（role/content/tool_calls/meta）；`core.ts`/`mock.ts` 产出 message 数组 + state 快照事件；门 1 静态绑定与门 2 快照同步更新 | 无（与 C1 文件域不重叠） |
| C2b | 双视角面板（用户 chat / 开发者 message·state·日志） | dt-tm | 聊天气泡视图；message 数组 JSON 树；state/memory 变化 diff；三视图与事件日志联动 | C1 + C2a |
| C3a | loop 互操作 2 页设计方案（数据流 + 时序图） | dt-tm | 设计方案文档：2 个候选题材 + Mermaid 时序/数据流 + 契约改动清单 + 验收判据 | 无 |
| C3b | loop 互操作场景实施（打断/继续） | dt-tm | 依 C3a 选题材落地新页面（含 ok/fail 两档 fixture + doc.md + 门 6 登记） | C3a + C2a |
| C4 | 真实 LLM 接入（dev 代理 + 配置 + 双 provider） | dt-im | `vite.config.ts` dev 代理 `/api/llm`；`demo.config.*` 配置项（模型/温度/模式）；runtime provider 抽象（mock ⇄ live）；失败回落 mock 且显式标注 | 无（与 C1 文件域不重叠） |
| C5 | 16 页文案与提示词改写（8 + 8 两批） | dt-tm | 每页 `scenario.ts` 提示词与 `doc.md` 改为具体真实业务场景；门 6 措辞/标签/来源重核 | C2a（快照稳定后） |

**批次**：第一批 = C1 / C2a / C4 / C3a（文件域互不重叠，可并行）；第二批 = C2b + C5-batch1；第三批 = C3b + C5-batch2。

## 2. 门禁策略（不因真实 LLM 放宽任何既有门）

- **mock 仍是唯一门禁基准**：门 1/2/2b/3/5/6/7 与全部快照只认 mock provider。live 模式只服务「演示运行」，不进快照、不进 fixture 证据、不进 `verify`。
- **新增断言**（C4 交付）：构建产物（`dist/**`）零命中 API key 与代理代码；`pnpm verify` 在无 `.env` 环境下必须绿。
- **快照变更单独审**：C2a / C5 会改 `.snap`，只允许经 `SNAPSHOT_UPDATE=1` 更新，diff 由 PM 逐段审。
- **门 3 静态门不变**：`stale-banner` / `author-estimate-banner` 等 `data-testid` 与入口 chunk 断言必须继续通过。

## 3. 依赖预授权（门 7 白名单扩容）

当前白名单：`vue` / `sucrase` / `@langchain/langgraph`。本次预授权**最多 +6 个包**，限两类：

- markdown 渲染 1 个（建议 `markdown-it`）
- 代码高亮/编辑器 ≤5 个（建议 CodeMirror 6 系列；若体积不可接受，回退 prism 只读高亮层）

约束：高亮必须**异步 chunk**，不计首屏；`package.json` 依赖集合、`pnpm-lock.yaml`、`docs/acceptance-gates.md` §7 白名单与 `tests/gate7-scope.test.ts` 期望集合四处同步；体积按 §7 规矩写「原值 → 新值 + 原因」。TM 在卡内申报选型与实测体积，PM 验收时签。

## 4. 验收标准（可测）

| # | 判据 |
|---|---|
| V1 | `pnpm verify` 全绿（主树合并后复跑，数字以主树为准） |
| V2 | 1920 / 2560 / 3840 宽下无横向滚动；正文 ≥15px；代码区 ≥13px 等宽 |
| V3 | 每页可见「说明 / 何时失效 / 拓展阅读 / 成本」四块，内容取自该页 `doc.md`，无手写副本 |
| V4 | 同一页可切换「用户视角 / 开发者视角 / 事件日志」，三者数据同源（同一 `Trace`），点消息能定位到对应事件 |
| V5 | message 数组展示的是真实持久化结构（可导出 JSON），字段与 `events.schema.json` 一致 |
| V6 | live 模式下真实调用返回并落进用户视角；断网/无 key 时回落 mock 且在 UI 显式标注「mock 回落」 |
| V7 | `dist/**` 零命中 key/代理代码；无 `.env` 时 `pnpm verify` 绿 |
| V8 | C3 新页面：打断后可继续，状态不丢；带 ok/fail 两档 fixture 且门 6 `fixtures=n/n` 绿 |

## 5. 不做（YAGNI）

- 不做 Playwright E2E（沿用 v5.16 裁定）
- 不引入常驻后端 / 数据库（live 仅 dev 代理）
- 不改 16 页既有 `fails_when` 语义、fail fixture 证据形态（C5 只改文案与 prompt，不改机制）
- 不为 live 模式单独建快照基线

## 6. 风险

| 风险 | 应对 |
|---|---|
| 高亮库撑大首屏 | 强制异步 chunk；首屏体积按报告制记录并写清增量 |
| 接真实 LLM 打穿确定性门禁 | 双 provider，门禁只认 mock；新增产物零 key 断言 |
| 4 张卡并行改同仓库 | 文件域切分 + 各自 worktree；均不自合并，PM 按序 `merge --no-ff` 并主树复跑 |
| 429/限流导致演示抖动 | live 失败回落 mock 并显式标注；不重试超过 1 次 |
| 16 页改写稀释既有门 6 证据 | 每批只改文案/prompt，标签与证据不动；门 6 全量重跑 |

## 7. 2026-11-12 布局修订（C1fix，覆盖 §1 中 C1 的布局口径）

C1 交付的是「1100/1600 两档视口栅格 + 说明抽屉」，用户不认：宽屏下说明区被塞进抽屉、三栏比例不可调。
本节是**用户口径的唯一真源**，与 §1 的 C1 行冲突时以本节为准（C1 的其余交付——高亮编辑器异步 chunk、
说明面板走 markdown-it、11 个既有 `data-testid`——一条不改）。

### 7.1 目标布局

```
.shell (flex column, 100dvh, overflow hidden)
├─ header.shell-head            页名 + 状态 pill（runner-status 的属性一字未动）
├─ .shell-banners               既有 #banners 槽（U6 / U7 横幅）
└─ .shell-main (flex row, flex:1, min-height:0)
   ├─ aside.tree-col            场景树，width = var(--tree-w)，钳 200–420
   ├─ SplitHandle which="a"     竖线
   └─ .main-col
      ├─ section.doc-area       场景说明，flex: 0 0 var(--doc-h)（默认 34%，钳 20–60%）
      ├─ SplitHandle which="b"  横线
      └─ .bottom-row
         ├─ section.cell-code   flex: var(--w-code) 1 0；min-width 220
         ├─ SplitHandle which="c"
         ├─ section.cell-chat   flex: var(--w-chat) 1 0；min-width 220
         ├─ SplitHandle which="d"
         └─ section.cell-msg    flex: var(--w-msg) 1 0；min-width 220
```

四条线全部：可拖拽（pointer capture + window 监听，拖出元素不黏住）、可键盘调（方向键 ±16、
Home/双击复位）、写 localStorage、刷新保持。键名是跨版本契约：
`ap-lab:split:a|b|c|d`、`ap-lab:tree:collapsed`、`ap-lab:tree:current`。
c / d 存的是**同一份三栏权重快照**（改一栏必动两栏），读取以 d 优先、c 兜底。

### 7.2 断点：只保留 1280 一处

- ≥1280px：`splitLayout.isNarrow()` 为 false；上面那套横排生效。
- <1280px：`.shell-main` 纵向、`.tree-col` 变 `position:fixed` 抽屉、`.bottom-row` 竖排、
  四条 `[role=separator]` `display:none`（`display` 只在 App.vue 的全局样式里给，组件内不写，
  否则 scoped 选择器权重会压过窄屏的 `display:none`）。
- 任何宽度零页面级横向滚动：外层 `overflow:hidden` + 每个面板 `min-width:0 / min-height:0`，
  长内容（表格、代码、事件字段）各自内部 `overflow`。浏览器实测见 7.5。

### 7.3 与卡面口径的偏离（逐条声明，无静默偏离）

| # | 卡面写法 | 实际实现 | 理由 |
|---|---|---|---|
| 1 | 窄屏 `.tree-col{... transform:translateX(-100%)}`，`.is-open` 时 `transform:none` | `transform` 挂在抽屉面板 `.scenario-tree-panel` 上（`.scenario-tree.is-open` 驱动），`.tree-col` 只负责 fixed 定位 | 开关按钮 `tree-toggle` 在树内部（卡面 §5 要求）：若整块 `.tree-col` 被 translate，关着的时候把手也在视口外，**永远点不开抽屉** |
| 2 | `resizeColumns` 的 C 线上界 = `rowWidth - 2*COL_MIN` | 上界 = `rowWidth - max(px2, COL_MIN) - COL_MIN` | 按原式在 rowWidth=1400、chat 栏已 466px 时把代码栏拖到底，message 栏算出来是 **-27px**（负数）；收紧后三栏恒 ≥ COL_MIN，拖动结果在正常区间内与原式完全一致 |
| 3 | 删掉 CodePane 的 `@media (min-width:1100px)`，`code-body` 无条件 `flex:1` | 保留 `height:min(64vh,520px)` 兜底，桌面分支改成 `@media (min-width:1280px)` | 栅格断点只剩 1280 一处；1100 的媒体查询留着就是第二个断点，必然与 isNarrow 打架 |
| 4 | 窄屏三栏纵向堆叠 | 同左，另加 `.cell{min-height:220px}` + `.bottom-row{overflow-y:auto}` | 三栏平分 66% 视高时每格只剩 161px、代码编辑区算出 17px；加下限后滚动发生在 `.bottom-row` 内部，**页面级滚动仍是零**（实测 1020×800：`scrollWidth=clientWidth=1020`、`scrollHeight=clientHeight=800`） |
| 5 | header「窄屏放 tree-toggle」 | 开关只在树的顶部一行（`data-testid="tree-toggle"`），header 不再有第二个开关 | 一个 testid 两份 DOM 会让「点哪个」不可判定；卡面 §5 已把开关定义在树里 |
| 6 | 旧 `.doc-toggle` / `.col-doc` 抽屉 | 直接删除（说明区不再是抽屉） | 新布局里说明区常显，抽屉概念不存在 |

### 7.4 判据（`tests/ui-shell.test.ts` 改写，强度不降）

旧文件判的是 1100/1600 两档栅格与说明抽屉，与新布局**互斥**，整段替换为十条：
① 20 个 `data-testid` 全在入口 chunk（11 既有 + 9 新增：树 / 开关 / 说明面板 / 四条线 / 两个占位）；
② 高亮库仍只在异步 chunk；③ `buildTree` 分组（3 组、组内页号严格升序、16 条、pageNo = 下标+1）；
④ SSR 真实结构（树 3 组头 + 16 页节点、4 个 `separator` 的方向/`data-divides`/`tabindex`）；
⑤ 拖拽换算（A/B/C/D 四条线 ±2px、未 begin 不消费、end 幂等）；⑥ 复位（DEFAULTS + 源码层 reset handler）；
⑦ 持久化（Map 桩注入、坏值回落、键名逐字）；⑧ 窄屏（`isNarrow` 边界 + 产物 CSS 的 ≥1280 分支、
窄屏 `[role=separator]{display:none}` 与 `.bottom-row{flex-direction:column}`）；
⑨ 字号下限（`--font-body:15px` / `--font-code:13px`，且 `src/**` 零 `font-size:12px` / `font:12px`）；
⑩ 结构分离（`.tree-col` 在 `.main-col` 之前、doc 槽在 `.main-col` 内、槽位齐全）。
另加 D1 表格列宽：`renderDoc` 把每个 `<table>` 包进 `.md-table`，横向滚动归容器。

### 7.5 本卡实跑证据（worktree `wt/t_495fbd81`，基线 master `ea9af57`）

| 项 | 结果 |
|---|---|
| `npx vitest run tests/ui-shell.test.ts` | `Tests 33 passed (33)`（本文件原 14 条 → 33 条） |
| `pnpm verify` | EXIT=0；`Test Files 28 passed (28)` / `Tests 551 passed (551)`；门 6 `now=2026-11-12 → 绿`；`✓ built in 597ms` |
| `pnpm env:check` | 四行 ok（node 22.23.1 / nvm 托管 / python 3.11.15 / 项目 `.venv`） |
| 浏览器实测（dev，Chrome） | 1440×900：树 260 / 说明 283(=34%) / 三栏 386·387·387，四条线 7px，`scrollWidth=clientWidth=1440`；2560 与 3840：零横向滚动、三栏按权重等比；1020×800：树 fixed 抽屉、开关可开（面板 300px 滑入）、三栏竖排、四条线 `display:none`、零横向滚动 |
| 拖拽实测 | A 线 +40px → 树 260→300 且 `ap-lab:split:a=300`，刷新后仍 300；双击复位 → 260 且落盘 260；C 线 +40px → 代码栏 386→425、chat 不动、message 387→347，`split:c` 与 `split:d` 同时写 `[431,391,351]`；B 线方向键 → 34%→35.92%（16px/833px），Home → 34% |
| 变异自查（E2） | ① `buildTree` 的 sort 改降序 → `Tests 1 failed`（`组 基础构建块 的页号不是严格升序：10, 9, 8…`），改回 → `1 passed`；② `split-b` 的 `aria-orientation` 写死 vertical → `AssertionError: split-b 不是横线`，改回 → `1 passed`；③ 去掉 `.md-table` 包裹 → `表格没有被 .md-table 包起来`，改回 → `1 passed` |

### 7.6 待 PM 处理（本卡无权改的门文件）

`docs/acceptance-gates.md` §7 的体积数字需按「原值 → 新值 + 原因」重钉，本卡**不许改该文件**，故只在此记账：

- 首屏 gzip **116,086 B → 120,022 B**（+3,936）= `index.html` 241 + 入口 JS **116,811**（+3,250）+ 入口 CSS **2,970**（+687）。
  原因：`src/ui/**` 四个新模块 + `ScenarioTree.vue` / `SplitHandle.vue` 两个新组件 + `App.vue` 的编排与全局样式重写。
- worker gzip **51,059 → 53,407 B**、framework chunk **314,648 → 316,985 B**：与 §7 记录值不同，
  但本卡**零改动** `src/runtime/**`、`src/scenarios/**`、`package.json`、`pnpm-lock.yaml`（`git diff --stat` 可验），
  差异来自基线记录之后的依赖/构建器版本漂移，需 PM 在重钉时一并归因。
- 门 7 白名单：**零变更**（dependencies 仍是那 7 个包，devDependencies 未动，未引入 jsdom / @vue/test-utils；
  SSR 断言用的是 `vue` 自带的 `vue/server-renderer`）。
