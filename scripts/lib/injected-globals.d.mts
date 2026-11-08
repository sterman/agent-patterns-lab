// 手写类型声明（与 scripts/lib/fail-fixtures.d.mts 同规矩）：.mjs 由 node 直接执行，不经 tsc，
// 但 tests/ 需要类型。改导出签名时同步本文件。
import type { Violation } from '../verify-docs.mjs'

/** 注入源闭集：与 core.ts 的遮蔽清单、acceptance-gates §5.1 三行一一对应。 */
export const INJECTED_GLOBAL_NAMES: string[]

export function detectInjectedGlobals(source: string): {
  sources: string[]
  hits: Array<{ name: string; line: number }>
}

export function checkInjectedGlobals(args: {
  declared: unknown
  source: string
  file: string
  sourceFile: string
  /** `injected_globals` 在 doc 里的行号（没给就落 1） */
  line?: number
}): Violation[]