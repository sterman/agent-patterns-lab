#!/usr/bin/env node
// scripts/db/check.mjs —— `pnpm db:check`
//
// 一条命令把四条硬证据打出来（E2）：
//   ① 结构与规模：表/视图/索引数、pgvector 版本、每个数据集的行数
//   ② 只读可证：以 ap_lab_ro 跑 INSERT 必须失败，并打印 SQLSTATE（25006 或 42501）
//   ③ 零跨库权限：ap_lab_ro / ap_lab_rw 在 honcho、job_manager 里零对象授权（只读目录表，不碰数据）
//   ④ 零 PII：库里每一行的 sha256 都能在仓库 scripts/{seed,ingest} 的自造文件上重算出来
// 任一环节不符合预期 → exit 1。
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DB, RO_USER, RW_USER, queryRows, runSql, runSqlExpectFailure, sqlString } from './pg.mjs'

const REPO = resolve(import.meta.dirname, '../..')
const FOREIGN_DBS = ['honcho', 'job_manager']
let failures = 0

function guard(ok, message) {
  if (ok) return
  failures += 1
  console.error(`  ✗ ${message}`)
}

function step(title) {
  console.log(`\n── ${title}`)
}

function structure() {
  step('① 结构 / 规模')
  const [[tables, views, indexes, ext]] = queryRows(
    `SELECT (SELECT count(*) FROM pg_tables WHERE schemaname='public')::text,
            (SELECT count(*) FROM pg_views WHERE schemaname='public')::text,
            (SELECT count(*) FROM pg_indexes WHERE schemaname='public')::text,
            coalesce((SELECT extversion FROM pg_extension WHERE extname='vector'), '缺失')`,
    { db: DB },
  )
  console.log(`  表=${tables} 视图=${views} 索引=${indexes} pgvector=${ext}`)
  guard(Number(tables) === 6, `表数应为 6，实际 ${tables}`)
  guard(Number(views) === 7, `视图数应为 7，实际 ${views}`)
  guard(ext !== '缺失', 'pgvector 扩展缺失')

  const stats = queryRows(
    `SELECT dataset, docs::text, chunks::text, embedded::text, chars::text FROM v_dataset_stats ORDER BY dataset`,
    { db: DB },
  )
  if (stats.length === 0) console.log('  （尚无语料：先跑 pnpm seed）')
  for (const [dataset, docs, chunks, embedded, chars] of stats) {
    console.log(`  ${dataset.padEnd(20)} docs=${docs} chunks=${chunks} embedded=${embedded} chars=${chars}`)
  }
}

function readonlyProof() {
  step('② 只读可证（ap_lab_ro）')
  const read = runSql('SELECT count(*) FROM v_documents;', { db: DB, user: RO_USER })
  console.log(`  视图可读：v_documents count=${read.trim()}`)

  const write = runSqlExpectFailure(
    `INSERT INTO doc (dataset, source_path, title, ext, mime, sha256, bytes, chars)
     VALUES ('probe', 'probe', 'probe', 'md', 'text/markdown', repeat('a', 64), 1, 1);`,
    { db: DB, user: RO_USER },
  )
  console.log(`  INSERT 必须失败：status=${write.status} SQLSTATE=${write.sqlstate ?? '(无)'}`)
  for (const line of write.stderr.split('\n').slice(0, 3)) console.log(`    ${line}`)
  guard(write.status !== 0, 'ap_lab_ro 竟然写成功了')
  guard(['25006', '42501'].includes(write.sqlstate), `SQLSTATE 应为 25006 或 42501，实际 ${write.sqlstate}`)

  const readOnly = runSql('SHOW default_transaction_read_only;', { db: DB, user: RO_USER }).trim()
  const timeout = runSql('SHOW statement_timeout;', { db: DB, user: RO_USER }).trim()
  console.log(`  default_transaction_read_only=${readOnly} statement_timeout=${timeout}`)
  guard(readOnly === 'on', 'default_transaction_read_only 不是 on')
  guard(timeout === '3s', `statement_timeout 应为 3s，实际 ${timeout}`)
}

