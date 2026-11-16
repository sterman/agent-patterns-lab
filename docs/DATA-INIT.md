# 数据初始化（`ap_lab`）

> 本文件是**数据层的唯一初始化文档**：库/表/视图/角色怎么建、种子数据从哪来、增量导入怎么跑、
> 参数为什么这么定、每条结论的验收命令与真实输出。规范与验收口径由评估卡 §3a/§3b 给定
> （`t_8404019a` comment #191），实现与数据归本卡（K5 / dt-dm）。
>
> **事实边界**：本项目只做**实连**（不做静态数据集双轨）。数据层不碰
> `honcho` / `job_manager` 两个库（用户私人数据，含 PII）；演示语料**全部自造**，
> 生成器固定在 `scripts/seed/generate.mjs`（确定性、零 PII 断言）。
>
> 本文件里的每一段输出都在 `aston-ser6max` 上实际跑过；末尾 §8 是可复现命令与输出摘录表。

---

## 0. 一句话架构

```mermaid
graph LR
  F["原件 pdf/docx/md/txt"] --> G["闸：10MB + 扩展名×MIME"]
  G --> P["独立子进程解析（10s 超时）"]
  P --> N["归一化 normalize"]
  N --> C["切块 512/64"]
  C --> E["TEI embedding 1024 维"]
  E --> T["单文档单事务写库"]
  F --> B["内容寻址 blobs sha256"]
  T --> DB["ap_lab: doc/chunk/embedding/kg_*/ingest_job"]
```

- **幂等锚点**：`doc.sha256` 唯一索引。同一内容重跑 → `deduped`，不重切不重算；
  只有 `--force` 才 `DELETE + 重切 + 重算向量`（计数记作 `reembedded`）。
- **读写分离**：`ap_lab_ro` 只能读视图（会话级只读 + 3s 超时）；`ap_lab_rw` 只给 ingest。
- **原件不进库**：库只存 `sha256 + bytes`，原件落内容寻址目录（§7）。

---

## 1. DDL

建表脚本：`scripts/db/sql/01-schema.sql`（表/索引）、`02-views.sql`（视图）、`03-roles.sql`（角色/授权），
由 `pnpm db:init` 按序应用，全部 `IF NOT EXISTS` / 幂等。

### 1.1 表（`\d+` 原始输出）

