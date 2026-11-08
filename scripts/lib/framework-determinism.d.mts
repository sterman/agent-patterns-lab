// 手写类型声明（与 scripts/lib/injected-globals.d.mts 同规矩）：.mjs 由 node 直接执行，不经 tsc，
// 但 tests/ 需要类型。改导出签名时同步本文件。
import type { Violation, Notice } from '../verify-docs.mjs'

export const FRAMEWORK_CODE: string
export const RETRY_IDENTIFIERS: string[]
export const CLIENT_IDENTIFIERS: string[]
export const NETWORK_IDENTIFIERS: string[]

export interface FrameworkScan {
  retry: Array<{ name: string; line: number }>
  clients: Array<{ name: string; line: number }>
  network: Array<{ name: string; line: number }>
  ctxLlm: Array<{ line: number }>
  modules: Array<{ spec: string; line: number }>
  endpoints: Array<{ hit: string; line: number }>
  credentials: Array<{ name: string; line: number }>
}

export function scanFrameworkSource(source: string): FrameworkScan

export function isForbiddenModule(spec: string): boolean

export function checkFrameworkPage(args: { pageId: string; files: Array<{ file: string; text: string }> }): Violation[]

export function checkLanggraphRetryMechanism(args: { root: string }): {
  violations: Violation[]
  notices: Notice[]
  version: string | null
}

export function checkFrameworkDeterminism(args: {
  /** registry 的页集合（含 runtime 标记）：扫描集合的真源 */
  pages: Array<{ id: string; runtime: string | null }>
  /** 页 id → 场景目录（含 scenario.ts / fixtures.ts） */
  dirs: Map<string, string>
  readFile?: (path: string) => string
  display?: (path: string) => string
  root: string
}): {
  violations: Violation[]
  notices: Notice[]
  /** 真的扫过的框架页数 */
  checked: number
  /** registry 标为 framework 的页数（分母） */
  expected: number
  /** 装着 langgraph 的版本（机制自检用；没装为 null） */
  version: string | null
}