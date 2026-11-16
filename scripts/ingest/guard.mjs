// scripts/ingest/guard.mjs
//
// 入库的第 0 道闸：单文件 ≤ 10MB + 「扩展名 × 内容嗅探」双白名单。
// 两道判据必须同时过：文件名说自己是 pdf，内容不是 %PDF- 就拒（防伪装上传）。
// 解析本身在**独立子进程**里跑（parse.mjs），本模块只做便宜的静态检查。
import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'

export const MAX_BYTES = 10 * 1024 * 1024

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export const EXT_MIME = {
  '.pdf': 'application/pdf',
  '.docx': DOCX_MIME,
  '.md': 'text/markdown',
  '.txt': 'text/plain',
}
// 内容嗅探结果 → 允许的扩展名（两侧必须一致）
const KIND_EXTS = {
  pdf: ['.pdf'],
  zip: ['.docx'],
  text: ['.md', '.txt'],
}

/** 只看前 4KB 判类型；返回 {kind, evidence}。 */
export function sniffKind(bytes) {
  const head = bytes.subarray(0, 4096)
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return { kind: 'pdf', evidence: '%PDF-' }
  if (head[0] === 0x50 && head[1] === 0x4b && (head[2] === 0x03 || head[2] === 0x05)) {
    return { kind: 'zip', evidence: 'PK\\x03\\x04' }
  }
  if (head.includes(0x00)) throw new Error('内容含 NUL 字节，既不是 pdf/docx 也不是纯文本')
  // 文本：能按 UTF-8 解码即接受（解码失败会抛）。
  // 注意 4KB 截断可能正好切在一个多字节字符中间——那不是「非法编码」，末尾退 1–3 字节再试。
  assertUtf8(head)
  return { kind: 'text', evidence: 'utf8-text' }
}

function assertUtf8(head) {
  const dec = new TextDecoder('utf-8', { fatal: true })
  for (const cut of [0, 1, 2, 3]) {
    try {
      dec.decode(head.subarray(0, Math.max(head.length - cut, 1)))
      return
    } catch {
      // 继续退一个字节
    }
  }
  throw new Error('内容不是有效的 UTF-8 文本')
}

/**
 * 白名单校验。返回 {ext, mime, bytes, kind}，不合规直接抛（消息给人看）。
 * @param {string} file
 */
export function assertAcceptable(file) {
  const ext = extname(file).toLowerCase()
  if (!(ext in EXT_MIME)) {
    throw new Error(`扩展名 ${ext || '(无)'} 不在白名单内（只收 ${Object.keys(EXT_MIME).join(' / ')}）`)
  }
  let stat
  try {
    stat = statSync(file)
  } catch {
    throw new Error(`文件不存在或不可读：${file}`)
  }
  if (!stat.isFile()) throw new Error(`不是普通文件：${file}`)
  if (stat.size === 0) throw new Error(`空文件：${file}`)
  if (stat.size > MAX_BYTES) {
    throw new Error(`文件 ${file} 有 ${stat.size} 字节，超过 10MB 上限（${MAX_BYTES}）`)
  }
  const bytes = readFileSync(file)
  const { kind, evidence } = sniffKind(bytes)
  if (!KIND_EXTS[kind].includes(ext)) {
    throw new Error(`扩展名与内容不符：${file} 名义上是 ${ext}，内容嗅探是 ${kind}（${evidence}）`)
  }
  return { ext: ext.slice(1), mime: EXT_MIME[ext], bytes: stat.size, kind, byteLength: bytes.length }
}