```text
                                                                  Table "public.doc"
   Column    |           Type           | Collation | Nullable |             Default             | Storage  | Compression | Stats target | Description 
-------------+--------------------------+-----------+----------+---------------------------------+----------+-------------+--------------+-------------
 id          | bigint                   |           | not null | nextval('doc_id_seq'::regclass) | plain    |             |              | 
 dataset     | text                     |           | not null |                                 | extended |             |              | 
 source_path | text                     |           | not null |                                 | extended |             |              | 
 title       | text                     |           | not null |                                 | extended |             |              | 
 ext         | text                     |           | not null |                                 | extended |             |              | 
 mime        | text                     |           | not null |                                 | extended |             |              | 
 sha256      | text                     |           | not null |                                 | extended |             |              | 
 bytes       | integer                  |           | not null |                                 | plain    |             |              | 
 chars       | integer                  |           | not null |                                 | plain    |             |              | 
 chunk_count | integer                  |           | not null | 0                               | plain    |             |              | 
 meta        | jsonb                    |           | not null | '{}'::jsonb                     | extended |             |              | 
 deleted_at  | timestamp with time zone |           |          |                                 | plain    |             |              | 
 created_at  | timestamp with time zone |           | not null | now()                           | plain    |             |              | 
 updated_at  | timestamp with time zone |           | not null | now()                           | plain    |             |              | 
Indexes:
    "doc_pkey" PRIMARY KEY, btree (id)
    "doc_dataset_idx" btree (dataset) WHERE deleted_at IS NULL
    "doc_sha256_key" UNIQUE, btree (sha256)
Check constraints:
    "doc_bytes_check" CHECK (bytes > 0)
    "doc_chars_check" CHECK (chars > 0)
    "doc_chunk_count_check" CHECK (chunk_count >= 0)
    "doc_dataset_check" CHECK (length(dataset) >= 1 AND length(dataset) <= 64)
    "doc_ext_check" CHECK (ext = ANY (ARRAY['pdf'::text, 'docx'::text, 'md'::text, 'txt'::text]))
    "doc_mime_check" CHECK (length(mime) >= 1 AND length(mime) <= 128)
    "doc_sha256_check" CHECK (sha256 ~ '^[0-9a-f]{64}$'::text)
    "doc_title_check" CHECK (length(title) >= 1 AND length(title) <= 500)
Referenced by:
    TABLE "chunk" CONSTRAINT "chunk_doc_id_fkey" FOREIGN KEY (doc_id) REFERENCES doc(id) ON DELETE CASCADE
Access method: heap

                                                                  Table "public.chunk"
   Column   |           Type           | Collation | Nullable |              Default              | Storage  | Compression | Stats target | Description 
------------+--------------------------+-----------+----------+-----------------------------------+----------+-------------+--------------+-------------
 id         | bigint                   |           | not null | nextval('chunk_id_seq'::regclass) | plain    |             |              | 
 doc_id     | bigint                   |           | not null |                                   | plain    |             |              | 
 chunk_no   | integer                  |           | not null |                                   | plain    |             |              | 
 text       | text                     |           | not null |                                   | extended |             |              | 
 char_start | integer                  |           | not null |                                   | plain    |             |              | 
 char_end   | integer                  |           | not null |                                   | plain    |             |              | 
 chars      | integer                  |           | not null |                                   | plain    |             |              | 
 created_at | timestamp with time zone |           | not null | now()                             | plain    |             |              | 
Indexes:
    "chunk_pkey" PRIMARY KEY, btree (id)
    "chunk_doc_id_chunk_no_key" UNIQUE CONSTRAINT, btree (doc_id, chunk_no)
    "chunk_doc_idx" btree (doc_id)
Check constraints:
    "chunk_char_start_check" CHECK (char_start >= 0)
    "chunk_chars_check" CHECK (chars > 0)
    "chunk_check" CHECK (char_end > char_start)
    "chunk_chunk_no_check" CHECK (chunk_no >= 0)
    "chunk_text_check" CHECK (length(text) > 0)
Foreign-key constraints:
    "chunk_doc_id_fkey" FOREIGN KEY (doc_id) REFERENCES doc(id) ON DELETE CASCADE
Referenced by:
    TABLE "embedding" CONSTRAINT "embedding_chunk_id_fkey" FOREIGN KEY (chunk_id) REFERENCES chunk(id) ON DELETE CASCADE
Access method: heap

                                                   Table "public.embedding"
   Column   |           Type           | Collation | Nullable | Default | Storage  | Compression | Stats target | Description 
------------+--------------------------+-----------+----------+---------+----------+-------------+--------------+-------------
 chunk_id   | bigint                   |           | not null |         | plain    |             |              | 
 model      | text                     |           | not null |         | extended |             |              | 
 dim        | integer                  |           | not null |         | plain    |             |              | 
 vec        | vector(1024)             |           | not null |         | external |             |              | 
 created_at | timestamp with time zone |           | not null | now()   | plain    |             |              | 
Indexes:
    "embedding_pkey" PRIMARY KEY, btree (chunk_id)
    "embedding_vec_hnsw" hnsw (vec vector_cosine_ops) WITH (m='16', ef_construction='64')
Check constraints:
    "embedding_dim_check" CHECK (dim = 1024)
    "embedding_model_check" CHECK (length(model) >= 1 AND length(model) <= 128)
Foreign-key constraints:
    "embedding_chunk_id_fkey" FOREIGN KEY (chunk_id) REFERENCES chunk(id) ON DELETE CASCADE
Access method: heap

                                                                  Table "public.kg_node"
   Column   |           Type           | Collation | Nullable |               Default               | Storage  | Compression | Stats target | Description 
------------+--------------------------+-----------+----------+-------------------------------------+----------+-------------+--------------+-------------
 id         | bigint                   |           | not null | nextval('kg_node_id_seq'::regclass) | plain    |             |              | 
 dataset    | text                     |           | not null |                                     | extended |             |              | 
 node_key   | text                     |           | not null |                                     | extended |             |              | 
 label      | text                     |           | not null |                                     | extended |             |              | 
 kind       | text                     |           | not null |                                     | extended |             |              | 
 props      | jsonb                    |           | not null | '{}'::jsonb                         | extended |             |              | 
 created_at | timestamp with time zone |           | not null | now()                               | plain    |             |              | 
Indexes:
    "kg_node_pkey" PRIMARY KEY, btree (id)
    "kg_node_dataset_node_key_key" UNIQUE CONSTRAINT, btree (dataset, node_key)
Check constraints:
    "kg_node_dataset_check" CHECK (length(dataset) >= 1 AND length(dataset) <= 64)
    "kg_node_kind_check" CHECK (length(kind) >= 1 AND length(kind) <= 64)
    "kg_node_label_check" CHECK (length(label) >= 1 AND length(label) <= 200)
    "kg_node_node_key_check" CHECK (length(node_key) >= 1 AND length(node_key) <= 200)
Referenced by:
    TABLE "kg_edge" CONSTRAINT "kg_edge_dst_id_fkey" FOREIGN KEY (dst_id) REFERENCES kg_node(id) ON DELETE CASCADE
    TABLE "kg_edge" CONSTRAINT "kg_edge_src_id_fkey" FOREIGN KEY (src_id) REFERENCES kg_node(id) ON DELETE CASCADE
Access method: heap

                                                                  Table "public.kg_edge"
   Column   |           Type           | Collation | Nullable |               Default               | Storage  | Compression | Stats target | Description 
------------+--------------------------+-----------+----------+-------------------------------------+----------+-------------+--------------+-------------
 id         | bigint                   |           | not null | nextval('kg_edge_id_seq'::regclass) | plain    |             |              | 
 dataset    | text                     |           | not null |                                     | extended |             |              | 
 src_id     | bigint                   |           | not null |                                     | plain    |             |              | 
 dst_id     | bigint                   |           | not null |                                     | plain    |             |              | 
 rel        | text                     |           | not null |                                     | extended |             |              | 
 weight     | real                     |           | not null | 1.0                                 | plain    |             |              | 
 props      | jsonb                    |           | not null | '{}'::jsonb                         | extended |             |              | 
 created_at | timestamp with time zone |           | not null | now()                               | plain    |             |              | 
Indexes:
    "kg_edge_pkey" PRIMARY KEY, btree (id)
    "kg_edge_dataset_src_id_dst_id_rel_key" UNIQUE CONSTRAINT, btree (dataset, src_id, dst_id, rel)
    "kg_edge_dst_idx" btree (dst_id)
    "kg_edge_src_idx" btree (src_id)
Check constraints:
    "kg_edge_check" CHECK (src_id <> dst_id)
    "kg_edge_dataset_check" CHECK (length(dataset) >= 1 AND length(dataset) <= 64)
    "kg_edge_rel_check" CHECK (length(rel) >= 1 AND length(rel) <= 64)
    "kg_edge_weight_check" CHECK (weight > 0::double precision)
Foreign-key constraints:
    "kg_edge_dst_id_fkey" FOREIGN KEY (dst_id) REFERENCES kg_node(id) ON DELETE CASCADE
    "kg_edge_src_id_fkey" FOREIGN KEY (src_id) REFERENCES kg_node(id) ON DELETE CASCADE
Access method: heap

                                                                  Table "public.ingest_job"
   Column    |           Type           | Collation | Nullable |                Default                 | Storage  | Compression | Stats target | Description 
-------------+--------------------------+-----------+----------+----------------------------------------+----------+-------------+--------------+-------------
 id          | bigint                   |           | not null | nextval('ingest_job_id_seq'::regclass) | plain    |             |              | 
 dataset     | text                     |           | not null |                                        | extended |             |              | 
 source_path | text                     |           | not null |                                        | extended |             |              | 
 sha256      | text                     |           |          |                                        | extended |             |              | 
 state       | text                     |           | not null |                                        | extended |             |              | 
 stage       | text                     |           |          |                                        | extended |             |              | 
 chars       | integer                  |           | not null | 0                                      | plain    |             |              | 
 chunks      | integer                  |           | not null | 0                                      | plain    |             |              | 
 embedded    | integer                  |           | not null | 0                                      | plain    |             |              | 
 error       | text                     |           |          |                                        | extended |             |              | 
 started_at  | timestamp with time zone |           | not null | now()                                  | plain    |             |              | 
 finished_at | timestamp with time zone |           |          |                                        | plain    |             |              | 
 meta        | jsonb                    |           | not null | '{}'::jsonb                            | extended |             |              | 
Indexes:
    "ingest_job_pkey" PRIMARY KEY, btree (id)
    "ingest_job_started_idx" btree (started_at DESC)
Check constraints:
    "ingest_job_chars_check" CHECK (chars >= 0)
    "ingest_job_chunks_check" CHECK (chunks >= 0)
    "ingest_job_dataset_check" CHECK (length(dataset) >= 1 AND length(dataset) <= 64)
    "ingest_job_embedded_check" CHECK (embedded >= 0)
    "ingest_job_sha256_check" CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'::text)
    "ingest_job_stage_check" CHECK (stage IS NULL OR length(stage) >= 1 AND length(stage) <= 32)
    "ingest_job_state_check" CHECK (state = ANY (ARRAY['running'::text, 'done'::text, 'deduped'::text, 'failed'::text]))
Access method: heap
```

