// 页面横幅（docs/acceptance-gates.md §6 / §6.1）—— 纯函数：不碰 DOM、不读时钟、不读网络。
//
// 为什么需要这个模块：U6（`stale:` 必须渲染横幅）与 U7（`cost.source: author-estimate` 的页
// 必须显示「作者估计，未经实测」）两条登记项一直标着「靠门 3」。门 3 已按用户裁定降级为
// **静态轻量版**（tests/gate3-lite.test.ts 只读 dist/.vite/manifest.json，不跑浏览器），
// 于是「横幅到底渲不渲染」没人守：脚本只在 verify-docs.mjs 里打一条 notice。
//
// 这里把判据从渲染层抽出来，让 tests/banners.test.ts 能守两层：
//   ① 判据层：删掉任一分支出横幅的用例就红（函数级，纯对象进、数组出）；
//   ② 接线层：App.vue 模板里的 data-testid 与**构建产物里的文案**（不是只存在于测试里的常量）。
// 第二层是关键 —— 「实现了但没接线」（函数写好了、模板没渲染）必须能被抓出来。
//
// 不建模完整 front-matter：判据只用到 `stale` 与 `cost.source` 两个字段，其余字段读了也不用。
// 站点是单 entry SPA、门 7 的依赖白名单里没有 YAML 解析器，所以下面用行级解析取这两个字段。

export type BannerId = 'stale' | 'author-estimate'

export interface Banner {
  id: BannerId
  text: string
}

/** front-matter 里与本模块相关的字段；其余键故意不建模。 */
export interface PageFront {
  stale?: unknown
  cost?: { source?: unknown } | null
}

// 文案真源（模板里不许再抄一份）：
// · author-estimate：§6.1 第 7 条与 §6.1 代码块注释给的原话「作者估计，未经实测」，**不许改写**。
// · stale：§6 只写了「`stale:` 必须渲染横幅」，**没有**给具体文案 —— 本实现自定为
//   「本页来源已过期（stale），请以最新源为准」，已在交付里声明由本卡自定，等 PM 在文档里钉死。
export const STALE_BANNER_TEXT = '本页来源已过期（stale），请以最新源为准'
export const AUTHOR_ESTIMATE_BANNER_TEXT = '作者估计，未经实测'

/**
 * 该页需要渲染哪些横幅。顺序固定：stale 在前，author-estimate 在后（两个条件可同时成立）。
 *
 * stale 的判据与门 6 的 notice 是同一条（scripts/verify-docs.mjs：`!== null && !== false`）：
 * 「写了 stale 且不是 false / null 就必须有横幅」。所以日期形态（`stale: 2026-10-01`）也会出横幅 ——
 * 宁可多提示一条，也不让一个过期页悄悄没有横幅。
 */
export function bannersFor(front: PageFront | null | undefined): Banner[] {
  const banners: Banner[] = []
  if (!front) return banners
  if (front.stale !== undefined && front.stale !== null && front.stale !== false) {
    banners.push({ id: 'stale', text: STALE_BANNER_TEXT })
  }
  if (front.cost?.source === 'author-estimate') {
    banners.push({ id: 'author-estimate', text: AUTHOR_ESTIMATE_BANNER_TEXT })
  }
  return banners
}

/**
 * 从 `doc.md` 原文里取出本模块关心的两个字段（`stale` 与 `cost.source`）。
 *
 * 只认文档开头那一个 `---` 块；块内按行读：顶层 `stale:` 取标量，顶层 `cost:` 之后进缩进块、
 * 遇下一个顶层键即出块。解析不了就当作没写（返回空对象 ⇒ 没有横幅），不抛异常 ——
 * front-matter 的合法性由门 6 管，渲染层不重复判一遍，也不该因为一个 YAML 语法错整页白屏。
 */
export function frontOfDoc(doc: string): PageFront {
  const front: PageFront = {}
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(doc)
  if (!block) return front

  let inCost = false
  for (const raw of block[1].split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const indented = /^\s/.test(line)
    const kv = /^\s*([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (!indented) {
      inCost = false
      if (!kv) continue
      if (kv[1] === 'stale') front.stale = parseScalar(kv[2])
      else if (kv[1] === 'cost') inCost = true // `cost:` 与 `cost: {…}` 都算进入成本块
      continue
    }
    if (!inCost || !kv) continue
    if (kv[1] === 'source') front.cost = { source: parseScalar(kv[2]) }
  }
  return front
}

/** 标量解析：本仓写法固定（`false` / `null` / 单引号串 / 行尾 `#` 注释）。 */
function parseScalar(raw: string): unknown {
  const value = raw.split(/\s+#/)[0].trim()
  if (value === '' || value === 'null' || value === '~') return null
  if (value === 'true') return true
  if (value === 'false') return false
  return value.replace(/^['"]|['"]$/g, '')
}