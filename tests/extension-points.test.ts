// 扩展点预留的守卫（`docs/extension-points.md` §4 的五条）：
// 这 12 块是**注释 + 类型声明**，没有实现、没有调用点，编译器不会因为它们写错而红 ——
// 所以必须有测试主动核对，否则「预留的插入点」必然腐化成一段没人改得动的死注释。
//
// 五条判据（每条都拿 docs 与源码做交叉核对，不是自查自证）：
//   ① docs 矩阵恰好 12 行，id 集合 == 12 个固定 id（多一个少一个都红，写错字母也红）；
//   ② 每个 id 在**对应**的 extension-points.ts 里出现且只出现一次（`@extension-point <id>`）；
//   ③ 4 个文件**零 import**（`^\s*import\b` 零命中）—— 任何 import 都可能被打进产物或引入新依赖；
//   ④ 没有任何 `src/**` 的 .ts 引用它们，且非 import 的提及只允许是 `scenario.ts` 里的 `//` 注释；
//   ⑤ docs 表「接口」列的名字必须在该文件里真的声明了（`export interface` / `export type`）。
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = resolve(import.meta.dirname, '..')
const DOC = join(REPO, 'docs/extension-points.md')
const PAGES = ['base/memory', 'quality/guardrails'] as const
const STACKS = ['langgraph', 'ai-sdk'] as const

/** 12 个固定 id —— 与 docs 矩阵双向核对，任一侧写错都红。 */
const EXPECTED_IDS = PAGES.flatMap((p) => STACKS.flatMap((s) => [1, 2, 3].map((n) => `EP-${p.split('/')[1]}-${s}-${n}`)))

/** 页 + 栈 → 该栈的扩展点声明文件（仓内相对路径）。 */
const epFile = (page: string, stack: string) => `src/scenarios/${page}/stacks/${stack}/extension-points.ts`

interface Row {
  id: string
  page: string
  stack: string
  /** docs「接口」列里的第一个标识符（`StateStore<S>` → `StateStore`） */
  iface: string
}

/** 解析 docs §1 的矩阵表：首格是 `` `EP-…` `` 的行才算数据行。 */
function readMatrix(): Row[] {
  const text = readFileSync(DOC, 'utf8')
  const rows: Row[] = []
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) continue
    const cells = line.split('|').map((c) => c.trim())
    // cells = ['', 格1, 格2, …, 格7, ''] —— 首格必须是 `EP-` 开头的反引号 id
    const first = cells[1] ?? ''
    if (!/^`EP-/.test(first)) continue
    const id = first.replaceAll('`', '')
    const iface = (cells[5] ?? '').match(/[A-Za-z][A-Za-z0-9_]*/)?.[0] ?? ''
    rows.push({ id, page: cells[2] ?? '', stack: cells[3] ?? '', iface })
  }
  return rows
}

const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8')

/** 递归收集 `src/**` 下的 .ts（不含 .vue —— 这 4 个文件只可能被 TS 引用）。 */
function walkTs(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(REPO, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`
    if (e.isDirectory()) walkTs(rel, out)
    else if (e.name.endsWith('.ts')) out.push(rel)
  }
  return out
}

describe('扩展点预留 · ① docs 矩阵是唯一真源：恰好 12 行、id 集合固定', () => {
  it('矩阵数据行 == 12，且 id 集合与 12 个固定 id 逐个相等', () => {
    const rows = readMatrix()
    expect(rows, `docs 矩阵的数据行（首格 \`EP-…\`）数量`).toHaveLength(12)
    expect(new Set(rows.map((r) => r.id)), 'matrix 里的 id 有重复').toHaveLength(12)
    expect(rows.map((r) => r.id).sort()).toEqual([...EXPECTED_IDS].sort())
  })

  it('每行的页 / 栈都在允许集合里，且与 id 里的页 / 栈一致（错位即红）', () => {
    for (const r of readMatrix()) {
      expect(PAGES, `${r.id}: 页列不在允许集合`).toContain(r.page)
      expect(STACKS, `${r.id}: 栈列不在允许集合`).toContain(r.stack)
      expect(r.id, `${r.id}: id 里的页/栈与列不一致（${r.page}/${r.stack}）`).toContain(
        `EP-${r.page.split('/')[1]}-${r.stack}-`,
      )
    }
  })
})

