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

// 表格自己不会横向滚动：宽表要么把栏撑宽（页面出现横向滚动条），要么把单元格文字劈成两半。
// 所以渲染后统一给每个 <table> 套一层 .md-table 容器，横向滚动发生在容器上（样式在 DocPanel.vue 的 :deep）。
// 只做纯字符串替换意味着 markdown-it 的输出形状一旦变了（比如加了属性）这里会静默失效 ——
// 所以 tests/doc-panel.test.ts 之外，tests/ui-shell.test.ts 也断言产物里真有 md-table 这层包裹。
const wrapTables = (html: string) =>
  html.replace(/<table>/g, '<div class="md-table"><table>').replace(/<\/table>/g, '</table></div>')

/** doc.md 原文 → 分块 + HTML。front-matter 在 splitDocSections 里就被剥掉了。 */
export function renderDoc(doc: string): RenderedDoc {
  const parts = splitDocSections(doc)
  return {
    parts,
    preambleHtml: parts.preamble.trim() ? wrapTables(md.render(parts.preamble)) : '',
    blocks: parts.blocks.map((block) => {
      const firstBreak = block.markdown.indexOf('\n')
      const body = firstBreak < 0 ? '' : block.markdown.slice(firstBreak + 1)
      return { ...block, html: wrapTables(md.render(body)) }
    }),
  }
}