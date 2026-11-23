// types for scripts/lib/live-gate.mjs（真模型 live 档的唯一通道库；裁定 A：只给 `pnpm test:live` 用）
export declare const LIVE_GUARD_MESSAGE: string

export declare function loadEnvFile(root: string): Record<string, string>

export interface GateStats {
  calls: number
  promptTokens: number
  completionTokens: number
  failures: number
  elapsedMs: number
  byModel: Record<string, number>
}

export declare function resetGateStats(): void
export declare function gateStats(): GateStats
export declare function formatGateStats(): string

export declare function createLiveFetch(opts?: {
  env?: Record<string, string | undefined>
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>
  dataBase?: string
  logFile?: string | null
}): (url: string, init?: RequestInit) => Promise<Response>