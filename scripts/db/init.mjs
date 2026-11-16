#!/usr/bin/env node
// scripts/db/init.mjs —— `pnpm db:init`
//
// 建库 → 建表/索引 → 建视图 → 建角色/授权。全部幂等（IF NOT EXISTS / CREATE OR REPLACE），
// **不做任何 DROP/ALTER 既有对象**；空库从零可跑，已有库重跑只补缺。
//
// 用法：
//   pnpm db:init                     # 默认库 ap_lab（AP_LAB_DB 可覆盖）
//   AP_LAB_RO_PASSWORD=... AP_LAB_RW_PASSWORD=... pnpm db:init   # 同时设角色密码
//   pnpm db:init --print-sql         # 只打印将执行的 SQL 文件清单，不连库
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { ADMIN_USER, DB, RO_USER, RW_USER, psqlPlan, queryRows, runFile, runSql, sqlIdent, sqlString } from './pg.mjs'

const SQL_DIR = join(dirname(fileURLToPath(import.meta.url)), 'sql')
const FILES = ['01-schema.sql', '02-views.sql', '03-roles.sql']

function ensureDatabase() {
  const exists = queryRows(`SELECT 1 FROM pg_database WHERE datname = ${sqlString(DB)}`, { db: 'postgres' })
  if (exists.length > 0) {
    console.log(`[1/4] 库 ${DB} 已存在，跳过 CREATE DATABASE`)
    return
  }
  // CREATE DATABASE 不能进事务块，单独一条语句发过去（psql 默认 autocommit）
  runSql(`CREATE DATABASE ${sqlIdent(DB)} OWNER ${sqlIdent(ADMIN_USER)} ENCODING 'UTF8'`, { db: 'postgres' })
  console.log(`[1/4] 已建库 ${DB}（owner=${ADMIN_USER}, encoding=UTF8）`)
}

function applyFiles() {
  for (const [i, name] of FILES.entries()) {
    const file = join(SQL_DIR, name)
    if (!existsSync(file)) throw new Error(`缺 SQL 文件：${file}`)
    runFile(file, { db: DB, user: ADMIN_USER, vars: { dbname: DB } })
    console.log(`[2/4] 已应用 ${name}（${i + 1}/${FILES.length}）`)
  }
}

function applyPasswords() {
  const pairs = [
    [RO_USER, process.env.AP_LAB_RO_PASSWORD],
    [RW_USER, process.env.AP_LAB_RW_PASSWORD],
  ].filter(([, pw]) => pw && pw.length > 0)
  if (pairs.length === 0) {
    console.log('[3/4] 未设 AP_LAB_RO_PASSWORD / AP_LAB_RW_PASSWORD：角色不设密码')
    console.log('      本机 local/127.0.0.1 走 trust（pg_hba 实测），生产由部署卡把密码写进 /etc/ap-lab/env')
    return
  }
  for (const [role, pw] of pairs) {
    if (pw.length < 12) throw new Error(`${role} 的密码短于 12 位，拒绝设置`)
    runSql(`ALTER ROLE ${sqlIdent(role)} PASSWORD ${sqlString(pw)}`, { db: DB, user: ADMIN_USER })
    console.log(`[3/4] 已为 ${role} 设置密码（值不打印）`)
  }
}

function summary() {
  const [ext] = queryRows(
    `SELECT extname || ' ' || extversion FROM pg_extension WHERE extname = 'vector'`,
    { db: DB },
  ) ?? []
  const [counts] = queryRows(
    `SELECT (SELECT count(*) FROM pg_tables WHERE schemaname = 'public')::text
          || '/' || (SELECT count(*) FROM pg_views WHERE schemaname = 'public')::text
          || '/' || (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public')::text`,
    { db: DB },
  )
  const roles = queryRows(
    `SELECT rolname || ' canlogin=' || rolcanlogin || ' super=' || rolsuper
       FROM pg_roles WHERE rolname IN (${sqlString(RO_USER)}, ${sqlString(RW_USER)}) ORDER BY 1`,
    { db: DB },
  )
  console.log(`[4/4] 结构：${counts?.[0]}（表/视图/索引），pgvector=${ext?.[0] ?? '缺失'}`)
  for (const [line] of roles) console.log(`      角色 ${line}`)
}

function main() {
  const args = process.argv.slice(2)
  if (args.includes('--print-sql')) {
    for (const f of FILES) console.log(join(SQL_DIR, f))
    return
  }
  const plan = psqlPlan()
  console.log(`psql 载体：${plan.where}`)
  console.log(`目标：db=${DB} admin=${ADMIN_USER}`)
  ensureDatabase()
  applyFiles()
  applyPasswords()
  summary()
  console.log('db:init 完成（幂等：重复执行不报错、不重复建对象）')
}

main()