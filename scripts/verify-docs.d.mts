// 手写类型声明：scripts/verify-docs.mjs 由 node 直接执行（不经 tsc），但 tests/ 需要类型。
// 只声明对外导出的入口，内部实现细节保持自由；改导出签名时同步本文件。
export interface Violation {
  file: string
  line: number
  field: string
  message: string
  code: string
}

export interface Notice {
  file: string
  field: string
  message: string
}

export interface ParseError {
  line: number
  field: string
  message: string
}

export interface FrontMatter {
  data: Record<string, unknown> | null
  lines: Record<string, number>
  error: ParseError | null
}

export interface CatalogTag {
  tag: string
  line: number
}

export function parseFrontMatter(text: string): FrontMatter

export function parseVocab(catalogText: string): { vocab: string[]; line: number; error: string | null }

export function parseTableTags(catalogText: string): CatalogTag[]

export function verifyDoc(input: {
  text: string
  file?: string
  vocab: string[]
  catalogTags?: CatalogTag[]
  now?: string | Date | null
}): { violations: Violation[]; notices: Notice[] }

export function verifyCatalog(catalogText: string): { violations: Violation[]; vocab: string[] }

export function localToday(clock?: Date): string

type TerminatedBy = 'completed' | 'timeout' | 'error' | 'aborted'

export function runPageFixture(input: { scenarioDir: string; tone: string; runtime: string }): Promise<{
  runId: number
  limit?: number
  events: { type: string; [k: string]: unknown }[]
  terminatedBy: TerminatedBy
  declared?: { agents?: string[]; tools?: string[] }
}>

export function main(
  argv?: string[],
  io?: {
    log?: (message: string) => void
    error?: (message: string) => void
    /** 门 6 在线档的网络注入面（默认 globalThis.fetch）；测试注入假实现，`--online --dry-run` 一次都不调。 */
    fetcher?: ((url: string, init?: unknown) => Promise<{ status: number; body?: { cancel?: () => unknown } }>) | null
  },
): Promise<number>