### 1.2 视图与索引清单

```text
GRANT ap_lab_ro -> v_chunk_vectors : SELECT
GRANT ap_lab_ro -> v_chunks : SELECT
GRANT ap_lab_ro -> v_dataset_stats : SELECT
GRANT ap_lab_ro -> v_documents : SELECT
GRANT ap_lab_ro -> v_ingest_jobs : SELECT
GRANT ap_lab_ro -> v_kg_edges : SELECT
GRANT ap_lab_ro -> v_kg_nodes : SELECT
GRANT ap_lab_rw -> chunk : DELETE,INSERT,SELECT,UPDATE
GRANT ap_lab_rw -> doc : INSERT,SELECT,UPDATE,DELETE
GRANT ap_lab_rw -> embedding : INSERT,SELECT,UPDATE,DELETE
GRANT ap_lab_rw -> ingest_job : DELETE,UPDATE,INSERT,SELECT
GRANT ap_lab_rw -> kg_edge : UPDATE,INSERT,SELECT,DELETE
GRANT ap_lab_rw -> kg_node : INSERT,DELETE,UPDATE,SELECT
INDEX chunk_doc_id_chunk_no_key
INDEX chunk_doc_idx
INDEX chunk_pkey
INDEX doc_dataset_idx
INDEX doc_pkey
INDEX doc_sha256_key
INDEX embedding_pkey
INDEX embedding_vec_hnsw
INDEX ingest_job_pkey
INDEX ingest_job_started_idx
INDEX kg_edge_dataset_src_id_dst_id_rel_key
INDEX kg_edge_dst_idx
INDEX kg_edge_pkey
INDEX kg_edge_src_idx
INDEX kg_node_dataset_node_key_key
INDEX kg_node_pkey
VIEW v_chunk_vectors
VIEW v_chunks
VIEW v_dataset_stats
VIEW v_documents
VIEW v_ingest_jobs
VIEW v_kg_edges
VIEW v_kg_nodes
```

### 1.3 为什么 `vector(1024)` 写在列上（typmod）

维度不是靠应用层约定，而是**列定义**：`vec vector(1024)`。好处是任何来源（ingest 脚本、
K6 的后端、运维手工 SQL）写错维度都会被数据库直接拒（`22000`），不会先存成别的维度再把
检索搞坏。`embedding.dim` 另有 `CHECK (dim = 1024)` 做第二道冗余校验（给只读断言用）。

### 1.4 为什么是 `hnsw` 而不是 `ivfflat`

