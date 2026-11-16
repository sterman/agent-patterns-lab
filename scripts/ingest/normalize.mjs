// scripts/ingest/normalize.mjs
//
// 归一化：把 pdf / docx / md 三种解析结果收成同一种「干净正文」。
// 目的不是排版还原，而是**同一份文件每次归一化结果逐字节相同**（切块可复现的前提）。
export function normalizeText(raw) {
  if (typeof raw !== 'string') throw new Error('normalizeText 需要字符串')
  return raw
    .replace(/^\uFEFF/, '') // BOM
    .replace(/\r\n?/g, '\n') // CRLF / CR → LF
    .replace(/\u00a0/g, ' ') // 不换行空格
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '') // 零宽与方向控制符
    .replace(/[ \t]+\n/g, '\n') // 行尾空白
    .replace(/\n{3,}/g, '\n\n') // 连续空行压成一段间隔
    .replace(/[ \t]{2,}/g, ' ') // 行内多空格压成一个
    .trim()
}

/** 标题：第一条非空行去掉 markdown 前缀；太长就截断。 */
export function titleOf(text, fallback = 'untitled') {
  const first = text.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? ''
  const cleaned = first.replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '').trim()
  if (cleaned.length === 0) return fallback
  return cleaned.length > 120 ? `${cleaned.slice(0, 117)}...` : cleaned
}