-- scripts/db/sql/01-schema.sql
-- ap_lab 的表结构（幂等：全部 IF NOT EXISTS）。参数：无。
--
-- 设计要点：
--   * `embedding.vec` 的维度用 typmod 写死在列上（`vector(1024)`），不是靠应用层校验：
--     维度不匹配的写入会被数据库直接拒掉（SQLSTATE 22000），而不是静默存进去。
--   * `doc.sha256` 唯一索引 = 幂等判据：同一份文件重跑 ingest 命中的是它，不是文件名。
--   * 大对象（原件字节）不进库，只存 sha256 + 字节数；原件落在内容寻址目录（见 docs/DATA-INIT.md §7）。
BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;

-- 文档：一行 = 一个原件（sha256 去重后只有一份）
CREATE TABLE IF NOT EXISTS doc (
  id          bigserial   PRIMARY KEY,
  dataset     text        NOT NULL CHECK (length(dataset) BETWEEN 1 AND 64),
  source_path text        NOT NULL,
  title       text        NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  ext         text        NOT NULL CHECK (ext IN ('pdf', 'docx', 'md', 'txt')),
  mime        text        NOT NULL CHECK (length(mime) BETWEEN 1 AND 128),
  sha256      text        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes       integer     NOT NULL CHECK (bytes > 0),
  chars       integer     NOT NULL CHECK (chars > 0),
  chunk_count integer     NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  meta        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  deleted_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- 幂等唯一索引：同一内容只能有一行；软删的行也占着它（要重灌必须 --force 走物理删）
CREATE UNIQUE INDEX IF NOT EXISTS doc_sha256_key ON doc (sha256);
CREATE INDEX IF NOT EXISTS doc_dataset_idx ON doc (dataset) WHERE deleted_at IS NULL;

-- 切块：一行 = 一段可检索文本；chunk_no 是文件内序号（0 起，可复现）
CREATE TABLE IF NOT EXISTS chunk (
  id         bigserial   PRIMARY KEY,
  doc_id     bigint      NOT NULL REFERENCES doc (id) ON DELETE CASCADE,
  chunk_no   integer     NOT NULL CHECK (chunk_no >= 0),
  text       text        NOT NULL CHECK (length(text) > 0),
  char_start integer     NOT NULL CHECK (char_start >= 0),
  char_end   integer     NOT NULL CHECK (char_end > char_start),
  chars      integer     NOT NULL CHECK (chars > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (doc_id, chunk_no)
);
CREATE INDEX IF NOT EXISTS chunk_doc_idx ON chunk (doc_id);

-- 向量：一行 = 一个 chunk 的 embedding（1:1，chunk 删了向量跟着删）
CREATE TABLE IF NOT EXISTS embedding (
  chunk_id   bigint      PRIMARY KEY REFERENCES chunk (id) ON DELETE CASCADE,
  model      text        NOT NULL CHECK (length(model) BETWEEN 1 AND 128),
  dim        integer     NOT NULL CHECK (dim = 1024),
  vec        vector(1024) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- HNSW 而非 ivfflat：ivfflat 的 lists 要按行数预先调，且建索引/大批量插入后召回率会漂，
-- 必须 REINDEX 才稳；本库数据量小（万级 chunk）且**以增量导入为主**，HNSW 不需要训练、
-- 插入即生效、召回稳定，构建/查询开销在这个量级都可忽略。详见 docs/DATA-INIT.md §4。
CREATE INDEX IF NOT EXISTS embedding_vec_hnsw ON embedding USING hnsw (vec vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- 知识图谱节点
CREATE TABLE IF NOT EXISTS kg_node (
  id         bigserial   PRIMARY KEY,
  dataset    text        NOT NULL CHECK (length(dataset) BETWEEN 1 AND 64),
  node_key   text        NOT NULL CHECK (length(node_key) BETWEEN 1 AND 200),
  label      text        NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  kind       text        NOT NULL CHECK (length(kind) BETWEEN 1 AND 64),
  props      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dataset, node_key)
);

-- 知识图谱边
CREATE TABLE IF NOT EXISTS kg_edge (
  id         bigserial   PRIMARY KEY,
  dataset    text        NOT NULL CHECK (length(dataset) BETWEEN 1 AND 64),
  src_id     bigint      NOT NULL REFERENCES kg_node (id) ON DELETE CASCADE,
  dst_id     bigint      NOT NULL REFERENCES kg_node (id) ON DELETE CASCADE,
  rel        text        NOT NULL CHECK (length(rel) BETWEEN 1 AND 64),
  weight     real        NOT NULL DEFAULT 1.0 CHECK (weight > 0),
  props      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dataset, src_id, dst_id, rel),
  CHECK (src_id <> dst_id)
);
CREATE INDEX IF NOT EXISTS kg_edge_src_idx ON kg_edge (src_id);
CREATE INDEX IF NOT EXISTS kg_edge_dst_idx ON kg_edge (dst_id);

-- 入库作业：一行 = 一次「文件 → 库」的尝试（成功/去重命中/失败都留痕）
CREATE TABLE IF NOT EXISTS ingest_job (
  id          bigserial   PRIMARY KEY,
  dataset     text        NOT NULL CHECK (length(dataset) BETWEEN 1 AND 64),
  source_path text        NOT NULL,
  sha256      text        CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  state       text        NOT NULL CHECK (state IN ('running', 'done', 'deduped', 'failed')),
  stage       text        CHECK (stage IS NULL OR length(stage) BETWEEN 1 AND 32),
  chars       integer     NOT NULL DEFAULT 0 CHECK (chars >= 0),
  chunks      integer     NOT NULL DEFAULT 0 CHECK (chunks >= 0),
  embedded    integer     NOT NULL DEFAULT 0 CHECK (embedded >= 0),
  error       text,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  meta        jsonb       NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS ingest_job_started_idx ON ingest_job (started_at DESC);

COMMIT;