| | `hnsw`（本卡选定） | `ivfflat` |
|---|---|---|
| 是否需要「按数据量调参」 | 不需要：`m`/`ef_construction` 是精度/内存折中，建完不需要随行数改 | 需要：`lists` 要按行数量级选，行数变化大就得重建 |
| 增量导入（本项目的常态） | 插入即进入图，无需重建 | 大批量插入后聚类中心陈旧，召回漂移，通常要 `REINDEX` |
| 空表/小表 | 直接可查 | `lists` 过大时几乎扫不到（本库起步只有几百行） |
| 查询开销 | 略高（图遍历） | 略低 |
| 内存 | 略高 | 略低 |

本库的形态是「小数据量 + 以增量导入为主 + 演示随时可重灌」，`hnsw` 的两个缺点（内存、查询开销）
在万级 chunk 上是噪声，两个优点（免调参、增量稳定）正好对上需求。参数取 pgvector 默认推荐
`m = 16, ef_construction = 64`；若日后要提召回，先调查询侧 `SET hnsw.ef_search`（不改索引）。

> 单表视图 `v_chunk_vectors` 是刻意设计的：**只有不 join 的简单视图**才会被规划器展开，
> `ORDER BY vec <=> $1 LIMIT k` 才吃得上 `embedding_vec_hnsw`。所以检索是两段式——
> 先 `v_chunk_vectors` 出 `chunk_id`，再 `v_chunks` 取正文。

---

## 2. 角色与权限

两个角色由 `scripts/db/sql/03-roles.sql` 建立（幂等 `DO $$ ... IF NOT EXISTS`），属性逐条钉死。

| 角色 | 用途 | 会话设置 | 授权 |
|---|---|---|---|
| `ap_lab_ro` | 演示只读（`/api/retrieve`、`/api/documents`、`/api/db/query`、`/api/kg/neighbors`） | `default_transaction_read_only=on`、`statement_timeout=3s`、`idle_in_transaction_session_timeout=10s` | **只** `SELECT` 到 7 个视图；表上 `REVOKE ALL` |
| `ap_lab_rw` | 仅 ingest 链路（`/api/ingest`、脚本、种子） | `statement_timeout=30s`、`idle_in_transaction_session_timeout=60s` | 6 张表的 `SELECT/INSERT/UPDATE/DELETE` + 序列 `USAGE`；`REVOKE ALL` 其他 |

```text
     List of roles
 Role name | Attributes 
-----------+------------
 ap_lab_ro | 

     List of roles
 Role name | Attributes 
-----------+------------
 ap_lab_rw | 

  rolname  | rolcanlogin | rolsuper | rolcreatedb | rolcreaterole | rolbypassrls |                                            rolconfig                                            
-----------+-------------+----------+-------------+---------------+--------------+-------------------------------------------------------------------------------------------------
 ap_lab_ro | t           | f        | f           | f             | f            | {default_transaction_read_only=on,statement_timeout=3s,idle_in_transaction_session_timeout=10s}
 ap_lab_rw | t           | f        | f           | f             | f            | {statement_timeout=30s,idle_in_transaction_session_timeout=60s}
(2 rows)
```

**跨库零权限**：两个角色是新建的普通角色（`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`），
建脚本不碰 `honcho` / `job_manager`（连 `REVOKE` 都不做——施加 deny 也算「碰」）。
验证方式见 §8 的 `pnpm db:check` 第 ③ 步：只读 `pg_class` 目录，断言两角色在那两个库里
**有权限的对象数 = 0**（不读任何业务表、不读任何行）。

**密码**：`pnpm db:init` 只在 `AP_LAB_RO_PASSWORD` / `AP_LAB_RW_PASSWORD`（≥12 位）存在时设置密码，
值不打印、不进 git。本机开发走 `pg_hba` 的 `local` / `127.0.0.1` `trust`；生产由部署卡（K11）
把密码写进 `/etc/ap-lab/env`（600 权限）。

---

## 3. 种子数据

语料生成器：`scripts/seed/generate.mjs`（mulberry32 定种 `20261116`，零依赖，
`--check` 校验磁盘与重生成结果逐字节一致）。灌库：`pnpm seed`（走的是和 `pnpm ingest`
**完全同一条链路** `scripts/ingest/pipeline.mjs`，不另写一套写库逻辑）。

| 数据集 | 文档数 | chunk 数 | 全部已向量化 | 语料目录 |
|---|---:|---:|---|---|
| `contract-review`（合同审阅） | 20 | 296 | ✓ | `scripts/seed/corpus/contract-review/` |
| `customer-complaints`（客诉） | 20 | 299 | ✓ | `scripts/seed/corpus/customer-complaints/` |
| `procurement`（设备采购） | 20 | 295 | ✓ | `scripts/seed/corpus/procurement/` |
| `samples`（三类样例，§8 第 3 步灌入） | 3 | 20 | ✓ | `scripts/ingest/samples/` |

> 验收下限是「每集 ≥20 文档、≥200 chunk」；实测每集 295–299 chunk（每篇 5.7k–6.8k 字符 / 13–16 块；三集字符量 184.4 万 / 188.7 万 / 183.7 万）。
> 数字由 `pnpm seed` 结束时从 `v_dataset_stats` 直接读出并自检，不达标 exit 1。

**零 PII**：语料全部自造（机构名是「甲方示例公司」「乙方示例公司」，联系人是「张工」「李经理」，
电话形如 `000-0000-0000`，编号形如 `HT-2026-0001`）。生成器内置 `assertNoPii` 硬校验；
另有 §8 第 ⑤ 步的独立证明：**库里每一行的 `sha256` 都能在仓库里的自造文件上重算出来**
（`source_path` 全在 `scripts/seed/corpus/**` 与 `scripts/ingest/samples/**`）。

