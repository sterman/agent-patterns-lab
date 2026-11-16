// 手写类型声明：chunk.mjs 由 node 直接执行（不经 tsc），tests/ 需要类型。
// 改导出签名时同步本文件（与 scripts/verify-docs.d.mts 同一约定）。
export const CHUNK_SIZE: number
export const CHUNK_OVERLAP: number

export interface ChunkPiece {
  no: number
  start: number
  end: number
  text: string
  chars: number
}

export function chunkText(text: string, options?: { size?: number; overlap?: number }): ChunkPiece[]