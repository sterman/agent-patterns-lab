#!/usr/bin/env node
// scripts/seed/seed.mjs —— `pnpm seed [--force]`
//
// 把 scripts/seed/corpus/<数据集>/*.md 灌进 ap_lab，走的是**和 pnpm ingest 完全同一条链路**
// （scripts/ingest/pipeline.mjs），不另写一套写库逻辑。
// 语料是 generate.mjs 确定性生成的合成文本（零 PII），可重放：重跑一次 = 全 deduped。
//
// 验收（本脚本自己判，不过就 exit 1）：每个数据集 docs ≥20 且 chunks ≥200。
import { readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ingestFile } from '../ingest/pipeline.mjs'
import { datasetStats } from '../ingest/store.mjs'
import { ADMIN_USER } from '../db/pg.mjs'

const CORPUS = resolve(import.meta.dirname, 'corpus')
const MIN_DOCS = Number(process.env.AP_LAB_SEED_MIN_DOCS || 20)
const MIN_CHUNKS = Number(process.env.AP_LAB_SEED_MIN_CHUNKS || 200)

function datasets() {
  return readdirSync(CORPUS)
    .filter((name) => statSync(join(CORPUS, name)).isDirectory())
    .sort()
}

async function main() {
  const force = process.argv.includes('--force')
  const list = datasets()
  if (list.length < 3) throw new Error(`语料目录少于 3 个数据集：${list.join(', ')}`)
  const counts = { inserted: 0, reembedded: 0, deduped: 0, failed: 0 }
  console.log(`种子语料：${list.length} 个数据集，force=${force}`)
  for (const dataset of list) {
    const dir = join(CORPUS, dataset)
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .map((f) => join(dir, f))
    console.log(`\n[${dataset}] ${files.length} 个文档`)
    for (const file of files) {
      const result = await ingestFile({ file, dataset, force, log: (line) => console.log(`  ${line}`) })
      counts[result.status] += 1
    }
  }
  console.log(
    `\n汇总 inserted=${counts.inserted} reembedded=${counts.reembedded} deduped=${counts.deduped} failed=${counts.failed}`,
  )

  let bad = 0
  console.log('\n各数据集规模（v_dataset_stats）：')
  for (const row of datasetStats({ user: ADMIN_USER })) {
    const ok = row.docs >= MIN_DOCS && row.chunks >= MIN_CHUNKS && row.embedded === row.chunks
    if (!ok) bad += 1
    console.log(
      `  ${row.dataset.padEnd(20)} docs=${row.docs} chunks=${row.chunks} embedded=${row.embedded} ${ok ? '✓' : '✗ 未达 ≥' + MIN_DOCS + ' 文档 / ≥' + MIN_CHUNKS + ' chunk / 全部向量化'}`,
    )
  }
  if (counts.failed > 0) {
    console.error(`\nseed 失败：${counts.failed} 个文档入库失败`)
    process.exit(1)
  }
  if (bad > 0) {
    console.error(`\nseed 失败：${bad} 个数据集规模不达标`)
    process.exit(1)
  }
  console.log('\nseed 完成（重跑一次应为 deduped=全部、inserted=0）')
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})