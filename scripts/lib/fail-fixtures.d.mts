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
  /** A13：条目属于哪一档（多值页必填；单值页可继承 doc）。 */
  fail_kind?: string | string[]
  /** A13：对照档名（仅 model-flake 条目可写）。 */
  also?: string
  /** A13：声明的差异集合（判别器闭集内的 id）。 */
  diverges?: string[]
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

/** A13：model-flake 的对照证据（两条 trace 之间的关系）。 */
export function checkFlakePairs(
  map: FailMap,
  pages: DocPage[],
  traces: Record<string, Record<string, Trace>>,
  mapPath?: string,
  opts?: { runPages?: DocPage[] | null; skipped?: Set<string> },
): Violation[]

/** A13 的判别器闭集（结构判别器 + 辅助 outputChars）。 */
export declare const FLAKE_DISCRIMINATORS: Set<string>
export declare const FLAKE_COUNTED_EVENT_TYPES: string[]

/** A13：在闭集上算两档的差异集合 D（排序后的判别器 id）。 */
export function diffSet(a: Trace, b: Trace): string[]

/** A13：同输入判据 —— llm.call.promptHash 公共前缀 ≥ 1（U11 起用内容指纹，不用 promptChars）。 */
export function sameInput(a: Trace, b: Trace): boolean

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