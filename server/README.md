# `server/**` — 本机演示后端（Node 原生 http）

零框架后端：`node:http` + `pg`，不引入任何新依赖。职责是给 `src/**` 的演示页提供
**只读检索 / 受限查询 / 增量入库 / 知识图谱邻域 / LLM 透传**，并保证三件事：

1. 浏览器拿不到任何凭据（凭据只在 `server/env.mjs` 读，值不出 Node 进程）；
2. SQL 只来自 `server/lib/queries.mjs` 的注册表，请求体只做 `$n` 绑定；
3. 任何错误响应都只有 `{error: '<稳定码>'}`，不含 message / stack / SQL / 上游正文。

`src/**` **不 import** 本目录：`dist/**` 里不存在后端代码（门 7 的产物扫描因此保持干净）。
开发时由 `vite.config.ts` 的 `api-dev-proxy` 插件把 `/api/*` 转发过来。

## 目录

```
server/
  index.mjs            入口：loadEnvFile → readEnv → 两个 pg 池 → createApp → listen 127.0.0.1:PORT
  env.mjs              唯一读凭据的地方（.env 解析 + 配置对象）
  db.mjs               pg Pool 工厂（ro/rw）+ 超时包装 + 错误分类
  app.mjs              createApp(deps) → {handle, routes, close}；路由分发 + 统一错误映射
  lib/http.mjs         HttpError / sendJson / readBody / readJson / withDeadline
  lib/multipart.mjs    极简 multipart/form-data 解析（Buffer 级，带硬上限）
  lib/queries.mjs      命名查询注册表 + 参数校验 + 数据集缓存
  routes/llm.mjs       ⑨ POST  LLM 透传
  routes/healthz.mjs   ② GET   健康检查
  routes/retrieve.mjs  ③ POST  两段式语义检索
  routes/query.mjs     ④ POST  命名查询
  routes/documents.mjs ⑤⑥ GET 清单 / DELETE 软删
  routes/ingest.mjs    ⑦⑧ POST 上传 / GET 作业
  routes/kg.mjs        ① GET   邻域
  selftest.mjs         起真服务 + 真 fetch 的 13 条断言
```

## 路由清单

| # | 方法 | 路径 | 成功体 | 实现 |
|---|---|---|---|---|
| 1 | GET | `/api/healthz` | `{ok, pg, embed, llm, version}`，**永远 200** | `routes/healthz.mjs` |
| 2 | POST | `/api/retrieve` | `{chunks:[{chunkId,docId,dataset,title,chunkNo,chars,text,score}]}` | `routes/retrieve.mjs` |
| 3 | POST | `/api/db/query` | `{rows, rowCount, tookMs}` | `routes/query.mjs` |
| 4 | GET | `/api/documents` | `{documents:[…], total}` | `routes/documents.mjs` |
| 5 | DELETE | `/api/documents/:id` | `{id, deletedAt}` | `routes/documents.mjs` |
| 6 | POST | `/api/ingest` | `{files:[…], inserted, reembedded, deduped, failed}` | `routes/ingest.mjs` |
| 7 | GET | `/api/ingest/:jobId` | `{job:{…}}` | `routes/ingest.mjs` |
| 8 | GET | `/api/kg/neighbors` | `{nodes:[…], edges:[…]}` | `routes/kg.mjs` |
| 9 | POST | `/api/llm` | 上游 OpenAI 兼容 JSON 原样透传（头 `x-llm-attempts`） | `routes/llm.mjs` |

> 注：表里为便于阅读写成完整路径；**代码里一律按片段拼**（`const S = ['api','db','query']; '/'+S.join('/')`），
> 源码中不出现完整路由字面量，避免被构建期常量折叠带进产物。

### 错误码（响应体统一 `{error:'<code>'}`）

| 场景 | 状态码 | code |
|---|---|---|
| 参数/形状不合法 | 400 | `bad-request` / `bad-params` |
| 上传文件数超限 | 400 | `too-many-files` |
| 请求体超限 | 413 | `body-too-large` |
| 单文件超过上限 | 413 | `file-too-large` |
| 扩展名不在白名单 | 415 | `unsupported-media` |
| 请求体里出现 `sql`/`statement`/`text` | 403 | `sql-not-accepted` |
| 数据集不在白名单 | 403 | `dataset-not-allowed` |
| 数据集不可删（非 `samples`） | 403 | `dataset-read-only` |
| 只读角色拒绝写入 | 403 | `read-only-violation` |
| queryId 未注册 | 404 | `unknown-query` |
| 文档/作业不存在 | 404 | `not-found` |
| 方法不匹配 | 405 | `method-not-allowed` |
| 无 LLM 凭据 / 缺上游地址 | 503 | `no-key` / `no-base-url` |
| 向量化不可用 | 503 | `embed-down` / `embed-timeout` |
| PG 不可达或查询超时 | 503 | `pg-down` |
| 上游超时/网络失败 | 502 | `timeout` / `network` |
| vite 转发层找不到后端 | 502 | `backend-down` |
| 其他未预期异常 | 500 | `internal` |