---

## 4. 参数与理由

| 参数 | 值 | 为什么是这个值（证据） |
|---|---|---|
| `chunk_size` | **512 字符** | TEI `/info` 实测 `max_input_length=2048` token；中文字符≈0.5–1 token/字 → 512 字 ≤ ~1024 token，留一半余量。切点优先落在句末/换行，不劈句 |
| `chunk_overlap` | **64 字符** | 跨块的句子至少有一次完整出现的机会；再大只是重复存储 |
| embedding 模型 | `Qwen3-Embedding-0.6B` | 本机 TEI 唯一在跑的服务；`/info` 的 `served_model_name` 与 `/data` 一致 |
| embedding 维度 | **1024**（`vector(1024)` + `CHECK dim=1024`） | 模型实际输出 1024；与 honcho 现行 `vector(1024)` 对齐，便于对照排查 |
| 客户端 batch | **4**（上限 32 不许超） | E2 实测：TEI `max_batch_tokens=2048`，512 字≈500 token，一个内部 batch 只装 ~4 块。单请求 16 块 = 41.1s（2.57s/块）；单请求 4 块 = 5.7s（1.42s/块）；**4 并发 × 4 块 = 18.9s/16 块（1.18s/块）**；8 并发回落到 1.23s/块 → 取 batch=4 + 并发 4 |
| embedding 重试 | ≤2 次（300ms / 1200ms 退避） | 只对 5xx / 429 / 网络错误重试；**维度不符不重试直接拒** |
| `hnsw(m=16, ef_construction=64)` | pgvector 默认推荐 | 见 §1.4 |
| 单文件上限 | **10 MB** | 上传闸；超过不解析、不落库 |
| 扩展名 × MIME 双白名单 | `.pdf/.docx/.md/.txt` × 内容嗅探（`%PDF-` / `PK\x03\x04` / UTF-8 文本） | 伪装上传必须拒：`.pdf` 壳子里装文本 → `扩展名与内容不符`（单测 `tests/ingest-chunk.test.ts` 覆盖） |
| 解析超时 | **10s**（独立子进程，超时 `SIGKILL`） | pdf/docx 解析器是这台机器上最不可信的代码；子进程隔离 + 硬超时保证主流程不被拖死 |
| `statement_timeout` | ro `3s` / rw `30s` | 只读面是演示路径，3s 足够且防拖库；ingest 单文档单事务要写 doc+chunk+embedding，给 30s |
| 向量精度 | 定点 6 位小数入 SQL | 文本体积减半，余弦排序无可见差异 |
| 单文档单事务 | 是 | doc + chunk + embedding 要么全进要么全不进（失败只留 `ingest_job(state='failed')`） |

---

## 5. 幂等验收（E2）

判据是**命令输出**，不是「已跑通」三个字：同一批文件连跑两次，第二次必须是
`inserted=0 reembedded=0`，且只多出 `deduped`。

```text
$ pnpm ingest <md> <docx> <pdf> --dataset samples
  [ok] scripts/ingest/samples/sample-complaint.docx chunks=6 chars=2381 sha=3aee940538d5…
  [ok] scripts/ingest/samples/sample-contract.md chunks=7 chars=2754 sha=5cb85c31b6a5…
  [ok] scripts/ingest/samples/sample-equipment.pdf chunks=7 chars=2817 sha=58563f50d592…
汇总 inserted=3 reembedded=0 deduped=0 failed=0

$ pnpm ingest <同一批三个文件> --dataset samples      # 第二次，一字不改
  [skip] 内容已在库（sha256=3aee940538d5…）…sample-complaint.docx
  [skip] 内容已在库（sha256=5cb85c31b6a5…）…sample-contract.md
  [skip] 内容已在库（sha256=58563f50d592…）…sample-equipment.pdf
汇总 inserted=0 reembedded=0 deduped=3 failed=0     # ← 幂等判据
```

机制：`doc.sha256` 唯一索引 + 入库前 `SELECT ... WHERE sha256 = $1`。
`--force` 走 `DELETE FROM doc WHERE sha256 = ...`（级联删 chunk/embedding）后重切重算，
计数记 `reembedded`，用来区分「新增」与「替换」。
另外 `pnpm seed` 自己也是幂等的：第二次跑 `pnpm seed` 全部 `deduped`（§8 第 ②b 步）。

---

## 6. 增量导入：链路、接口与硬限制

### 6.1 两条入口，一段实现

| 入口 | 形态 | 说明 |
|---|---|---|
| **UI（优先）** | 数据抽屉里 `<input type=file multiple>` + 任务列表（解析中/切块中/向量化中/已入库/失败）+ 失败原因 | 由 K6（`server/**`）实现，读 `v_ingest_jobs` 出任务列表 |
| **脚本（兜底）** | `pnpm ingest <path...> [--dataset <名>] [--force]` | 本卡交付；**就是同一条链路的 CLI 包装**（`scripts/ingest/pipeline.mjs`），不复制逻辑 |

服务端接口清单（`POST /api/ingest`、`GET /api/ingest/:jobId`、`/api/retrieve` 等）由评估卡 §3b 定义，
**归 K6 实现**；本卡只保证：链路、参数、权限边界、幂等判据、限制条件都对得上。

### 6.2 硬限制（三条，缺一条就等于没有闸）

