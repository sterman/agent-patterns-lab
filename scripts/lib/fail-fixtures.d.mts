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
  scenarioDir?: string
}

export declare const FAIL_FIXTURE_KINDS: string[]

export function describeEvidence(ev: unknown): string

export function evidenceHolds(ev: Evidence, trace: Trace): boolean

export function checkMapShape(map: FailMap, mapPath?: string): Violation[]

export function checkCoverage(map: FailMap, pages: DocPage[], mapPath?: string, repoPages?: DocPage[] | null): Violation[]

export function checkEvidence(map: FailMap, traces: Record<string, Trace>, mapPath?: string): Violation[]

export function verifyFailFixtures(input: {
  map: FailMap
  pages: DocPage[]
  repoPages?: DocPage[] | null
  mapPath?: string
  runPage: (pageId: string, tone: string, runtime: string) => Promise<Trace>
}): Promise<{ violations: Violation[]; notices: Notice[]; traces: Record<string, Trace> }>