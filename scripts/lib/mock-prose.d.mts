// 手写类型声明（与 scripts/lib/injected-globals.d.mts 同规矩）：.mjs 由 node 直接执行，不经 tsc，
// 但 tests/ 需要类型。改导出签名时同步本文件。
import type { Violation } from '../verify-docs.mjs'

export function splitDocBody(text: string): { startLine: number; lines: string[] }

export function findMeasuredClaims(text: string): Array<{ line: number; column: number; snippet: string }>

export function checkMockProse(args: {
  text: string
  file: string
  /** 页 id（进报错文案；仓外 temp doc 没有就留 null） */
  pageId?: string | null
  /** doc 的 front-matter `cost` 块（只有 source: 'mock-fixtures' 才受这条约束） */
  cost?: unknown
}): {
  violations: Violation[]
  hits: Array<{ line: number; column: number; snippet: string }>
  /** 该页是否落在判据的适用范围内（cost.source === 'mock-fixtures'） */
  eligible: boolean
}