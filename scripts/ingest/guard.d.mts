// 手写类型声明：guard.mjs 由 node 直接执行（不经 tsc），tests/ 需要类型。
export const MAX_BYTES: number
export const DOCX_MIME: string
export const EXT_MIME: Record<string, string>

export interface SniffResult {
  kind: 'pdf' | 'zip' | 'text'
  evidence: string
}

export interface AcceptedFile {
  ext: string
  mime: string
  bytes: number
  kind: string
  byteLength: number
}

export function sniffKind(bytes: Uint8Array): SniffResult
export function assertAcceptable(file: string): AcceptedFile