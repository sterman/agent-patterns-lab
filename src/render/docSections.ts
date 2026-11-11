// 场景说明面板的数据层：把 registry 里的 `doc.md` 原文（`?raw` 打包）切成
// 「front-matter / 正文 / 二级标题分块」。
//
// 这里**只做切分，不留任何正文副本**：正文的唯一来源是 registry 的 `doc` 字段（= 磁盘上的 doc.md）。
//   · 渲染侧（src/components/DocPanel.vue）拿 `blocks[].markdown` 交给 markdown-it；
//   · 断言侧（tests/doc-panel.test.ts）拿 blocks 重拼回 `preamble + markdown…`，必须逐字等于正文，
//     这样「组件里手写一份说明文案」会被测试直接抓红（拼不回去）。
//
// front-matter 必须剥掉再渲染：`verified:` / `fails_when:` / `sources:` 这些机器字段是门 6 的输入，
// 不是给读者看的说明（页面上的 stale / author-estimate 横幅另有真源 src/render/banners.ts）。

export interface DocBlock {
  /** 块锚点 id（页面内唯一；组件直接拿去当 DOM id） */
  id: string
  /** 二级标题文字（`## ` 之后、行尾之前） */
  title: string
  /** 本块的 markdown 原文，**含** `## 标题` 那一行 —— 保证 blocks 能无损拼回正文 */
  markdown: string
}

export interface DocParts {
  /** front-matter 原文（含两侧 `---` 行）；没有 front-matter 就是空串 */
  front: string
  /** 剥掉 front-matter 之后的正文 */
  body: string
  /** 第一个二级标题之前的正文（doc.md 里通常只有空行） */
  preamble: string
  /** 按 `## ` 切出来的块；没有二级标题时是空数组 */
  blocks: DocBlock[]
}

/** doc.md 开头的 YAML front-matter：`---` 行、任意内容、闭合 `---` 行。 */
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

export function stripFrontMatter(doc: string): { front: string; body: string } {
  const m = FRONT_MATTER.exec(doc)
  if (!m) return { front: '', body: doc }
  return { front: m[0], body: doc.slice(m[0].length) }
}

/** 标题 → 锚点片段。中文原样保留，空白与标点折成单个 `-`（只用于 DOM id，不参与相等判据）。 */
export function slugify(title: string): string {
  const s = title
    .replace(/[`*_~]/g, '')
    .trim()
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return s || 'block'
}

/**
 * 切块。**行内扫描而不是正则全文匹配**：代码围栏里的 `## ` 不算标题
 * （现有 16 页 doc.md 都没有代码块，但这里不能靠「现在没有」）。
 */
export function splitDocSections(doc: string): DocParts {
  const { front, body } = stripFrontMatter(doc)

  const starts: { title: string; offset: number }[] = []
  let offset = 0
  let fence: string | null = null
  for (const line of body.split('\n')) {
    const fenceMark = /^\s*(```+|~~~+)/.exec(line)
    if (fenceMark) {
      const mark = fenceMark[1][0]
      if (fence === null) fence = mark
      else if (mark === fence) fence = null
    } else if (fence === null && line.startsWith('## ')) {
      starts.push({ title: line.slice(3).trim(), offset })
    }
    offset += line.length + 1 // +1 = 被 split 吃掉的那个 '\n'
  }

  const preamble = body.slice(0, starts.length > 0 ? starts[0].offset : body.length)
  const blocks: DocBlock[] = starts.map((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].offset : body.length
    return { id: `${i + 1}-${slugify(s.title)}`, title: s.title, markdown: body.slice(s.offset, end) }
  })

  return { front, body, preamble, blocks }
}