1. **单文件 ≤ 10 MB**（`MAX_BYTES`，`scripts/ingest/guard.mjs`）——超限在读取前就拒。
2. **扩展名 × 内容 MIME 双白名单**——`.pdf/.docx/.md/.txt`；内容嗅探不符即拒（伪装上传）。
3. **解析在独立子进程 + 10s 超时**——超时 `SIGKILL` 子进程，失败不落库，只落 `ingest_job.error`。

### 6.3 失败与可观测

- 每次尝试都留一行 `ingest_job`：`state ∈ {running, done, deduped, failed}`，`stage` 记挂在哪一步
  （`guard` / `parse` / `chunk` / `embedding` / `blob` / `store`），`error` 记原因。
- 单文档一个事务：写库阶段失败 → 该文档零行落库，不会出现「有 doc 没 chunk」。
- 只读面 `v_ingest_jobs` 给 UI 出任务列表（不含本机绝对路径之外的敏感信息）。

### 6.4 条件门（预登记 5 条）何时生效

增量导入 = **接收外部可控输入**。当前站点只在 `127.0.0.1` / 内网，
`docs/acceptance-gates.md` §7.1 的条件门**不触发**；**一旦对外暴露，这 5 条立刻生效**——
但即使内网，本卡也把上面 §6.2 三条硬限制作为**无条件**要求实现了。

---

## 7. SER 落点

| 落点 | 位置 | 归属 |
|---|---|---|
| 库 | 同实例（`ser-postgres-17`，PG 17.10）**新建库 `ap_lab`**，不与 `honcho` 同库 | 本卡已建 |
| 扩展 | `ap_lab` 内 `vector 0.8.5`（实例里原本就装了可用版本，只是没装进任何库） | 本卡已装 |
| 原件（blobs） | **内容寻址** `/srv/ap-lab/blobs/<sha256 前2位>/<sha256>.<ext>`；`sha256` 即去重键，改名换目录不重复落盘 | 生产目录由部署卡（K11）建并授权；本卡代码默认值就是它，`AP_LAB_BLOB_DIR` 可覆盖 |
| 进程 | `server/` 由 systemd 管，`127.0.0.1:3000`，nginx 只反代 `/api/*` | K6 / K10 / K11 |
| 环境变量 | `AP_LAB_DB` `AP_LAB_RW_USER` `AP_LAB_RO_USER` `AP_LAB_BLOB_DIR` `AP_LAB_EMBED_URL` `AP_LAB_EMBED_MODEL` `AP_LAB_PSQL` `AP_LAB_PG_CONTAINER` `AP_LAB_RO_PASSWORD` `AP_LAB_RW_PASSWORD` | 值进 `/etc/ap-lab/env`（600），**任何值不入 git** |

> 本机（`aston-ser6max`）没有 `psql` 客户端，PG 在容器里，所以 `scripts/db/pg.mjs` 的载体解析
> 顺序是：`AP_LAB_PSQL` → PATH 上的 `psql` → `docker exec -i ser-postgres-17 psql`。
> 部署机装了 `postgresql-client` 就走第二条，**同一份代码不用改**。

**依赖说明（交给 K6 的门 7 白名单）**：本卡**没有**给 `package.json` 加任何 `dependencies`
（门 7 的 `scope:deps-allowlist` 是严格集合相等，加包必红）。为此数据层刻意做到零 npm 依赖：
- 连库 → 调 `psql`（§7 上一条）；
- pdf 解析 → 系统 `pdftotext`；docx 解析 → 系统 `unzip` + XML 剥标签；
- embedding → 原生 `fetch`。
K6 写 `server/**` 时若要 `pg` 客户端 + `pdf`/`docx` 解析包，由 K6 一并改门 7 白名单。

---

## 8. 可复现命令 + 输出摘录

前提：`AP_LAB_BLOB_DIR` 指到可写目录（本机用 `$PWD/.ap-lab.local/blobs`，`.gitignore` 里的 `*.local` 已覆盖）。
下表每一行都在 `aston-ser6max` 上按此顺序实际执行过；完整原始输出见 8.1–8.7 的代码块。

| # | 目的 | 命令 | 结果（一行） | 证据 |
|---|---|---|---|---|
| ① | 空库从零建结构 | `pnpm db:init` | `6/7/16（表/视图/索引），pgvector=vector 0.8.5`，exit 0 | E2 |
| ② | 种子灌库 | `pnpm seed` | `汇总 inserted=60 reembedded=0 deduped=0 failed=0`，三集各 20 文档 | E2 |
| ②b | 种子幂等重跑 | `pnpm seed` | `汇总 inserted=0 reembedded=0 deduped=60 failed=0` | E2 |
| ③ | 三类真实样例入库 | `pnpm ingest sample-contract.md sample-complaint.docx sample-equipment.pdf --dataset samples` | `汇总 inserted=3 reembedded=0 deduped=0 failed=0`（md 7 块 / docx 6 块 / pdf 7 块） | E2 |
| ④ | 幂等（同批第二次） | 同上再跑一次 | `汇总 inserted=0 reembedded=0 deduped=3 failed=0` | E2 |
| ⑤ | 只读 + 零跨库权限 + 零 PII | `pnpm db:check` | `SQLSTATE=25006`；两库越权对象 0；63 行 sha256 全部可复现 → `db:check 全绿` | E2 |
| ⑥ | 语料确定性 | `node scripts/seed/generate.mjs --check` | `磁盘语料与生成结果逐字节一致，字符数全部达标`，exit 0 | E2 |
| ⑦ | 纯函数单测 | `pnpm exec vitest run tests/ingest-chunk.test.ts` | `Tests  12 passed (12)` | E2 |
| ⑧ | 全仓回归（本卡不碰 `src/**`） | `pnpm verify` | `Test Files 33 passed (33)` / `Tests 705 passed (705)` + `gate:docs` + `build` + `gate:bundle` → `EXIT=0` | E2 |

