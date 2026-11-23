// K3（双栈改造 3/9）：代码面板多文件 —— 页签 / 编辑态与运行态隔离。
//
// 钉四件事（卡面验收 ①–④ 的 ①–③ 在这里；④ 首屏 gz 增量在 tests/ui-shell.test.ts，
// 因为它已经有一套「真构建一次、再量产物」的 beforeAll，重复起构建没有必要）：
//   ① 页签 = `files` 的键集，**入口永远第一**，其余按字典序（与对象插入顺序无关）；
//   ② 当前页签决定编辑器的 `model-value`（不是「永远显示入口那一份」）；
//   ③ 编辑**非入口**文件后按页签内容运行，事件流与「把那段内容内联进入口」逐字节相等
//      —— 证明多文件真的被求值，而不是页签只是个摆设；
//   ④ 重置 = 从 registry 重取 `stacks[cur].files`，编辑只发生在 App 的副本上
//      （registry 的原对象不许被改写：改了一处，切页/重置就再也拿不回原文）。
//
// 测试手段受既有约束限制：仓库里没有 jsdom / @vue/test-utils（也不许为此新增 UI 依赖），
// 所以 DOM 断言走 `renderToString`（SSR 出的是同一份模板），交互逻辑走 CodePane 导出的纯函数。
// 真浏览器里的点击切换由卡面要求的 1600×1000 实测截图覆盖（见交付说明），不在这里假装能点。
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h, reactive, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import CodePane from '../src/components/CodePane.vue'
import { applyFileEdit, fileRole, orderedTabs, toPlainFiles } from '../src/ui/codePanel'
import { MOCK_TIMEOUT_MS, createRunner, type RunnerWorker } from '../src/runtime/runner'
import { execute } from '../src/runtime/core'
import { createMockContext } from '../src/runtime/mock'
import type { Ev } from '../src/runtime/schema'
import { scenarios } from '../src/registry'

const REPO = resolve(import.meta.dirname, '..')
const Pane = CodePane as unknown as Component

/** 多文件样例：键的插入顺序故意打乱（字典序 ≠ 插入序），用来钉「顺序稳定」。 */
const MULTI: Record<string, string> = {
  'tools/search.ts': 'export const query = "search"\n',
  'scenario.ts': 'print("entry")\n',
  'helpers.ts': 'export const helper = 1\n',
}
const ENTRY = 'scenario.ts'
/** 期望顺序：入口第一，其余按字典序（helpers.ts < tools/search.ts）。 */
const EXPECTED_TABS = ['scenario.ts', 'helpers.ts', 'tools/search.ts']

async function renderPane(props: Record<string, unknown>): Promise<string> {
  return renderToString(
    createSSRApp({
      render: () => h(Pane, { files: MULTI, entry: ENTRY, running: false, runtime: 'hand-written', ...props }),
    }),
  )
}

/** 每个页签的整段开始标签 + 内容（页签内部没有嵌套 button，非贪婪不会截错）。 */
function tabsOf(html: string): string[] {
  return [...html.matchAll(/<button[^>]*data-testid="code-tab"[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0])
}

/** 页签的 data-path（顺序 = DOM 顺序）。 */
function pathsOf(html: string): string[] {
  return tabsOf(html).map((tag) => /data-path="([^"]*)"/.exec(tag)?.[1] ?? '')
}

/** 页签旁的角色标注文案（入口 / 依赖）。 */
function roleOf(tab: string): string {
  return /class="code-tab-role"[^>]*>([^<]*)</.exec(tab)?.[1] ?? ''
}

