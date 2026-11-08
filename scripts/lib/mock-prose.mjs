// U15（docs/acceptance-gates.md §6.1 第 7 条末句）：「mock 数字不许冒充实测」的**措辞**判据。
//
// 规格原文：「它必须与 measured: false + 区间同时出现（mock 数字不许冒充实测），且页面措辞不得出现"实测"。」
// 在此之前这半句只有文本、没有任何机器判据 —— 16 页里 5 处正文把 mock fixture 的字符比写成「实测」，
// 连续三张卡（写 / QA / 文档复核）都只是「记一笔」，没有一条能让门变红（验收口径 §6.0：没有断言的门不认）。
//
// 判据（三条同时成立才红）：
//   1. 该页 `cost.source === 'mock-fixtures'` —— 别的来源（`catalog-v1` / http(s) URL）不受这条约束：
//      真源可以写「实测」，那是真话。
//   2. 命中点在 **front-matter 之后**。YAML 里 `range: [1, 1.5] # mock 实测三档` 是合法的：那行是给作者
//      看的来源说明，不进渲染，也不宣称页面数字是实测。把注释也扫进来只会制造误报。
//   3. 「实测」的**前一个字符不是「未」**。`未实测` 是否认（合法写法），`mock 实跑` 是正确措辞（不含「实测」）。
//
// 为什么是「前一字符」而不是词边界：中文没有词边界，`未实测` 与 `实测` 的差别恰好是一个字符。
// 写成显式的前一字符判据，允许清单（`未实测` / `mock 实跑`）与判据一一对应，读的人不必反推正则的意图。

/** 「实测」前面出现这些字符时不算宣称：`未实测` 是否认。 */
const ALLOWED_PRECEDING = new Set(['未'])

const CLAIM = '实测'

/**
 * 把 doc.md 切成 front-matter 与正文，并给出正文的行号基准。
 *
 * @param {string} text
 * @returns {{ startLine: number, lines: string[] }} body 第一行在原文里的行号（1 起）+ 正文各行
 */
export function splitDocBody(text) {
  const rows = text.split(/\r?\n/)
  if (rows[0]?.trim() !== '---') return { startLine: 1, lines: rows } // 缺 front-matter：整份都当正文（该页已另有 frontmatter 红）
  let close = -1
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].trim() === '---') {
      close = i
      break
    }
  }
  if (close < 0) return { startLine: 1, lines: rows } // 没闭合：同上
  return { startLine: close + 2, lines: rows.slice(close + 1) }
}

/**
 * 正文里所有「宣称实测」的位置（front-matter 不算）。
 *
 * @param {string} text
 * @returns {Array<{ line: number, column: number, snippet: string }>}
 */
export function findMeasuredClaims(text) {
  const { startLine, lines } = splitDocBody(text)
  const hits = []
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i]
    let from = 0
    for (;;) {
      const at = row.indexOf(CLAIM, from)
      if (at < 0) break
      from = at + CLAIM.length
      if (at > 0 && ALLOWED_PRECEDING.has(row[at - 1])) continue // `未实测`：否认，放行
      const left = Math.max(0, at - 14)
      const right = Math.min(row.length, at + CLAIM.length + 14)
      // 片段要能在报告里一眼认出是哪一句：只取命中处左右各 14 字，去掉首尾空白。
      const snippet = row.slice(left, right).trim()
      hits.push({ line: startLine + i, column: at + 1, snippet })
    }
  }
  return hits
}

/**
 * 一份 doc 的措辞检查。
 *
 * 返回结构不是裸 violations 数组：汇总行要打「扫了几页 mock-fixtures 页 / 命中几处」，
 * 分母为 0 时那句话与「全都对」是两件事（§6.0 的口径），所以 eligible 要单独给出来。
 *
 * @param {{ text: string, file: string, pageId?: string|null, cost?: unknown }} args
 * @returns {{ violations: Array, hits: Array, eligible: boolean }}
 */
export function checkMockProse({ text, file, pageId = null, cost = null }) {
  const source = cost && typeof cost === 'object' ? /** @type {any} */ (cost).source : null
  if (source !== 'mock-fixtures') return { violations: [], hits: [], eligible: false }
  const hits = findMeasuredClaims(text)
  const where = pageId ? `页 ${pageId}` : '这份 doc'
  const violations = hits.map((h) => ({
    file,
    line: h.line,
    field: 'prose',
    message:
      `${where} 正文出现「${CLAIM}」（${file}:${h.line}「${h.snippet}」）—— ` +
      'cost.source: mock-fixtures 的页面只有 mock 字符比，「实测」等于宣称真模型测量过；' +
      '改成「mock 实跑」（否认写法「未实测」也允许），且不许顺手改数字/区间',
    code: 'prose.measured-claim',
  }))
  return { violations, hits, eligible: true }
}