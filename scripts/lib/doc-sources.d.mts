// 手写类型声明（与 scripts/lib/fail-fixtures.d.mts 同规矩）：.mjs 由 node 直接执行，不经 tsc，
// 但 tests/ 需要类型。改导出签名时同步本文件。
import type { Notice, Violation } from '../verify-docs.mjs'

/** §6 路径触发档：改动文件里声明的源 ≤ 4 URL。 */
export const SOURCES_PER_PAGE_MAX: number
export const FETCH_TIMEOUT_MS: number

export interface SourcePage {
  pageId?: string | null
  file: string
  sources?: unknown
}

export interface UsableSource {
  url: string
  kind?: string
  index: number
}

export function usableSources(page: SourcePage): UsableSource[]

export type SourceMode = 'offline' | 'path' | 'online' | 'online-dry'

export interface FetchResponseLike {
  status: number
  body?: { cancel?: () => unknown } | null
}

export function checkSources(
  pages: SourcePage[],
  opts?: {
    online?: boolean
    dryRun?: boolean
    fetcher?: ((url: string, init?: unknown) => Promise<FetchResponseLike>) | null
    now?: string | null
    mode?: SourceMode
  },
): Promise<{
  violations: Violation[]
  notices: Notice[]
  lines: string[]
  stats: { declared: number; checked: number; ok: number; fail: number; mode: SourceMode }
  summary: string
}>