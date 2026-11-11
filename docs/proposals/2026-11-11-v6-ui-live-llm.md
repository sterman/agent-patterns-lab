# v6 · 交互式演示升级（UI / 双视角 / loop 互操作 / 真实 LLM / 文案）

状态：**待用户确认后执行**（PM 起草，2026-11-11）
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