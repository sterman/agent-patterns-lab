// U5（docs/acceptance-gates.md §5/§6）：`injected_globals` 必须与页面源码**实际用到的注入源**一致。
//
// 为什么不能只验「字段存在 + 是字符串数组」：那等于让作者自己声明自己 —— 两页写 `[]` 恰好都没用
// `Date`/`Math`，门全绿，与「声明对不对」毫无关系。信号必须来自页面源码本身。
//
// 取信号的方式：用 sucrase 的**词法器**（与 core.ts 转译同一套 token 规则）读 tokens，不是正则扫文本。
// 这样字符串字面量、模板串、注释里的 `Date` 天然不算（它们不是引用），对象键 `{ Date: 1 }` 与
// 类型位置 `: Date` 也能按 token 类型排掉。**不是**「正则足够」的场景：`'Math.random'` 这样的
// 文案在页面里很常见（本仓的第 13 页就要写「采样是否独立」）。
//
// 注入面（core.ts）：页面模块拿到的是**同名形参** `Date` / `Math` / `performance`
//（`new AsyncFunction('exports','Date','Math','performance','require', js)`），
// 且在模块求值 + 调用两段窗口里 globalThis 上的同三个名字也被换掉 —— 所以：
//   · 任何对标识符 `Date` 的引用 → 用到注入源 `Date`（`new Date()` / `Date.now()` / `Date.parse`）
//   · 任何对标识符 `Math` 的引用 → 用到注入源 `Math`（整个 Math 被 `Object.create(Math)` 换了，
//     `Math.floor` 走的也是注入对象；不声明就是「用了注入物却不写」）
//   · 任何对标识符 `performance` 的引用 → 用到注入源 `performance`
//   · `globalThis.Date` / `globalThis.Math` / `globalThis.performance` 同样算（globalThis 被改写）
//
// 闭集只有这三个名字（与 §5.1 的遮蔽清单一一对应）。写别的名字（含 `Math.random` 这种更细的写法）
// 一律红 —— 声明位的取值必须是**注入源的名字**，不是用法。
import { parse } from 'sucrase/dist/parser/index.js'
import { TokenType } from 'sucrase/dist/parser/tokenizer/types.js'

/** 注入源闭集：与 core.ts 的遮蔽清单、acceptance-gates §5.1 三行一一对应。 */
export const INJECTED_GLOBAL_NAMES = ['Date', 'Math', 'performance']

// fail-closed：sucrase 的 token 枚举是数字 + 反查表（`TokenType[5632] === 'name'`）。
// 若哪天升级把这张表换了形状，本模块必须**当场炸**，不能让检测静默地返回空集合
// （空集合 = 任何页都「没用到注入源」= 门永远绿）。
const tokenLabel = (type) => (TokenType[type] === undefined ? null : String(TokenType[type]))
const LABELS_OK =
  tokenLabel(TokenType.name) === 'name' && tokenLabel(TokenType.dot) === 'dot' && tokenLabel(TokenType.colon) === 'colon'
if (!LABELS_OK) {
  throw new Error(
    'injected-globals: sucrase 的 token 枚举形状变了（TokenType 反查表不是 name/dot/colon）——' +
      '注入源检测拒绝在「读不懂 token」的情况下返回空集合（那会让门永远绿）。先修本模块再跑门。',
  )
}

const lineOf = (source, index) => {
  let line = 1
  for (let i = 0; i < index && i < source.length; i++) if (source.charCodeAt(i) === 10) line += 1
  return line
}

/**
 * 从页面源码（scenario.ts）里取「实际用到的注入源」。
 * @param {string} source
 * @returns {{ sources: string[], hits: Array<{ name: string, line: number }> }}
 */
