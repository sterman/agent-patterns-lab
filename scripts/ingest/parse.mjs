#!/usr/bin/env node
// scripts/ingest/parse.mjs
//
// **独立子进程**的解析器：`node scripts/ingest/parse.mjs <file>` → stdout 打一行 JSON。
// 为什么单独一个进程：pdf/docx 解析器是这台机器上最新、最不可信的代码（也最容易因畸形输入
// 卡死或吃光内存），父进程用 spawnSync(timeout: 10s, killSignal: SIGKILL) 兜住它——
// 解析挂住只会杀掉这个子进程，不会拖死整条入库流程。
//
// 输出契约：{ ok:true, ext, mime, title, text, chars } 或 { ok:false, error }
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { assertAcceptable } from './guard.mjs'
import { normalizeText, titleOf } from './normalize.mjs'

const INNER_TIMEOUT_MS = 8000 // 子进程内再跑 pdftotext/unzip 时的上限，留 2s 给主进程收尾

function pdfToText(file) {
  return execFileSync('pdftotext', ['-enc', 'UTF-8', '-nopgbrk', file, '-'], {
    timeout: INNER_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    encoding: 'utf8',
  })
}

function decodeXmlEntities(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function docxToText(file) {
  const xml = execFileSync('unzip', ['-p', file, 'word/document.xml'], {
    timeout: INNER_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    encoding: 'utf8',
  })
  if (!xml.includes('<w:document')) throw new Error('docx 里没有 word/document.xml，不是有效的 docx')
  return (
    xml
      .replace(/<w:tab\s*\/>/g, '\t')
      .replace(/<w:br\s*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n') // 段落结束 → 换行
      .replace(/<\/w:tr>/g, '\n') // 表格行结束 → 换行
      .replace(/<\/w:tc>/g, '\t') // 单元格 → 制表符
      // 剩下的标签全剥掉（含 <w:t> 的内联属性）
      .replace(/<[^>]+>/g, '')
      .split('\n')
      .map((line) => line.replace(/\t+$/, ''))
      .join('\n')
  ).replace(/&[#\w]+;/g, (m) => decodeXmlEntities(m))
}

function extract(file, ext) {
  if (ext === 'pdf') return pdfToText(file)
  if (ext === 'docx') return docxToText(file)
  return readFileSync(file, 'utf8') // md / txt
}

function main() {
  const file = process.argv[2]
  if (!file) throw new Error('用法：node scripts/ingest/parse.mjs <file>')
  const { ext, mime } = assertAcceptable(file)
  const text = normalizeText(extract(file, ext))
  if (text.length === 0) throw new Error(`解析结果为空：${file}`)
  process.stdout.write(
    JSON.stringify({ ok: true, ext, mime, title: titleOf(text, basename(file)), text, chars: text.length }),
  )
}

try {
  main()
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: err.message }))
  process.exit(1)
}