### 8.1 ① 空库从零：`pnpm db:init`

（`DROP DATABASE/ROLE` 的两条只针对本卡自建的 `ap_lab`，见 §MANIFEST；`honcho` / `job_manager` 全程未动。）

```text
=== 1) 空库从零：pnpm db:init ===
$ pnpm db:init
$ node scripts/db/init.mjs
psql 载体：docker:ser-postgres-17
目标：db=ap_lab admin=admin
[1/4] 已建库 ap_lab（owner=admin, encoding=UTF8）
[2/4] 已应用 01-schema.sql（1/3）
[2/4] 已应用 02-views.sql（2/3）
[2/4] 已应用 03-roles.sql（3/3）
[3/4] 未设 AP_LAB_RO_PASSWORD / AP_LAB_RW_PASSWORD：角色不设密码
      本机 local/127.0.0.1 走 trust（pg_hba 实测），生产由部署卡把密码写进 /etc/ap-lab/env
[4/4] 结构：6/7/16（表/视图/索引），pgvector=vector 0.8.5
      角色 ap_lab_ro canlogin=true super=false
      角色 ap_lab_rw canlogin=true super=false
db:init 完成（幂等：重复执行不报错、不重复建对象）
[exit=0]
```

### 8.2 ② 种子：`pnpm seed`

```text
=== 2) 种子：pnpm seed ===
$ pnpm seed
$ node scripts/seed/seed.mjs
种子语料：3 个数据集，force=false

[contract-review] 20 个文档
  [ok] scripts/seed/corpus/contract-review/01-equipment-purchase.md chunks=15 chars=6133 sha=3bf2a161c198…
  [ok] scripts/seed/corpus/contract-review/02-software-development.md chunks=16 chars=6588 sha=ae2a437f12e8…
  [ok] scripts/seed/corpus/contract-review/03-maintenance-outsourcing.md chunks=15 chars=6129 sha=344d5f6d74bf…
  …（其余 61 条明细同形，略）

汇总 inserted=60 reembedded=0 deduped=0 failed=0

各数据集规模（v_dataset_stats）：
  contract-review      docs=20 chunks=296 embedded=296 ✓
  customer-complaints  docs=20 chunks=299 embedded=299 ✓
  procurement          docs=20 chunks=295 embedded=295 ✓

seed 完成（重跑一次应为 deduped=全部、inserted=0）
[exit=0]
```

### 8.3 ②b 种子幂等重跑：`pnpm seed`

```text
=== 2b) 种子幂等重跑：pnpm seed ===
$ pnpm seed
$ node scripts/seed/seed.mjs
种子语料：3 个数据集，force=false

[contract-review] 20 个文档
  [skip] 内容已在库（sha256=3bf2a161c198…）scripts/seed/corpus/contract-review/01-equipment-purchase.md
  [skip] 内容已在库（sha256=ae2a437f12e8…）scripts/seed/corpus/contract-review/02-software-development.md
  [skip] 内容已在库（sha256=344d5f6d74bf…）scripts/seed/corpus/contract-review/03-maintenance-outsourcing.md
  …（其余 61 条明细同形，略）

汇总 inserted=0 reembedded=0 deduped=60 failed=0

各数据集规模（v_dataset_stats）：
  contract-review      docs=20 chunks=296 embedded=296 ✓
  customer-complaints  docs=20 chunks=299 embedded=299 ✓
  procurement          docs=20 chunks=295 embedded=295 ✓

seed 完成（重跑一次应为 deduped=全部、inserted=0）
[exit=0]
```

### 8.4 ③ 三类真实样例入库（md / docx / pdf）

```text
=== 3) 三类真实样例入库（md/docx/pdf）===
$ pnpm ingest scripts/ingest/samples/sample-contract.md scripts/ingest/samples/sample-complaint.docx scripts/ingest/samples/sample-equipment.pdf --dataset samples
$ node scripts/ingest/index.mjs scripts/ingest/samples/sample-contract.md scripts/ingest/samples/sample-complaint.docx scripts/ingest/samples/sample-equipment.pdf --dataset samples
入库 3 个文件（force=false）
  [ok] scripts/ingest/samples/sample-complaint.docx chunks=6 chars=2381 sha=3aee940538d5…
  [ok] scripts/ingest/samples/sample-contract.md chunks=7 chars=2754 sha=5cb85c31b6a5…
  [ok] scripts/ingest/samples/sample-equipment.pdf chunks=7 chars=2817 sha=58563f50d592…
汇总 inserted=3 reembedded=0 deduped=0 failed=0
[exit=0]
```

### 8.5 ④ 幂等：同一批再跑一次