/** SSR 出来的 <textarea> 内容（占位态就是首屏那一份编辑器）。 */
function editorText(html: string): string {
  const raw = /<textarea[^>]*data-testid="code-editor"[^>]*>([\s\S]*?)<\/textarea>/.exec(html)?.[1] ?? ''
  return raw
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

describe('① 页签 = files 的键集：入口第一，其余字典序', () => {
  it('orderedTabs：入口永远第一，其余按字典序（与插入顺序无关）', () => {
    expect(orderedTabs(MULTI, ENTRY)).toEqual(EXPECTED_TABS)
    // 换一个插入顺序，结果必须一样（钉的是「顺序稳定」，不是「碰巧和 keys() 一致」）
    const shuffled: Record<string, string> = { 'helpers.ts': MULTI['helpers.ts'], 'scenario.ts': MULTI['scenario.ts'], 'tools/search.ts': MULTI['tools/search.ts'] }
    expect(orderedTabs(shuffled, ENTRY)).toEqual(EXPECTED_TABS)
  })

  it('SSR：页签数 = files 键数，DOM 顺序 = 入口 + 字典序', async () => {
    const html = await renderPane({})
    expect(tabsOf(html)).toHaveLength(Object.keys(MULTI).length)
    expect(pathsOf(html)).toEqual(EXPECTED_TABS)
  })

  it('入口标「入口」、其余标「依赖」，且当前页签的 aria-selected=true（恰好一个）', async () => {
    const html = await renderPane({})
    const tabs = tabsOf(html)
    expect(roleOf(tabs[0])).toBe('入口')
    expect(tabs.slice(1).map(roleOf)).toEqual(['依赖', '依赖'])
    expect(tabs[0]).toContain('aria-selected="true"')
    expect(tabs.filter((t) => t.includes('aria-selected="true"'))).toHaveLength(1)
    // 纯函数与 DOM 标注同源（别在模板里另写一套判据）
    expect(fileRole(ENTRY, ENTRY)).toBe('入口')
    expect(fileRole('helpers.ts', ENTRY)).toBe('依赖')
    expect(orderedTabs({ 'scenario.ts': 'x' }, 'scenario.ts')).toEqual(['scenario.ts'])
  })
})

describe('② 当前页签决定 model-value', () => {
  it('默认停在入口：编辑器内容 = files[entry]', async () => {
    const html = await renderPane({})
    expect(editorText(html)).toBe(MULTI[ENTRY])
  })

  it('页签指向 helpers.ts：编辑器内容换成那份文件（选中的页签也跟着变）', async () => {
    const html = await renderPane({ activePath: 'helpers.ts' })
    expect(editorText(html)).toBe(MULTI['helpers.ts'])
    const tabs = tabsOf(html)
    expect(tabs[1]).toContain('aria-selected="true"')
    expect(tabs[0]).toContain('aria-selected="false"')
  })

  it('activePath 指向不存在的文件 → 回落到入口（不给空白编辑器）', async () => {
    const html = await renderPane({ activePath: 'nope.ts' })
    expect(editorText(html)).toBe(MULTI[ENTRY])
  })
})

describe('③ 编辑非入口文件后运行：事件流 == 把该内容内联进入口', () => {
  /** 入口引用依赖；依赖的导出只有一处（改它 = 改事件里能看到的文本）。 */
  const ENTRY_SRC = `import { label } from './helpers.ts'\n\nexport default async function run(ctx) {\n  ctx.emit({ type: 'note', text: label })\n}\n`
  const HELPERS_V1 = `export const label = 'v1'\n`
  const HELPERS_V2 = `export const label = 'v2'\n`
  /** 「内联」对照：把 helpers 的内容换成入口里的常量，语义等价。 */
  const INLINED_ENTRY = `const label = 'v2'\n\nexport default async function run(ctx) {\n  ctx.emit({ type: 'note', text: label })\n}\n`

  const run = (files: Record<string, string>) =>
    execute({ files, entry: ENTRY, createContext: (emit) => createMockContext(emit, undefined) })

  it('页签编辑走的是「新对象 + 该路径替换」，原始 files 不被就地改写', () => {
    const files = { 'scenario.ts': ENTRY_SRC, 'helpers.ts': HELPERS_V1 }
    const edited = applyFileEdit(files, 'helpers.ts', HELPERS_V2)
    expect(edited).not.toBe(files)
    expect(edited['helpers.ts']).toBe(HELPERS_V2)
    expect(edited['scenario.ts']).toBe(ENTRY_SRC)
    // 原对象的引用没被改：这就是「App 持唯一真源、编辑产生新版本」的语义
    expect(files['helpers.ts']).toBe(HELPERS_V1)
    // 不存在的路径不得凭空建页签
    expect(applyFileEdit(files, 'ghost.ts', 'x')).toBe(files)
  })

  it('编辑后的多文件运行 == 内联进入口运行（逐字节相同的事件流）', async () => {
    const files = { 'scenario.ts': ENTRY_SRC, 'helpers.ts': HELPERS_V1 }
    const edited = applyFileEdit(files, 'helpers.ts', HELPERS_V2)
    const multi = await run(edited)
    const inlined = await run({ 'scenario.ts': INLINED_ENTRY })
    expect(JSON.stringify(multi.events)).toBe(JSON.stringify(inlined.events))
    // 事件里必须看得见 v2：否则上面的「相等」可能只是两边都失败得一样
    const note = multi.events.find((e: Ev) => e.type === 'note')
    expect(String((note as { text?: unknown } | undefined)?.text)).toBe('v2')
    expect(multi.terminatedBy).toBe('completed')
  })
})

describe('④ 重置从 registry 重取；registry 原对象不被编辑改写', () => {
  it('App.vue 的 reset 直接重取 stacks[currentStack].files（不存「编辑前快照」）', () => {
    const app = readFileSync(join(REPO, 'src/App.vue'), 'utf8')
    expect(app).toMatch(/files\.value = structuredClone\(scenario\.value\.stacks\[currentStack\.value\]\.files\)/)
  })

  it('编辑 registry 里那一份 files 也不会被就地改写（applyFileEdit 返回副本）', () => {
    const s = scenarios[0]
    const source = s.stacks[s.defaultStack]
    const before = structuredClone(source.files)
    const edited = applyFileEdit(source.files, source.entry, 'MUTATED')
    expect(edited).not.toBe(source.files)
    expect(edited[source.entry]).toBe('MUTATED')
    expect(source.files).toEqual(before)
  })
})

describe('⑥ 运行态隔离：响应式代理必须先摊平（浏览器实测炸过一次）', () => {
  /** runner 眼里的 worker（同 tests/runtime-multifile.test.ts 的注入点）。 */
  function fakeWorker() {
    return {
      posted: [] as Array<Record<string, unknown>>,
      postMessage(message: unknown) {
        this.posted.push(message as Record<string, unknown>)
      },
      terminate() {},
      onmessage: null,
      onerror: null,
    } satisfies RunnerWorker & { posted: Array<Record<string, unknown>> }
  }

  it('病根：structuredClone(响应式代理) 抛 DataCloneError；摊平后可克隆', () => {
    const proxy = reactive<Record<string, string>>({ 'scenario.ts': 'A', 'helpers.ts': 'B' })
    // 反面判据：直接克隆代理必炸 —— 这就是浏览器里「点运行永远停在 running」的成因
    expect(() => structuredClone(proxy)).toThrow()
    const plain = toPlainFiles(proxy)
    expect(() => structuredClone(plain)).not.toThrow()
    expect(plain).toEqual({ 'scenario.ts': 'A', 'helpers.ts': 'B' })
    // 摊平后是新对象：UI 与投递出去的快照不共享引用
    expect(plain).not.toBe(proxy)
  })

  it('真 runner：投递的是摊平快照，投递后再改编辑态不影响在飞的 run', () => {
    const proxy = reactive<Record<string, string>>({ 'scenario.ts': 'A', 'helpers.ts': 'B' })
    const w = fakeWorker()
    const runner = createRunner(MOCK_TIMEOUT_MS, { boot: () => w })
    void runner.run({ files: toPlainFiles(proxy), entry: 'scenario.ts' }).catch(() => {})
    expect(w.posted).toHaveLength(1)
    // 模拟「运行中继续编辑」：投递出去的快照必须一个字节都不变
    proxy['helpers.ts'] = 'MUTATED'
    expect(w.posted[0].files).toEqual({ 'scenario.ts': 'A', 'helpers.ts': 'B' })
    expect(w.posted[0].entry).toBe('scenario.ts')
    runner.dispose()
  })
})

describe('K12 · ⑦ 代码页签不被压扁（B3）', () => {
  const PANE_VUE = readFileSync(join(REPO, 'src/components/CodePane.vue'), 'utf8')
  // 先剥注释：CSS 注释里没有花括号，会被 `([^{}]+)\{` 吞进选择器文本（实测踩过）
  const style = (/<style scoped>([\s\S]*?)<\/style>/.exec(PANE_VUE)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '')

  /** 选中某选择器的**第一处**声明块（这些类在 scoped 样式里都只出现一次）。 */
  function rule(selector: string): Record<string, string> {
    for (const m of style.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const names = m[1].split(',').map((s) => s.trim())
      if (!names.includes(selector)) continue
      const decl: Record<string, string> = {}
      for (const d of m[2].split(';')) {
        const i = d.indexOf(':')
        if (i < 0) continue
        decl[d.slice(0, i).trim()] = d.slice(i + 1).trim()
      }
      return decl
    }
    throw new Error(`CodePane.vue 的 scoped 样式里没有 ${selector} 规则`)
  }

  it('.code-tabs 不再作为可收缩 flex 子项（收缩根源，不是写死 px 高度）', () => {
    const tabs = rule('.code-tabs')
    const flex = (tabs.flex ?? '').replace(/\s+/g, ' ')
    const none = /^(none|0 0 auto)$/.test(flex) || tabs['flex-shrink'] === '0'
    // 病根：.code-pane 是纵向 flex，.code-tabs 带 overflow-y:hidden → 自动最小尺寸为 0，
    // 于是被 flex:1 的 .code-body 挤到 8px（按钮 scrollHeight=24 / clientHeight=6）。
    expect(
      none,
      `.code-tabs 仍是可收缩 flex 子项（flex=${flex || '未声明'}）→ 纵向 flex 下会被 .code-body 压扁（B3 未修）`,
    ).toBe(true)
  })

  it('既有契约保持：横向滚动不换行 + 文件名 24ch 省略', () => {
    const tabs = rule('.code-tabs')
    expect(tabs['overflow-x'], '页签条不再横向滚动（窄屏会换行吃掉编辑区高度）').toBe('auto')
    expect(tabs['flex-wrap'], '页签条改成折行了（窄屏契约：只滚不换行）').toBe('nowrap')
    expect(rule('.code-tab-name')['max-width'], '文件名省略宽度不再是 24ch').toBe('24ch')
  })
})

describe('⑤ 接线：App.vue 以 files 为真源，运行送 files + entry', () => {
  it('CodePane 收 files/entry，编辑事件回写 files；App 不再有单个 code 字符串', () => {
    const app = readFileSync(join(REPO, 'src/App.vue'), 'utf8')
    expect(app, 'CodePane 没收到 files').toMatch(/:files="files"/)
    expect(app, 'CodePane 没收到 entry').toMatch(/:entry="entry"/)
    expect(app, '没有 update:file 的接线').toMatch(/@update:file="onFileEdit"/)
    expect(app, '编辑没有回写 files').toMatch(/files\.value = applyFileEdit\(files\.value, path, value\)/)
  })

  it('运行时投递 {files, entry}（不是旧的单字符串），且 timeoutMs 注释与 K2 的因子 8 对齐', () => {
    const app = readFileSync(join(REPO, 'src/App.vue'), 'utf8')
    // 必须是摊平后的纯对象：直接传 files.value 会让 runner 的 structuredClone 抛 DataCloneError
    expect(app).toMatch(/runner\.run\([\s\S]{0,240}?\{ files: toPlainFiles\(files\.value\), entry: entry\.value \},/)
    expect(app, 'App.vue 直接把响应式代理交给了 runner（structuredClone 会炸）').not.toMatch(/files: files\.value,/)
    // K2 已把 LIVE_PAGE_TIMEOUT_FACTOR 改成 8；App.vue:63 的旧注释（×4）必须同步，否则注释骗人
    expect(app, 'App.vue 仍写着 timeoutMs × 4（K2 起因子是 8）').not.toMatch(/timeoutMs × 4/)
    expect(app).toMatch(/LIVE_PAGE_TIMEOUT_FACTOR/)
  })
})