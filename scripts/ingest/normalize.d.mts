// 手写类型声明：normalize.mjs 由 node 直接执行（不经 tsc），tests/ 需要类型。
export function normalizeText(raw: string): string
export function titleOf(text: string, fallback?: string): string