```text
=== 4) 幂等：同一批再跑一次 ===
$ pnpm ingest scripts/ingest/samples/sample-contract.md scripts/ingest/samples/sample-complaint.docx scripts/ingest/samples/sample-equipment.pdf --dataset samples
$ node scripts/ingest/index.mjs scripts/ingest/samples/sample-contract.md scripts/ingest/samples/sample-complaint.docx scripts/ingest/samples/sample-equipment.pdf --dataset samples
入库 3 个文件（force=false）
  [skip] 内容已在库（sha256=3aee940538d5…）scripts/ingest/samples/sample-complaint.docx
  [skip] scripts/ingest/samples/sample-complaint.docx（chunks=6）
  [skip] 内容已在库（sha256=5cb85c31b6a5…）scripts/ingest/samples/sample-contract.md
  [skip] scripts/ingest/samples/sample-contract.md（chunks=7）
  [skip] 内容已在库（sha256=58563f50d592…）scripts/ingest/samples/sample-equipment.pdf
  [skip] scripts/ingest/samples/sample-equipment.pdf（chunks=7）
汇总 inserted=0 reembedded=0 deduped=3 failed=0
[exit=0]
```

### 8.6 ⑤ 验收体检：`pnpm db:check`

```text
=== 5) 验收体检：pnpm db:check ===
$ pnpm db:check
$ node scripts/db/check.mjs
db:check  库=ap_lab  仓库=/home/sterman/projects/agent-patterns-lab/.worktrees/t_1d565260

── ① 结构 / 规模
  表=6 视图=7 索引=16 pgvector=0.8.5
  contract-review      docs=20 chunks=296 embedded=296 chars=1844367
  customer-complaints  docs=20 chunks=299 embedded=299 chars=1886888
  procurement          docs=20 chunks=295 embedded=295 chars=1837460
  samples              docs=3 chunks=20 embedded=20 chars=53283

── ② 只读可证（ap_lab_ro）
  视图可读：v_documents count=63
  INSERT 必须失败：status=3 SQLSTATE=25006
    ERROR:  25006: cannot execute INSERT in a read-only transaction
    LOCATION:  PreventCommandIfReadOnly, utility.c:407
  default_transaction_read_only=on statement_timeout=3s

── ③ 零跨库权限（honcho / job_manager）
  honcho: 两角色有权限的对象数=0
  job_manager: 两角色有权限的对象数=0
  ap_lab_ro super=false createdb=false createrole=false
  ap_lab_rw super=false createdb=false createrole=false

── ④ 零 PII：每行 sha256 都能在仓库自造文件上重算
  文档 63 行，全部可回溯到仓库文件；不匹配=0，路径越界=0
  contract-review: 20
  customer-complaints: 20
  procurement: 20
  samples: 3

db:check 全绿
[exit=0]
```

### 8.7 ⑥⑦ 语料确定性与纯函数单测

```text
$ node scripts/seed/generate.mjs --check
[check] contract-review: 20 个文件，字符数 5826–6678，sha256=13f6cd7c3254011e
[check] customer-complaints: 20 个文件，字符数 5827–6811，sha256=ac2430c2f3850ac1
[check] procurement: 20 个文件，字符数 5667–6740，sha256=9902562262743876
[check] 合计 60 个文件，总字符 374887，最小 5667，语料聚合指纹 sha256=fb97180b5ad9e9a9fd4feffa214a18834c2cb5a6fd2fa6947f5d958c3a6f9736
[check] 磁盘语料与生成结果逐字节一致，字符数全部达标

$ pnpm exec vitest run tests/ingest-chunk.test.ts
 RUN  v5.1.0 /home/sterman/projects/agent-patterns-lab/.worktrees/t_1d565260
 Test Files  1 passed (1)
 RUN  v5.1.0 /home/sterman/projects/agent-patterns-lab/.worktrees/t_1d565260
 Test Files  1 passed (1)
      Tests  12 passed (12)
   Start at  22:56:28
   Duration  145ms (tests 51%, import 27%, transform 15%, worker 6%)
```

---

### 8.8 ⑧ 全仓回归：`pnpm verify` EXIT=0

```text
$ pnpm verify
$ pnpm test && pnpm gate:docs && pnpm build && pnpm gate:bundle
 Test Files  33 passed (33)
      Tests  705 passed (705)
（gate:docs / build / gate:bundle 全部通过，末行见下）
bundle:first-load-gzip          161984 bytes  (158.19 KiB)
bundle:worker-gzip               55073 bytes  (53.78 KiB)
bundle:framework-chunk-gzip     318687 bytes  (311.22 KiB)
report-only: 三条都不设上限、不参与退出码
EXIT=0
```

---

## 9. 已知限制 / 交接

1. **`v_chunk_vectors` 只出 `chunk_id + vec`**（为了让 HNSW 生效）。K6 的 `/api/retrieve`
   必须两段式查询：先视图出 id（`ORDER BY vec <=> $1 LIMIT k`），再 `v_chunks` 取正文。
2. **只读角色读不到 `doc.source_path`**（视图没暴露，避免把本机路径送进浏览器）。演示页要「这份文档从哪来」时只用 `v_documents` 的 `title/ext/bytes/chars`；真要路径就由 K6 走 rw 连接单查，不进只读面。
3. **软删**：`doc.deleted_at` 已留好，但本卡只提供表结构，`DELETE /api/documents/:id` 的软删语义归 K6。
   物理删除（含 blobs）属运维脚本，本卡不做。
4. **blobs 目录本机未建**：`/srv` 归 root，建目录 + 授权给服务账号是部署卡（K11）的动作；
   本卡只在代码里定默认路径与覆盖方式，并用 `*.local` 目录跑通 E2。
5. **并发**：`pnpm seed` 逐文档串行（单文档单事务，失败边界清晰）；吞吐瓶颈是 TEI（1.18s/chunk 实测），
   60 文档 ≈ 15 分钟。要更快就提高 `AP_LAB_EMBED_CONCURRENCY`（>4 在实测里没有增益）或做多进程分片。