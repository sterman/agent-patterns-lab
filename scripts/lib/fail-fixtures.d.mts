// 手写类型声明：scripts/lib/fail-fixtures.mjs 是门 6 的纯检查逻辑（.mjs），测试需要类型。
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

export interface Ev {
  type: string
  [k: string]: unknown
}

export interface Trace {
  terminatedBy: string
  events?: Ev[]
}

export interface Evidence {
  kind: 'terminatedBy' | 'guard.block' | 'note'
  notEquals?: string
  equals?: string
  rule?: string
  contains?: string
}

export interface MapEntry {
  fixture: string
  why?: string
  evidence?: Evidence[]
}

export interface FailMap {
  pages?: Record<string, { runtime?: string; tags?: Record<string, MapEntry> }>
}

export interface DocPage {
  pageId: string
  file: string
  tags: { tag: string; line: number }[]
  kinds?: string[]
  scenarioDir?: string
  /** 该页 fixtures.ts 的展示路径：run-failed 的红指到这里（缺陷在导出，不在 doc.md）。 */
  fixturesFile?: string
}

export interface UnboundDoc {
  file: string
  line: number
  tags: number
}

export declare const FAIL_FIXTURE_KINDS: string[]

/** A11：档名形态（fail = 通用档，failSilent / failGuard = 该页专项档）。 */
export declare const FIXTURE_TONE_RE: RegExp

export function describeEvidence(ev: unknown): string

export function evidenceHolds(ev: Evidence, trace: Trace): boolean

export function checkMapShape(map: FailMap, mapPath?: string): Violation[]

export function checkCoverage(map: FailMap, pages: DocPage[], mapPath?: string, repoPages?: DocPage[] | null): Violation[]

/** traces 按 (pageId, fixture) 两级建键；runPages 只传本次真的进了门的页。 */
export function checkEvidence(
  map: FailMap,
  traces: Record<string, Record<string, Trace>>,
  mapPath?: string,
  opts?: { runPages?: DocPage[] | null; skipped?: Set<string> },
): Violation[]

export function checkKinds(map: FailMap, pages: DocPage[], mapPath?: string): Violation[]

export function normalizeKinds(v: unknown): string[]

export function checkEntrypoints(pkg: unknown, pkgPath?: string): Violation[]

export function verifyFailFixtures(input: {
  map: FailMap
  pages: DocPage[]
  repoPages?: DocPage[] | null
  mapPath?: string
  unbound?: UnboundDoc[]
  runPage: (pageId: string, tone: string, runtime: string) => Promise<Trace>
}): Promise<{
  violations: Violation[]
  notices: Notice[]
  traces: Record<string, Record<string, Trace>>
  counts: { ran: number; expected: number; unbound: number }
}>