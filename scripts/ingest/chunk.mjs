// scripts/ingest/chunk.mjs
//
// 切块：目标 512 字符 / overlap 64，边界优先切在句末或换行（不许把一句话从中间劈开，
// 除非一个「句子」本身超过窗口）。纯函数、零依赖、可单测（tests/ingest-chunk.test.ts）。
//
// 参数理由（docs/DATA-INIT.md §4）：本机 TEI 的 max_input_length=2048 token，
// 中文字符≈0.5–1 token/字，512 字符 ≤ 1024 token，留一半余量；overlap 64 保证跨块句子
// 至少有一次完整出现的机会。
export const CHUNK_SIZE = 512
export const CHUNK_OVERLAP = 64

// 句末/段末字符：切在这里，前后两块读起来都是完整的句子
const BOUNDARY = new Set(['。', '！', '？', '；', '：', '\n', '.', '!', '?', ';', ':'])
// 窗口尾部这个比例之内允许回退找边界；再往回退就会让块过短
const MIN_FILL_RATIO = 0.6

/**
 * @param {string} text 归一化后的正文
 * @returns {{no:number,start:number,end:number,text:string,chars:number}[]}
 */
export function chunkText(text, { size = CHUNK_SIZE, overlap = CHUNK_OVERLAP } = {}) {
  if (size <= overlap) throw new Error(`chunk size(${size}) 必须大于 overlap(${overlap})`)
  if (typeof text !== 'string' || text.length === 0) return []
  const out = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(start + size, text.length)
    if (end < text.length) {
      const floor = start + Math.max(Math.floor(size * MIN_FILL_RATIO), overlap + 1)
      for (let i = end; i > floor; i--) {
        if (BOUNDARY.has(text[i - 1])) {
          end = i
          break
        }
      }
    }
    const piece = text.slice(start, end).trim()
    if (piece.length > 0) {
      out.push({ no: out.length, start, end, text: piece, chars: piece.length })
    }
    if (end >= text.length) break
    // 前进量 = size - overlap（找到边界时按实际 end 算），且至少前进 1 字符，防止死循环
    start = Math.max(end - overlap, start + 1)
  }
  return out
}