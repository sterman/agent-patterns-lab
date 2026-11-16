#!/usr/bin/env node
// scripts/ingest/index.mjs —— `pnpm ingest <path...> [--dataset <name>] [--force]`
//
// UI 导入的兜底脚本（走同一段服务端链路，不复制逻辑）。目录会被递归展开成受支持的文件。
// 汇总行的四个数就是验收判据：第二次跑同一批文件必须是 inserted=0 reembedded=0。
//
// 用法：
//   pnpm ingest scripts/ingest/samples --dataset samples
//   pnpm ingest a.pdf b.docx c.md --dataset contract-review
//   pnpm ingest scripts/ingest/samples --dataset samples --force   # 重切 + 重算向量
import { readdirSync, statSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { ingestFile } from './pipeline.mjs'
import { EXT_MIME } from './guard.mjs'

const USAGE = `用法：pnpm ingest <path...> [--dataset <name>] [--force]

  <path...>        文件或目录（目录递归展开，只收 ${Object.keys(EXT_MIME).join(' / ')}）
  --dataset <名>   归属数据集；省略时：目录取其名，文件取 inbox
  --force          忽略 sha256 去重，删旧行后重切 + 重算向量`

function parseArgs(argv) {
  const paths = []
  let dataset = null
  let force = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dataset') {
      dataset = argv[++i]
      if (!dataset) throw new Error('--dataset 后面要跟数据集名')
    } else if (a === '--force') force = true
    else if (a === '-h' || a === '--help') {
      console.log(USAGE)
      process.exit(0)
    } else if (a.startsWith('-')) throw new Error(`未知参数：${a}\n\n${USAGE}`)
    else paths.push(a)
  }
  if (paths.length === 0) throw new Error(USAGE)
  return { paths, dataset, force }
}

function expand(paths) {
  const out = []
  for (const p of paths) {
    const abs = resolve(p)
    const st = statSync(abs, { throwIfNoEntry: false })
    if (!st) throw new Error(`路径不存在：${p}`)
    if (st.isDirectory()) {
      for (const entry of readdirSync(abs, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue
        if (!(extname(entry.name).toLowerCase() in EXT_MIME)) continue
        const parentPath = entry.parentPath ?? entry.path
        out.push({ file: join(parentPath, entry.name), dataset: basename(abs) })
      }
    } else {
      out.push({ file: abs, dataset: 'inbox' })
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file))
}

async function main() {
  const { paths, dataset, force } = parseArgs(process.argv.slice(2))
  const items = expand(paths)
  if (items.length === 0) {
    console.error(`没有可入库的文件（只收 ${Object.keys(EXT_MIME).join(' / ')}）`)
    process.exit(1)
  }
  const counts = { inserted: 0, reembedded: 0, deduped: 0, failed: 0 }
  console.log(`入库 ${items.length} 个文件（force=${force}）`)
  for (const item of items) {
    const result = await ingestFile({
      file: item.file,
      dataset: dataset ?? item.dataset,
      force,
      log: (line) => console.log(`  ${line}`),
    })
    counts[result.status] += 1
    if (result.status === 'deduped') console.log(`  [skip] ${result.sourcePath}（chunks=${result.chunks}）`)
  }
  console.log(
    `汇总 inserted=${counts.inserted} reembedded=${counts.reembedded} deduped=${counts.deduped} failed=${counts.failed}`,
  )
  if (counts.failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})