export function detectInjectedGlobals(source) {
  const file = parse(source, false, true)
  const tokens = file.tokens ?? []
  const hits = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type !== TokenType.name) continue
    // 类型位置（`: Date`）不是运行时引用：注入的 Date 只影响运行时的值。
    if (t.isType) continue
    const name = source.slice(t.start, t.end)
    if (!INJECTED_GLOBAL_NAMES.includes(name)) continue
    const prev = tokens[i - 1]
    if (prev && prev.type === TokenType.dot) {
      // `foo.Date` 是别人的属性，不是注入源；`globalThis.Date` 是（globalThis 在遮蔽窗口里被换名）。
      const before = tokens[i - 2]
      const owner = before && before.type === TokenType.name ? source.slice(before.start, before.end) : ''
      if (owner !== 'globalThis') continue
    }
    const next = tokens[i + 1]
    // 对象字面量的键（`{ Date: 1 }`）是属性名，不是对注入源的引用。
    if (next && next.type === TokenType.colon) continue
    hits.push({ name, line: lineOf(source, t.start) })
  }
  const sources = [...new Set(hits.map((h) => h.name))].sort()
  return { sources, hits }
}

const isStr = (v) => typeof v === 'string' && v.trim() !== ''

const fmt = (list) => (list.length === 0 ? '[]' : `[${list.join(', ')}]`)

/**
 * 比对「声明」与「实际」。多写少写都红：多写 = 声明了一个没用到的注入物（把注入契约写成摆设），
 * 少写 = 用了注入物却不声明（读者以为页面没有注入依赖，而实际日期/随机源已被改写）。
 *
 * @param {{ declared: unknown, source: string, file: string, sourceFile: string, line?: number }} args
 *   `line` = `injected_globals` 在 doc 里的行号（由 verify-doc 的 front-matter 行号表给出）
 * @returns {Array<{file:string,line:number,field:string,message:string,code:string}>}
 */
export function checkInjectedGlobals({ declared, source, file, sourceFile, line = 1 }) {
  const v = []
  let actual
  try {
    actual = detectInjectedGlobals(source)
  } catch (err) {
    // 读不懂源码 ≠ 没用到注入源。fail-closed：报红，别让解析失败变成「通过」。
    v.push({
      file,
      line,
      field: 'injected_globals',
      message: `读不懂 ${sourceFile} 的 token（${(err && err.message) || err}）：注入源无从比对，按红处理（fail-closed）`,
      code: 'injected.parse',
    })
    return v
  }

  if (!Array.isArray(declared)) {
    // 形状由 verifyDoc 报；这里不再叠一条同因违规。
    return v
  }
  const list = declared.filter(isStr)
  const unknown = list.filter((n) => !INJECTED_GLOBAL_NAMES.includes(n))
  if (unknown.length > 0) {
    v.push({
      file,
      line,
      field: 'injected_globals',
      message: `injected_globals 只收注入源的**名字**，闭集 ${fmt(INJECTED_GLOBAL_NAMES)}；收到 ${fmt(unknown)}（更细的写法如 Math.random 也不收：注入源是 Math 这个对象）`,
      code: 'value.invalid',
    })
  }
  const dup = list.filter((n, i) => list.indexOf(n) !== i)
  if (dup.length > 0) {
    v.push({ file, line, field: 'injected_globals', message: `injected_globals 有重复项：${fmt([...new Set(dup)])}`, code: 'value.invalid' })
  }

  const declaredSet = [...new Set(list.filter((n) => INJECTED_GLOBAL_NAMES.includes(n)))].sort()
  const missing = actual.sources.filter((n) => !declaredSet.includes(n))
  const extra = declaredSet.filter((n) => !actual.sources.includes(n))
  if (missing.length > 0) {
    const where = missing
      .map((n) => {
        const lines = actual.hits.filter((h) => h.name === n).map((h) => h.line)
        return `${n}（${sourceFile}:${lines.join(',')}）`
      })
      .join('；')
    v.push({
      file,
      line,
      field: 'injected_globals',
      message: `页面源码实际用到了注入源但没声明：${where} —— 声明的必须等于源码里真实引用到的（少写 = 用了被改写的日期/随机源却不告诉读者）`,
      code: 'injected.missing',
    })
  }
  if (extra.length > 0) {
    v.push({
      file,
      line,
      field: 'injected_globals',
      message: `${sourceFile} 里没有引用 ${fmt(extra)}，但 injected_globals 声明了它 —— 多写同样红（声明要等于事实，不是「宁可多写」）`,
      code: 'injected.orphan',
    })
  }
  return v
}