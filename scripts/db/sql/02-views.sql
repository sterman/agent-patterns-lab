-- scripts/db/sql/02-views.sql
-- 演示只读面：`ap_lab_ro` 只被授予这些视图的 SELECT，表上一分权限都没有。
-- 幂等：CREATE OR REPLACE VIEW。
BEGIN;

-- 文档清单（软删的看不到；不暴露 source_path 这类本机路径之外无演示价值的信息，保留 title/sha/统计）
CREATE OR REPLACE VIEW v_documents AS
SELECT d.id,
       d.dataset,
       d.title,
       d.ext,
       d.mime,
       d.sha256,
       d.bytes,
       d.chars,
       d.chunk_count,
       d.created_at
FROM doc d
WHERE d.deleted_at IS NULL;

-- 切块文本：检索命中之后取正文用（两段式，见 v_chunk_vectors 的说明）
CREATE OR REPLACE VIEW v_chunks AS
SELECT c.id AS chunk_id,
       c.doc_id,
       d.dataset,
       d.title,
       c.chunk_no,
       c.chars,
       c.text
FROM chunk c
JOIN doc d ON d.id = c.doc_id
WHERE d.deleted_at IS NULL;

-- 向量：**单表视图**，故意不 join——简单视图会被规划器展开，`ORDER BY vec <=> $1 LIMIT k`
-- 仍然吃 embedding_vec_hnsw；一旦 join 了 chunk/doc，HNSW 就走不上了。
-- 所以检索是两段式：先在 v_chunk_vectors 出 chunk_id（走索引），再用 v_chunks 取正文。
CREATE OR REPLACE VIEW v_chunk_vectors AS
SELECT e.chunk_id,
       e.dim,
       e.vec
FROM embedding e;

-- 每个数据集的规模（演示页顶部的「数据」那一格）
CREATE OR REPLACE VIEW v_dataset_stats AS
SELECT d.dataset,
       count(DISTINCT d.id)        AS docs,
       count(c.id)                 AS chunks,
       count(e.chunk_id)           AS embedded,
       coalesce(sum(d.chars), 0)   AS chars
FROM doc d
LEFT JOIN chunk c ON c.doc_id = d.id
LEFT JOIN embedding e ON e.chunk_id = c.id
WHERE d.deleted_at IS NULL
GROUP BY d.dataset;

-- 最近入库作业（增量导入面板的「任务列表」读它）
CREATE OR REPLACE VIEW v_ingest_jobs AS
SELECT id,
       dataset,
       source_path,
       left(coalesce(sha256, ''), 12) AS sha12,
       state,
       stage,
       chars,
       chunks,
       embedded,
       error,
       started_at,
       finished_at
FROM ingest_job
ORDER BY started_at DESC;

-- 知识图谱只读面
CREATE OR REPLACE VIEW v_kg_nodes AS
SELECT id, dataset, node_key, label, kind, props
FROM kg_node;

CREATE OR REPLACE VIEW v_kg_edges AS
SELECT id, dataset, src_id, dst_id, rel, weight, props
FROM kg_edge;

COMMIT;