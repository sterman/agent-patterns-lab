// 手写类型声明：`server/app.mjs` 由 node 直接执行（不经 tsc），tests/ 需要类型。
// 改导出签名时同步本文件（与 scripts/ingest/*.d.mts 同一约定）。
//
// 为什么只声明 app.mjs 的对外面：门 7 的用例与「后端凭据不外泄」的运行时用例只需要
// `createApp` 与路由清单这两样；其余模块（routes/*、lib/*）由 .mjs 自身保证形状。
export interface RouteEntry {
  method: string
  pattern: string
  name: string
}

export interface AppDeps {
  env?: Record<string, unknown>
  pools?: unknown
  embed?: { query: (text: string) => Promise<number[]> }
  health?: { pg?: () => Promise<string>; embed?: () => Promise<string> }
  ingest?: { run: (input: { file: string; dataset: string }) => Promise<Record<string, unknown>> }
  datasets?: { get: () => Promise<Set<string>>; clear?: () => void }
  now?: () => Date
  log?: (...args: unknown[]) => void
}

export interface App {
  handle: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>
  routes: RouteEntry[]
  close: () => Promise<void>
}

export const ROUTES: RouteEntry[]

export function createApp(deps?: AppDeps): App