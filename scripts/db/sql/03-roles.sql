-- scripts/db/sql/03-roles.sql
-- 两个角色的权限边界（幂等）。参数：dbname（由 scripts/db/init.mjs 用 -v 传入）。
--
-- ap_lab_ro：演示只读。default_transaction_read_only=on + statement_timeout=3s，
--            且**只**拿到视图的 SELECT（表上一分权限都没有）。
-- ap_lab_rw：只给 ingest 用。表上 DML + SELECT（去重查询要 SELECT）。
-- 两个角色都是新建的普通角色，对 honcho / job_manager 零对象授权（本文件不碰那两个库）。
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_lab_ro') THEN
    CREATE ROLE ap_lab_ro LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_lab_rw') THEN
    CREATE ROLE ap_lab_rw LOGIN;
  END IF;
END
$$;

-- 属性逐条钉死（幂等：重复执行只是把同样的值再写一次）
ALTER ROLE ap_lab_ro NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE ap_lab_rw NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- 会话级兜底：只读角色任何写语句都过不去（25006 read_only_sql_transaction）
ALTER ROLE ap_lab_ro SET default_transaction_read_only = on;
ALTER ROLE ap_lab_ro SET statement_timeout = '3s';
ALTER ROLE ap_lab_ro SET idle_in_transaction_session_timeout = '10s';
-- ingest 侧给宽一点：单文档一个事务里要写 doc + chunk + embedding
ALTER ROLE ap_lab_rw SET statement_timeout = '30s';
ALTER ROLE ap_lab_rw SET idle_in_transaction_session_timeout = '60s';

GRANT CONNECT ON DATABASE :"dbname" TO ap_lab_ro, ap_lab_rw;
GRANT USAGE ON SCHEMA public TO ap_lab_ro, ap_lab_rw;

-- 只读角色：先把表上的权限清干净（防御式：如果曾被误授），再只授视图
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ap_lab_ro;
GRANT SELECT ON
  v_documents,
  v_chunks,
  v_chunk_vectors,
  v_dataset_stats,
  v_ingest_jobs,
  v_kg_nodes,
  v_kg_edges
TO ap_lab_ro;

-- 写角色：只给 ingest 需要的表与序列
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ap_lab_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  doc, chunk, embedding, kg_node, kg_edge, ingest_job
TO ap_lab_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ap_lab_rw;

COMMIT;