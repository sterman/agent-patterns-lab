// scripts/ingest/store.mjs
//
// 入库写：**单文档单事务**——doc + chunk + embedding 要么全进、要么全不进。
// 幂等判据是 doc.sha256 的唯一索引（不是文件名）：同一内容第二次跑命中 dedupe 分支，
// 只有 --force 才 DELETE + 重切 + 重算向量（那一次走 'reembedded' 计数）。
//
// SQL 通过 psql 执行（理由见 scripts/db/pg.mjs）。**故意不使用 psql 变量（:name）**：
// 正文里可能出现冒号，让 psql 去做变量替换等于把用户文本塞进 SQL 预处理，风险不值得。
// 事务内一律用 `doc.sha256` 做锚点（唯一索引），写完再回读校验条数。
// 值用单引号转义后内联；输入全部来自本机文件，不接受外部拼接。
import { DB, RW_USER, queryOne, runSql, sqlString } from '../db/pg.mjs'

/** 查同内容文档（含软删的，因为唯一索引也覆盖它们）。 */
export function findDocBySha(sha256, { db = DB } = {}) {
  const row = queryOne(
    `SELECT id::text, chunk_count::text, (deleted_at IS NOT NULL)::text
       FROM doc WHERE sha256 = ${sqlString(sha256)}`,
    { db, user: RW_USER },
  )
  return row ? { id: Number(row[0]), chunkCount: Number(row[1]), deleted: row[2] === 'true' } : null
}

/** 定点 6 位小数：体积减半，检索排序无可见差异。 */
function vecLiteral(vec) {
  return `'[${vec.map((v) => (Number(v) || 0).toFixed(6)).join(',')}]'`
}

function chunkValuesSql(chunks) {
  return chunks
    .map((c) => `(${c.no}, ${sqlString(c.text)}, ${c.start}, ${c.end}, ${c.chars})`)
    .join(',\n  ')
}

function embeddingValuesSql(chunks, embeddings) {
  return chunks.map((c, i) => `(${c.no}, ${vecLiteral(embeddings[i])}::vector(1024))`).join(',\n  ')
}

/**
 * 单事务写入一份文档。force=true 时先删同 sha256 的旧行（级联删 chunk/embedding）。
 * @returns {{docId:number, chunks:number}}
 */
export function insertDocGraph({ doc, chunks, embeddings, model, force, db = DB }) {
  if (chunks.length !== embeddings.length) {
    throw new Error(`chunk(${chunks.length}) 与 embedding(${embeddings.length}) 数量不一致`)
  }
  const sha = sqlString(doc.sha256)
  const del = force ? `DELETE FROM doc WHERE sha256 = ${sha};` : ''
  const sql = `
BEGIN;
${del}
INSERT INTO doc (dataset, source_path, title, ext, mime, sha256, bytes, chars, chunk_count, meta)
VALUES (${sqlString(doc.dataset)}, ${sqlString(doc.sourcePath)}, ${sqlString(doc.title)},
        ${sqlString(doc.ext)}, ${sqlString(doc.mime)}, ${sha},
        ${doc.bytes}, ${doc.chars}, ${chunks.length}, ${sqlString(JSON.stringify(doc.meta ?? {}))}::jsonb);

INSERT INTO chunk (doc_id, chunk_no, text, char_start, char_end, chars)
SELECT d.id, v.chunk_no, v.text, v.char_start, v.char_end, v.chars
FROM doc d
CROSS JOIN (VALUES
  ${chunkValuesSql(chunks)}
) AS v(chunk_no, text, char_start, char_end, chars)
WHERE d.sha256 = ${sha};

INSERT INTO embedding (chunk_id, model, dim, vec)
SELECT c.id, ${sqlString(model)}, 1024, v.vec
FROM (VALUES
  ${embeddingValuesSql(chunks, embeddings)}
) AS v(chunk_no, vec)
JOIN doc d ON d.sha256 = ${sha}
JOIN chunk c ON c.doc_id = d.id AND c.chunk_no = v.chunk_no;

UPDATE doc d SET chunk_count = (SELECT count(*) FROM chunk WHERE doc_id = d.id), updated_at = now()
WHERE d.sha256 = ${sha};
COMMIT;
`
  runSql(sql, { db, user: RW_USER })
  const row = queryOne(`SELECT id::text FROM doc WHERE sha256 = ${sha}`, { db, user: RW_USER })
  if (!row) throw new Error('写入后回读不到该文档，事务可能未提交')
  const counted = queryOne(
    `SELECT count(*)::text, count(e.chunk_id)::text
       FROM chunk c LEFT JOIN embedding e ON e.chunk_id = c.id
      WHERE c.doc_id = ${row[0]}`,
    { db, user: RW_USER },
  )
  if (Number(counted[0]) !== chunks.length || Number(counted[1]) !== chunks.length) {
    throw new Error(`写入后 chunk/embedding 数 ${counted[0]}/${counted[1]} ≠ 期望 ${chunks.length}`)
  }
  return { docId: Number(row[0]), chunks: chunks.length }
}

/** 记录一次入库作业（成功/去重/失败都留一行，失败原因写 error）。 */
export function recordJob({
  dataset,
  sourcePath,
  sha256 = null,
  state,
  stage = null,
  chars = 0,
  chunks = 0,
  embedded = 0,
  error = null,
  startedAt = null,
  db = DB,
}) {
  const started = startedAt ? sqlString(startedAt.toISOString()) : 'clock_timestamp()'
  const sql = `
INSERT INTO ingest_job (dataset, source_path, sha256, state, stage, chars, chunks, embedded, error, started_at, finished_at)
VALUES (${sqlString(dataset)}, ${sqlString(sourcePath)}, ${sha256 === null ? 'NULL' : sqlString(sha256)},
        ${sqlString(state)}, ${stage === null ? 'NULL' : sqlString(stage)},
        ${chars}, ${chunks}, ${embedded},
        ${error === null ? 'NULL' : sqlString(error)}, ${started}, clock_timestamp());
`
  runSql(sql, { db, user: RW_USER })
}

/** 数据集规模（报告用；默认走管理连接读视图）。 */
export function datasetStats({ db = DB, user = undefined } = {}) {
  const out = runSql(
    `SELECT dataset, docs::text, chunks::text, embedded::text FROM v_dataset_stats ORDER BY dataset`,
    user ? { db, user } : { db },
  )
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [dataset, docs, chunks, embedded] = line.split('\t')
      return { dataset, docs: Number(docs), chunks: Number(chunks), embedded: Number(embedded) }
    })
}