#!/usr/bin/env node
// 门 7 · 体积三条的**报告制**（docs/acceptance-gates.md §7；用户 2026-11-08 裁定：
// 自用项目体积问题不大，不设硬上限）。
//
// 「报告制」的准确含义，别把它读成「已实现的门」：
//   · 脚本把三个数打出来（本节 §0 的三条口径），供 PM 卡登记为基线；
//   · **没有阈值、没有 exit≠0 的体积判定**——超了不阻塞，也不许为此改代码结构；
//   · 唯一的非零退出是「算不出来」（dist 不存在 / manifest 形状不认识），
//     因为「打不出数的报告」比红了更糟：它会让人以为量过了。
//
// 口径（§0 术语表，逐字对齐，不许自创）：
//   首屏 gzip          = dist/index.html + 入口 JS + 入口 CSS（**不含**任何 worker chunk）
//   worker gzip        = 手写页宿主 worker（含 sucrase），单独计
//   framework chunk    = 框架页宿主 worker（含 @langchain/langgraph），单独计
//
// 为什么用 `gzip -9 -c` 而不是 zlib：
//   §0/§7 的口径原文就是 `gzip -9 -c`，PM 卡的基线也是按它量的。实测本机 gzip 1.14 与 node zlib
//   同为 level 9 但**字节数不同**（同一份 179,636 B 的入口 JS：gzip 65,150 B vs zlib 65,788 B，
//   差 638 B ≈ 1%）—— 混用两套实现会让「基线」与「报告」永远对不上，所以主路径就是 CLI。
//   本机没有 gzip（例如 Windows）时回退 zlib level 9，并在输出里**明说回退**（不静默换口径）。
//
// 用法：
//   node scripts/bundle-report.mjs                    # 读 dist/（先 pnpm build）
//   node scripts/bundle-report.mjs --dist .gate7-dist  # 读别的产物目录（测试用，避免与门 3 抢 dist/）
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const REPO_ROOT = resolve(import.meta.dirname, '..')
let usedFallback = false

const parseArgs = (argv) => {
  const opts = { dist: join(REPO_ROOT, 'dist') }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dist') {
      const v = argv[++i]
      if (!v) throw new Error('--dist 需要一个目录')
      opts.dist = resolve(REPO_ROOT, v)
    } else if (a === '--help' || a === '-h') opts.help = true
    else throw new Error(`未知参数：${a}`)
  }
  return opts
}

/** gzip -9 的字节数（= `gzip -9 -c <file> | wc -c`）；本机没有 gzip 时回退 zlib level 9 并标记。 */
export function gzip9(file) {
  const r = spawnSync('gzip', ['-9', '-c', file], { maxBuffer: 64 * 1024 * 1024 })
  if (!r.error && r.status === 0) return r.stdout.length
  usedFallback = true
  return gzipSync(readFileSync(file), { level: 9 }).length
}

const FRAMEWORK_CHUNK = /^assets\/worker-framework-[\w-]+\.js$/
const HAND_CHUNK = /^assets\/worker-[\w-]+\.js$/

/**
 * 从 manifest 解析出三组文件。形状不认识就抛 —— 不猜。
 * @returns {{ firstLoad: {files: string[], parts: string[]}, worker: {files: string[]}, framework: {files: string[]} }}
 */
export function resolveBundle(distDir) {
  const manifestPath = join(distDir, '.vite/manifest.json')
  if (!existsSync(manifestPath)) throw new Error(`读不到 ${manifestPath}：先构建（node node_modules/vite/bin/vite.js build）`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const entries = Object.entries(manifest).filter(([, c]) => c && c.isEntry)
  if (entries.length !== 1) throw new Error(`manifest 里 isEntry 应恰好 1 条，实际 ${entries.length} 条：${entries.map(([k]) => k).join(', ')}`)
  const [, entry] = entries[0]

  const html = join(distDir, 'index.html')
  if (!existsSync(html)) throw new Error(`读不到 ${html}：首屏口径含 index.html`)
  const entryFile = join(distDir, entry.file)
  if (!existsSync(entryFile)) throw new Error(`读不到入口 JS ${entryFile}`)
  const css = (entry.css ?? []).map((f) => join(distDir, f))
  for (const f of css) if (!existsSync(f)) throw new Error(`读不到入口 CSS ${f}`)

  const assets = entry.assets ?? []
  const framework = assets.filter((f) => FRAMEWORK_CHUNK.test(f))
  const worker = assets.filter((f) => HAND_CHUNK.test(f) && !FRAMEWORK_CHUNK.test(f))
  if (framework.length !== 1) throw new Error(`manifest 的 entry.assets 里框架宿主 chunk 应恰好 1 个，实际 ${framework.length}：${framework.join(',')}`)
  if (worker.length !== 1) throw new Error(`manifest 的 entry.assets 里手写宿主 chunk 应恰好 1 个，实际 ${worker.length}：${worker.join(',')}`)

  return {
    firstLoad: { files: [html, entryFile, ...css], parts: ['index.html', entry.file, ...(entry.css ?? [])] },
    worker: { files: worker.map((f) => join(distDir, f)) },
    framework: { files: framework.map((f) => join(distDir, f)) },
  }
}

const sum = (files) => files.reduce((n, f) => n + gzip9(f), 0)
const perFile = (files) => files.map((f) => `${f.split(/[\\/]/).pop()} ${gzip9(f)}`).join(' + ')
const kib = (n) => (n / 1024).toFixed(2)

export function report(distDir, log = console.log) {
  usedFallback = false
  const g = resolveBundle(distDir)
  const firstLoad = sum(g.firstLoad.files)
  const worker = sum(g.worker.files)
  const framework = sum(g.framework.files)
  log(`bundle:first-load-gzip        ${String(firstLoad).padStart(8)} bytes  (${kib(firstLoad)} KiB)  = ${perFile(g.firstLoad.files)}`)
  log(`bundle:worker-gzip            ${String(worker).padStart(8)} bytes  (${kib(worker)} KiB)  = ${perFile(g.worker.files)}`)
  log(`bundle:framework-chunk-gzip   ${String(framework).padStart(8)} bytes  (${kib(framework)} KiB)  = ${perFile(g.framework.files)}`)
  log(
    `report-only: 三条都不设上限、不参与退出码（§7，用户 2026-11-08 裁定）；口径见 acceptance-gates §0：首屏不含 worker chunk`,
  )
  if (usedFallback) log('note 本机没有 gzip 命令，已回退 node zlib level 9（字节数与 gzip -9 不同，比对基线时要看这一行）')
  return { firstLoad, worker, framework }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (e) {
    console.error(`${e.message}\n用法: node scripts/bundle-report.mjs [--dist <dir>]`)
    process.exitCode = 2
  }
  if (opts?.help) {
    console.log('用法: node scripts/bundle-report.mjs [--dist <dir>]')
  } else if (opts) {
    try {
      report(opts.dist)
    } catch (e) {
      // 算不出来 = 工具面错，不是体积超限：仍然非零，但理由写在消息里（不假装量过）。
      console.error(`bundle-report: ${e.message}`)
      process.exitCode = 2
    }
  }
}