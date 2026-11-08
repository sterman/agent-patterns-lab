// 手写类型声明（与 scripts/lib/fail-fixtures.d.mts 同规矩）：.mjs 由 node 直接执行，不经 tsc，
// 但 tests/ 需要类型。改导出签名时同步本文件。
import type { Violation } from '../verify-docs.mjs'

/** `cost` 块允许的键（闭集）。新增键先改 §6.1。 */
export const COST_KEYS: string[]

/** 无基线时的倍数禁句（数字锚定）。 */
export const PREMIUM_BAN_RE: RegExp

export function splitBody(text: string): { body: string; offset: number }

export interface FixtureOneshot {
  tone: string
  promptChars: number
  outputChars: number
}

export type FixtureOneshots =
  | { ok: true; tones: FixtureOneshot[] }
  | { ok: false; error: string }

export function readFixtureOneshots(scenarioDir: string, loadFixtures: (absPath: string) => unknown): FixtureOneshots

export function checkCostBaseline(args: {
  cost: unknown
  text: string
  lines?: Record<string, number>
  file: string
  fixtureOneshots?: FixtureOneshots | null
  fixtureFile?: string
}): Violation[]