## 环境变量

值一律不写在仓库里；本机放仓库根 `.env`（已 gitignore），生产由部署侧注入。

| 变量 | 默认 | 说明 |
|---|---|---|
| `AP_LAB_SERVER_HOST` | `127.0.0.1` | 只监听回环 |
| `AP_LAB_SERVER_PORT` | `8787` | 监听端口 |
| `AP_LAB_RO_PASSWORD` | （空） | `ap_lab_ro` 的登录口令 |
| `AP_LAB_RW_PASSWORD` | （空） | `ap_lab_rw` 的登录口令 |
| `AP_LAB_PG_HOST` / `AP_LAB_PG_PORT` / `AP_LAB_PG_DATABASE` | `127.0.0.1` / `5432` / `ap_lab` | 库地址 |
| `AP_LAB_EMBED_URL` | `http://127.0.0.1:28090/v1/embeddings` | TEI 向量端点 |
| `AP_LAB_EMBED_MODEL` | `Qwen3-Embedding-0.6B` | 与 `vector(1024)` 绑定的模型名 |
| `AP_LAB_DELETABLE_DATASETS` | `samples` | 允许软删的数据集（逗号分隔） |
| `AP_LAB_MAX_UPLOAD_FILES` | `3` | 单次上传文件数上限 |
| `AP_LAB_MAX_UPLOAD_BYTES` | `10485760` | 单文件字节上限 |
| `AP_LAB_SERVER_URL` | `http://127.0.0.1:8787` | **仅供 vite 转发层**指向本服务 |
| `AP_LAB_BLOB_DIR` | `/srv/ap-lab/blobs` | 原件（内容寻址）落盘目录，需可写 |
| `DASHSCOPE_API_KEY` / `DASHSCOPE_BASE_URL` | （空） | 上游 LLM 凭据与地址；空则 `/api/llm` 返回 `503 no-key` |

## 启动与自测

```bash
# 起服务（读仓库根 .env）
pnpm serve              # = node server/index.mjs

# 自测：起临时端口 + 真 fetch 跑通 9 条路由，逐条打印 PASS/FAIL；有任何 FAIL 退出码为 1
pnpm serve:selftest     # = node server/selftest.mjs

# 语法自查
for f in $(find server -name '*.mjs'); do node --check "$f" || exit 1; done
```

本机 `.env` 的最小形态（值一律本地生成/填入，**不进版本库**）：

```
AP_LAB_RO_PASSWORD=<本地生成>
AP_LAB_RW_PASSWORD=<本地生成>
AP_LAB_SERVER_PORT=8787
DASHSCOPE_API_KEY=<上游 key>
DASHSCOPE_BASE_URL=https://<网关域名>/compatible-mode/v1
AP_LAB_BLOB_DIR=<可写目录，本机建议 ~/.local/share/ap-lab/blobs>
```

两条实测过的坑（都不是猜的）：

1. **`DASHSCOPE_BASE_URL` 必须是 OpenAI 兼容根**（`…/compatible-mode/v1`），本服务在它后面拼
   `chat/completions`。指到别的路径形态（例如某网关的 `/api/v1`）会稳定 404
   （E2：同一 host 下 `/compatible-mode/v1/chat/completions` 200、`/api/v1/chat/completions` 404）。
2. **`server/index.mjs` 里 `app.mjs` / `db.mjs` 必须动态 import**：`scripts/ingest/*` 的
   `BLOB_DIR` / `EMBED_URL` 是模块顶层常量，静态 import 会在 `loadEnvFile()` 之前求值，
   `.env` 里的 `AP_LAB_BLOB_DIR` 就会失效（实测表现为 ingest 落 `/srv` 时 EACCES）。

`selftest.mjs` 会真写一条数据（`samples` 数据集里上传一个 `K6-selftest-<时间戳>.md`），
随后用 `DELETE` 把它软删掉，因此不会在演示数据里越积越多。
未设 `AP_LAB_BLOB_DIR` 时它会退到系统临时目录（`blobs.mjs` 提示的本机开发用法）；
生产必须把它指到可写目录，否则入库在 `blob` 阶段失败（这是**故意**的硬失败，不静默换路径）。

## 已知边界

- **知识图谱目前是空图**：`kg_node` 没有种子数据，`/api/kg/neighbors` 返回 `{nodes:[],edges:[]}` 且为 200。
- **检索是两段式**：先 `v_chunk_vectors` 出 `chunk_id`（单表视图才吃 HNSW），再 `v_chunks` 取正文。
  带 `dataset` 时第一段放大候选（`max(k*8, 40)`，上限 200），第二段过滤后回填到 `k`。
- **只读面只有 7 个视图**：写操作只能走 `ap_lab_rw`，且本服务里只有「软删」和「作业回读」两处。
- **没有鉴权**：服务只监听 `127.0.0.1`，由 vite 的 dev/preview 中间件转发；不要直接暴露到网络。