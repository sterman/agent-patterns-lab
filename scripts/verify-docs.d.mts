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

/** doc.md 正文里的一条 markdown 链接（pathPart = 去掉 #fragment / ?query 后的路径部分）。 */
export interface DocLink {
  line: number
  target: string
  pathPart: string
}

export interface DocLinkDoc {
  /** 绝对路径：resolve 的基准是它所在目录 */
  abs: string
  /** 报错时显示的名字（仓内用相对路径） */
  file: string
  text: string
}

export interface DocLinkReport {
  violations: Violation[]
  notices: Notice[]
  /** 扫到的相对链接条数 */
  total: number
  /** 解析不到（盘上无该文件）的条数 */
  broken: number
  /** 汇总行里的分母段（全量档 docs=k/n，路径触发档 docs=N 页） */
  coverage: string
  scanned: string[]
}

export function extractDocLinks(text: string): DocLink[]

export function readRegistryPageIds(root?: string): string[]

/** registry 的页集合 + runtime 标记（框架页 = runtime: 'framework'）：两条分母的共同真源。 */
export function readRegistryScenarios(root?: string): Array<{ id: string; runtime: string | null }>

export function checkDocLinks(input: { docs: DocLinkDoc[]; registryIds?: string[]; fullScan?: boolean }): DocLinkReport

export function main(
  argv?: string[],
  io?: {
    log?: (message: string) => void
    error?: (message: string) => void
    /** 门 6 在线档的网络注入面（默认 globalThis.fetch）；测试注入假实现，`--online --dry-run` 一次都不调。 */
    fetcher?: ((url: string, init?: unknown) => Promise<{ status: number; body?: { cancel?: () => unknown } }>) | null
  },
): Promise<number>