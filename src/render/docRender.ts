// 说明面板的渲染层：把 docSections 切出来的块交给 markdown-it，产出一段可直接 v-html 的 HTML。
//
// 单独一个模块（而不是写在 DocPanel.vue 的 setup 里）的理由：渲染结果要能被 Node 侧单测直接验
// （tests/doc-panel.test.ts 拿它跟 doc.md 正文逐字比对），不必挂载组件、也不必跑浏览器。
//
// 安全口径：`html: false` —— doc.md 里的裸 HTML 全部转义。这些文档是本仓库的受版本控制内容，
// 但仍然按「不信任输入」处理：说明面板不需要第二套 HTML 渲染器。
import MarkdownIt from 'markdown-it'
import { splitDocSections, type DocBlock, type DocParts } from './docSections'

export interface RenderedBlock extends DocBlock {
  /** 本块正文的 HTML（**不含** `## 标题`：标题由组件渲染，才能挂锚点与折叠控件） */
  html: string
}

export interface RenderedDoc {
  parts: DocParts
  /** 第一个二级标题之前的正文 HTML（通常为空） */
  preambleHtml: string
  blocks: RenderedBlock[]
}

const md = new MarkdownIt({ html: false, linkify: true })

/** doc.md 原文 → 分块 + HTML。front-matter 在 splitDocSections 里就被剥掉了。 */
export function renderDoc(doc: string): RenderedDoc {
  const parts = splitDocSections(doc)
  return {
    parts,
    preambleHtml: parts.preamble.trim() ? md.render(parts.preamble) : '',
    blocks: parts.blocks.map((block) => {
      const firstBreak = block.markdown.indexOf('\n')
      const body = firstBreak < 0 ? '' : block.markdown.slice(firstBreak + 1)
      return { ...block, html: md.render(body) }
    }),
  }
}