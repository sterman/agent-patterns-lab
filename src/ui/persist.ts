// localStorage 的读写壳：只在「值可信」时返回存储值，其余一切情况静默回落 fallback。
//
// 为什么需要这一层（而不是组件里直接 localStorage.getItem）：
//   · SSR / 隐私模式 / 存储被禁用时访问 localStorage 会**抛异常**（SecurityError），
//     组件里 try/catch 满天飞，漏一处就白屏；
//   · 存的是上一次会话的字符串，手改过、旧版本格式、JSON 损坏都可能出现 ——
//     读布局不应该因为一个坏值就崩，回落默认值即可（fail-open 到默认布局）；
//   · 纯函数 + 可注入 storage，Node 侧单测能直接喂一个 Map 桩，不依赖真实浏览器。
//
// 写操作在无 storage 时是 no-op（不是抛错）：布局存不下来最多下次回到默认，不该影响交互。

/** 只用 getItem 的存储面（测试桩实现这两个方法就够） */
type Reader = Pick<Storage, 'getItem'>
/** 只用 setItem 的存储面 */
type Writer = Pick<Storage, 'setItem'>

/**
 * 运行时默认存储。访问 globalThis.localStorage 本身就可能抛（被禁用的 iframe / 隐私模式），
 * 所以连**取引用**都要 try/catch —— 这是本模块唯一碰全局的地方。
 */
function defaultStorage(): Storage | null {
  try {
    const store = (globalThis as { localStorage?: Storage }).localStorage
    return store ?? null
  } catch {
    return null
  }
}

function readRaw(key: string, storage?: Reader): string | null {
  const store = storage ?? defaultStorage()
  if (!store) return null
  try {
    return store.getItem(key)
  } catch {
    return null
  }
}

function writeRaw(key: string, raw: string, storage?: Writer): void {
  const store = storage ?? defaultStorage()
  if (!store) return
  try {
    store.setItem(key, raw)
  } catch {
    // 配额满 / 被禁用：布局存不下来不影响本次会话，静默忽略。
  }
}

/** 读一个有限数。空值、非数字字符串、NaN/Infinity 一律回落 fallback。 */
export function readNumber(key: string, fallback: number, storage?: Reader): number {
  const raw = readRaw(key, storage)
  if (raw === null) return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

/** 写一个数（用 String(value)，不写 JSON：单值没必要带引号）。 */
export function writeNumber(key: string, value: number, storage?: Writer): void {
  writeRaw(key, String(value), storage)
}

/**
 * 读数字数组（三栏权重用）。
 * 约束：必须是 JSON 数组、长度与 fallback 一致、每个元素都是有限数 ——
 * 长度也要卡，否则旧版本的两栏权重数组会被当成三栏读进来，第三栏变成 undefined。
 */
export function readNumberArray(key: string, fallback: number[], storage?: Reader): number[] {
  const raw = readRaw(key, storage)
  if (raw === null) return [...fallback]
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length !== fallback.length) return [...fallback]
    const nums = parsed.map((v) => (typeof v === 'number' ? v : Number.NaN))
    if (nums.some((n) => !Number.isFinite(n))) return [...fallback]
    return nums
  } catch {
    return [...fallback]
  }
}

export function writeNumberArray(key: string, value: number[], storage?: Writer): void {
  writeRaw(key, JSON.stringify(value), storage)
}

/** 读字符串数组（折叠的 section 名用）。元素非字符串即整体回落，不做部分修补。 */
export function readStringArray(key: string, fallback: string[], storage?: Reader): string[] {
  const raw = readRaw(key, storage)
  if (raw === null) return [...fallback]
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...fallback]
    const strings = parsed.map((v) => (typeof v === 'string' ? v : null))
    if (strings.some((s) => s === null)) return [...fallback]
    return strings as string[]
  } catch {
    return [...fallback]
  }
}

export function writeStringArray(key: string, value: string[], storage?: Writer): void {
  writeRaw(key, JSON.stringify(value), storage)
}