function crossDatabasePrivileges() {
  step('③ 零跨库权限（honcho / job_manager）')
  for (const foreign of FOREIGN_DBS) {
    let rows
    try {
      // 只读 pg_class / pg_namespace 目录，不读任何业务表、不读任何行
      rows = queryRows(
        `SELECT count(*)::text FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
            AND (has_table_privilege(${sqlString(RO_USER)}, c.oid, 'SELECT')
              OR has_table_privilege(${sqlString(RO_USER)}, c.oid, 'INSERT')
              OR has_table_privilege(${sqlString(RO_USER)}, c.oid, 'UPDATE')
              OR has_table_privilege(${sqlString(RO_USER)}, c.oid, 'DELETE')
              OR has_table_privilege(${sqlString(RW_USER)}, c.oid, 'SELECT')
              OR has_table_privilege(${sqlString(RW_USER)}, c.oid, 'INSERT')
              OR has_table_privilege(${sqlString(RW_USER)}, c.oid, 'UPDATE')
              OR has_table_privilege(${sqlString(RW_USER)}, c.oid, 'DELETE'))`,
        { db: foreign },
      )
    } catch (err) {
      console.log(`  ${foreign}: 无法读取目录（${err.message.split('\n')[0]}）→ 视为不可达，需人工确认`)
      failures += 1
      continue
    }
    const granted = Number(rows[0]?.[0] ?? '0')
    console.log(`  ${foreign}: 两角色有权限的对象数=${granted}`)
    guard(granted === 0, `${foreign} 里出现授权对象 ${granted} 个`)
  }
  const attrs = queryRows(
    `SELECT rolname || ' super=' || rolsuper || ' createdb=' || rolcreatedb || ' createrole=' || rolcreaterole
       FROM pg_roles WHERE rolname IN (${sqlString(RO_USER)}, ${sqlString(RW_USER)}) ORDER BY 1`,
    { db: DB },
  )
  for (const [line] of attrs) console.log(`  ${line}`)
}

function zeroPiiProof() {
  step('④ 零 PII：每行 sha256 都能在仓库自造文件上重算')
  const rows = queryRows('SELECT id::text, dataset, source_path, sha256, bytes::text FROM doc ORDER BY id', { db: DB })
  if (rows.length === 0) {
    console.log('  （尚无文档：先跑 pnpm seed 或 pnpm ingest）')
    return
  }
  let mismatched = 0
  let outside = 0
  for (const [id, dataset, sourcePath, sha256, bytes] of rows) {
    const abs = resolve(REPO, sourcePath)
    if (!abs.startsWith(REPO)) outside += 1
    let actual = ''
    try {
      actual = createHash('sha256').update(readFileSync(abs)).digest('hex')
    } catch {
      mismatched += 1
      console.log(`  ✗ doc ${id}（${dataset}）的 source_path 不在仓库里：${sourcePath}`)
      continue
    }
    if (actual !== sha256) {
      mismatched += 1
      console.log(`  ✗ doc ${id}（${dataset}）sha256 对不上仓文件：${sourcePath}`)
    }
  }
  console.log(`  文档 ${rows.length} 行，全部可回溯到仓库文件；不匹配=${mismatched}，路径越界=${outside}`)
  guard(mismatched === 0, `${mismatched} 行的 sha256 无法在仓库文件上复现`)
  guard(outside === 0, `${outside} 行的 source_path 指向仓库之外`)
  const byDataset = queryRows(
    `SELECT dataset || ': ' || count(*)::text FROM doc GROUP BY dataset ORDER BY dataset`,
    { db: DB },
  )
  for (const [line] of byDataset) console.log(`  ${line}`)
}

function main() {
  console.log(`db:check  库=${DB}  仓库=${REPO}`)
  structure()
  readonlyProof()
  crossDatabasePrivileges()
  zeroPiiProof()
  if (failures > 0) {
    console.error(`\ndb:check 失败：${failures} 项不符合预期`)
    process.exit(1)
  }
  console.log('\ndb:check 全绿')
}

main()