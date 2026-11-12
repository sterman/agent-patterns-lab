// 公开运行时配置（demo.config.json）：**这里只有可以给任何人看的东西**。
// API key 只存在于本机 .env，只在 vite dev/preview 的中间件里读（见 vite.config.ts），
// 永不进这个文件、永不进构建产物。
//
// 校验策略：字段缺失 → 用默认值；字段存在但类型/枚举/范围错、或出现未知字段 → **抛错**，
// 不静默忽略。静默忽略会让「配了 live 却一直跑 mock」这种故障查不出来。

export type ProviderKind = 'mock' | 'live'

export interface DemoConfig {
  provider: ProviderKind
  models: { fast: string; code: string }
  temperature: number
  maxTokens: number
  timeoutMs: number
}

/** 配置在站点根下、由 dev/preview 直接当静态文件服务。 */
export const CONFIG_URL = '/demo.config.json'

/** 默认全 mock：没有配置文件（纯静态部署）时必须落回门禁基准档。 */
export const DEFAULT_CONFIG: DemoConfig = {
  provider: 'mock',
  models: { fast: 'qwen3.8-flash', code: 'deepseek-v4.1-flash-1017' },
  temperature: 0.2,
  maxTokens: 512,
  timeoutMs: 30_000,
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(`demo.config.json 校验失败：${message}`)
    this.name = 'ConfigError'
  }
}

const TOP_KEYS = ['provider', 'models', 'temperature', 'maxTokens', 'timeoutMs'] as const
const MODEL_KEYS = ['fast', 'code'] as const

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function rejectUnknownKeys(obj: Record<string, unknown>, allowed: readonly string[], prefix: string): void {
  const unknown = Object.keys(obj).filter((k) => !allowed.includes(k))
  if (unknown.length > 0) {
    throw new ConfigError(
      `未知字段 ${unknown.map((k) => `${prefix}${k}`).join('、')}（允许的字段：${allowed.join('、')}）`,
    )
  }
}

/** provider 之外都是数值字段：类型、范围与整数性一并校验（NaN/Infinity 也算错）。 */
function readNumber(
  obj: Record<string, unknown>,
  key: string,
  fallback: number,
  opts: { min: number; max: number; integer?: boolean },
): number {
  if (!(key in obj)) return fallback
  const raw = obj[key]
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new ConfigError(`${key} 必须是有限数字，收到 ${JSON.stringify(raw)}`)
  }
  if (opts.integer && !Number.isInteger(raw)) {
    throw new ConfigError(`${key} 必须是整数，收到 ${raw}`)
  }
  if (raw < opts.min || raw > opts.max) {
    throw new ConfigError(`${key} 必须在 ${opts.min}–${opts.max} 之间，收到 ${raw}`)
  }
  return raw
}

export function parseConfig(raw: unknown): DemoConfig {
  if (!isPlainObject(raw)) {
    throw new ConfigError(`顶层必须是对象，收到 ${Array.isArray(raw) ? 'array' : typeof raw}`)
  }
  rejectUnknownKeys(raw, TOP_KEYS, '')

  const config: DemoConfig = {
    provider: DEFAULT_CONFIG.provider,
    models: { ...DEFAULT_CONFIG.models },
    temperature: DEFAULT_CONFIG.temperature,
    maxTokens: DEFAULT_CONFIG.maxTokens,
    timeoutMs: DEFAULT_CONFIG.timeoutMs,
  }

  if ('provider' in raw) {
    if (raw.provider !== 'mock' && raw.provider !== 'live') {
      throw new ConfigError(`provider 只能是 "mock" 或 "live"，收到 ${JSON.stringify(raw.provider)}`)
    }
    config.provider = raw.provider
  }

  if ('models' in raw) {
    const models = raw.models
    if (!isPlainObject(models)) {
      throw new ConfigError(`models 必须是对象，收到 ${Array.isArray(models) ? 'array' : typeof models}`)
    }
    rejectUnknownKeys(models, MODEL_KEYS, 'models.')
    for (const key of MODEL_KEYS) {
      if (!(key in models)) continue
      const value = models[key]
      if (typeof value !== 'string' || value.trim() === '') {
        throw new ConfigError(`models.${key} 必须是非空字符串，收到 ${JSON.stringify(value)}`)
      }
      config.models[key] = value
    }
  }

  config.temperature = readNumber(raw, 'temperature', config.temperature, { min: 0, max: 2 })
  config.maxTokens = readNumber(raw, 'maxTokens', config.maxTokens, { min: 1, max: 100_000, integer: true })
  config.timeoutMs = readNumber(raw, 'timeoutMs', config.timeoutMs, { min: 1_000, max: 120_000, integer: true })
  return config
}

export interface LoadConfigOptions {
  fetchImpl?: typeof fetch
  url?: string
}

/**
 * 读 `/demo.config.json`。
 *
 * - 文件不存在（404）或压根取不到（纯静态部署 / 断网）→ 默认配置（mock）。
 *   这不是「静默降级」：配置本身就是可选的，缺配置时门禁基准档是唯一正确答案。
 * - 文件存在但内容不合法 → 抛 ConfigError，由调用方转成可读错误，绝不悄悄退回 mock。
 */
export async function loadConfig(opts: LoadConfigOptions = {}): Promise<DemoConfig> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const url = opts.url ?? CONFIG_URL
  let res: Response
  try {
    res = await fetchImpl(url, { cache: 'no-store' })
  } catch {
    // 取不到配置文件：按「没有配置」处理（默认 mock），与 404 同一口径。
    return cloneDefaults()
  }
  if (res.status === 404) return cloneDefaults()
  if (!res.ok) throw new ConfigError(`读取 ${url} 失败：HTTP ${res.status}`)
  // SPA 回落会拿 index.html 顶替任何不存在的路径（实测 `vite preview` 对 /demo.config.json
  // 返回 200 text/html）：那说明**服务器上没有这个配置文件**，不是「配置写错了」。
  // 用 content-type 区分「文件不在」与「JSON 不合法」——后者仍然抛错，不静默降级。
  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('json')) return cloneDefaults()
  let raw: unknown
  try {
    raw = await res.json()
  } catch {
    throw new ConfigError(`${url} 不是合法 JSON`)
  }
  return parseConfig(raw)
}

function cloneDefaults(): DemoConfig {
  return { ...DEFAULT_CONFIG, models: { ...DEFAULT_CONFIG.models } }
}