describe('扩展点预留 · ② 每个 id 在对应文件里出现且只出现一次', () => {
  const rows = readMatrix()

  for (const r of rows) {
    it(`${r.id} → ${epFile(r.page, r.stack)}`, () => {
      const file = epFile(r.page, r.stack)
      expect(existsSync(join(REPO, file)), `${file} 不在盘上`).toBe(true)
      const hits = read(file).split('\n').filter((l) => l.includes(`@extension-point ${r.id}`))
      expect(hits, `${file} 里 @extension-point ${r.id} 的命中行数`).toHaveLength(1)
    })
  }

  it('文件里不许有「表外」的 @extension-point 块（多写一个 id = 没登记的块）', () => {
    for (const page of PAGES) {
      for (const stack of STACKS) {
        const file = epFile(page, stack)
        const ids = [...read(file).matchAll(/@extension-point\s+(EP-[A-Za-z0-9-]+)/g)].map((m) => m[1])
        const expected = EXPECTED_IDS.filter((id) => id.startsWith(`EP-${page.split('/')[1]}-${stack}-`))
        expect(ids, `${file}: @extension-point 块集合`).toEqual(expect.arrayContaining(expected))
        expect(ids, `${file}: 出现了表外的 @extension-point id`).toHaveLength(expected.length)
      }
    }
  })
})

describe('扩展点预留 · ③ 4 个文件零 import', () => {
  for (const page of PAGES) {
    for (const stack of STACKS) {
      it(`${epFile(page, stack)} 里 \`^\\s*import\\b\` 零命中`, () => {
        const src = read(epFile(page, stack))
        const hits = src.split('\n').flatMap((l, i) => (/^\s*import\b/.test(l) ? [`${i + 1}: ${l}`] : []))
        expect(hits, `${epFile(page, stack)} 出现 import（任何 import 都可能进产物/新依赖）`).toEqual([])
      })
    }
  }
})

describe('扩展点预留 · ④ 没有任何 src/** 模块引用这 4 个文件', () => {
  it('src/** 的 .ts 里零 import，且提及只允许是 scenario.ts 的 // 注释', () => {
    const eps = new Set(PAGES.flatMap((p) => STACKS.map((s) => epFile(p, s))))
    // 三种引用形态都要抓：`from '<…>extension-points'`、裸副作用 `import '<…>extension-points'`、
    // 动态 `import('<…>extension-points')` / `require('<…>extension-points')`。
    const IMPORTISH =
      /(?:from\s+['"][^'"]*extension-points['"]|import\s+['"][^'"]*extension-points['"]|import\s*\(\s*['"][^'"]*extension-points|require\s*\(\s*['"][^'"]*extension-points)/
    const bad: string[] = []
    const nonComment: string[] = []
    for (const file of walkTs('src')) {
      if (eps.has(file)) continue
      read(file).split('\n').forEach((line, i) => {
        if (IMPORTISH.test(line)) bad.push(`${file}:${i + 1}: ${line.trim()}`)
        if (line.includes('extension-points') && !line.trim().startsWith('//')) nonComment.push(`${file}:${i + 1}: ${line.trim()}`)
      })
    }
    expect(bad, `这 4 个文件被 import 了（必须保持零运行时影响）：\n${bad.join('\n')}`).toEqual([])
    expect(nonComment, `非注释行提到了 extension-points（只允许 scenario.ts 的注释）：\n${nonComment.join('\n')}`).toEqual([])
  })
})

describe('扩展点预留 · ⑤ docs 表「接口」列的名字必须真的被声明', () => {
  for (const r of readMatrix()) {
    it(`${r.id} 的 ${r.iface} 在 ${epFile(r.page, r.stack)} 里有 export interface / export type`, () => {
      expect(r.iface, `${r.id}: 「接口」列没写接口名`).not.toBe('')
      const src = read(epFile(r.page, r.stack))
      const declared = new RegExp(`export\\s+(?:interface|type)\\s+${r.iface}\\b`).test(src)
      expect(declared, `${epFile(r.page, r.stack)} 里找不到 export interface/type ${r.iface}`).toBe(true)
    })
  }
})