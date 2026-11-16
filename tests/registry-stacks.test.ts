// 双栈契约（K1）：registry 的 `stacks` / `defaultStack` / `datasets` + 顶层 `code` 的投影等式，
// 以及 doc.md 的 `stacks` 行与 registry 的栈集合一致。
//
// 为什么这些断言必须存在：
//   · `registry.ts` 是 K2/K3/K4/K7/K8 的**共同上游**，形状一旦漂移（少一个栈、defaultStack 指到不存在的栈、
//     顶层 code 与 stacks 分家），下游每张卡都要改两遍，而且症状会落在别人的门下（页面显示错代码、
//     doc 与代码对不上），不是落在 registry 上。
//   · 顶层 `code` 是投影而非独立真源：这里逐字节比对，就是为了让「有人顺手写了一行 code: 字面量」
//     当场变红，而不是等到快照/门 2b 出现莫名其妙的差异。
//   · 门 6 的 front-matter 是**闭集**（`TOP_KEYS`）：doc.md 多一个键就 20 页全红。所以 stacks 进闭集
//     这件事本身也要有断言 —— 删掉那一行，这里红。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseFrontMatter, parseVocab, verifyDoc } from '../scripts/verify-docs.mjs'
import { scenarios, type StackId } from '../src/registry'

const REPO = resolve(import.meta.dirname, '..')
const STACK_IDS: StackId[] = ['langgraph', 'ai-sdk']

describe('registry 双栈契约', () => {
  it(`每页 stacks 恰好两个键 = ${STACK_IDS.join(' / ')}`, () => {
    for (const s of scenarios) {
      expect(Object.keys(s.stacks).sort(), `${s.id}: stacks 的键集漂了`).toEqual([...STACK_IDS].sort())
    }
  })

  it('每页 defaultStack ∈ stacks 键集', () => {
    for (const s of scenarios) {
      expect(Object.keys(s.stacks), `${s.id}: defaultStack='${s.defaultStack}' 不在 stacks 的键集里`).toContain(s.defaultStack)
    }
  })

  it('每个栈的 entry 都在自己的 files 里，且入口源码非空', () => {
    for (const s of scenarios) {
      for (const stackId of STACK_IDS) {
        const stack = s.stacks[stackId]
        // 缺栈时先记一条可读的失败再跳过：直接往下取 .files 会抛 TypeError，红得看不出原因。
        if (!stack) {
          expect(stack, `${s.id}: 缺栈 ${stackId}`).toBeDefined()
          continue
        }
        expect(Object.keys(stack.files), `${s.id}/${stackId}: entry='${stack.entry}' 不在 files 里`).toContain(stack.entry)
        expect(typeof stack.files[stack.entry], `${s.id}/${stackId}: 入口 ${stack.entry} 的源码不是字符串`).toBe('string')
        expect(stack.files[stack.entry].length, `${s.id}/${stackId}: 入口 ${stack.entry} 是空文件`).toBeGreaterThan(0)
      }
    }
  })

  // 投影等式：顶层 code === stacks[defaultStack].files[entry]，逐字节。
  // 「逐字节」不是修辞：code 与 files 里那份必须是同一个字符串，任何 trim / 拼接 / 换行归一都会红。
  it('顶层 code 逐字节等于 stacks[defaultStack].files[entry]', () => {
    for (const s of scenarios) {
      const stack = s.stacks[s.defaultStack]
      if (!stack) {
        expect(stack, `${s.id}: defaultStack='${s.defaultStack}' 取不到栈`).toBeDefined()
        continue
      }
      expect(s.code === stack.files[stack.entry], `${s.id}: code 与 stacks[${s.defaultStack}].files['${stack.entry}'] 分家了（谁手写了第二份？）`).toBe(true)
    }
  })

  // 双栈的真实性（K7 起，替换 K1 的「两栈同源」过渡态断言）：
  //   · **迁移过的页**（入口在 `stacks/` 下）：两栈入口必须不同（同一份 = 假双栈），
  //     但每个栈都带着同一份页根 `scenario.ts`（业务核心只写一份，防两栈文案漂移）；
  //   · **还没迁移的页**（K8 之前）仍是 K1 过渡态：两栈同一份页根投影。
  it('迁移判据：入口在 stacks/ 下 = 已拆双栈；未迁移的页仍是同一份投影', () => {
    const migrated = scenarios.filter((s) => s.stacks[s.defaultStack].entry.startsWith('stacks/'))
    expect(migrated.length, '迁移过的页一页都没有：这条断言的分母为 0').toBeGreaterThan(0)
    for (const s of scenarios) {
      const lg = s.stacks.langgraph
      const sdk = s.stacks['ai-sdk']
      const isMigrated = s.stacks[s.defaultStack].entry.startsWith('stacks/')
      if (!isMigrated) {
        // 过渡态：两栈同一份原文（K8 落地后这一支自然消失）
        expect(sdk.files[sdk.entry], `${s.id}: 未迁移的页两栈必须同源（否则是半迁移）`).toBe(lg.files[lg.entry])
        continue
      }
      expect(sdk.entry, `${s.id}: 两栈入口不能是同一个文件（同一份 = 假双栈）`).not.toBe(lg.entry)
      expect(sdk.files[sdk.entry], `${s.id}: ai-sdk 栈的入口与 langgraph 栈逐字节相同（假双栈）`).not.toBe(lg.files[lg.entry])
      // 业务核心：两栈共用同一份页根 `scenario.ts`
      expect(sdk.files['scenario.ts'], `${s.id}: 两栈的页根核心必须逐字节同一份`).toBe(lg.files['scenario.ts'])
    }
  })

  // registry 指向的每个栈文件都必须真的在盘上（改名/搬家后 registry 不会静默指向不存在的源码）。
  it('每个栈的每个 files 键在磁盘上都存在（按页目录 resolve）', () => {
    const roots = readdirSync(join(REPO, 'src/scenarios'), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('/doc.md'))
      .map((f) => f.replace(/\/doc\.md$/, ''))
    for (const s of scenarios) {
      const pageDir = roots.find((d) => d.endsWith(`/${s.id}`))
      expect(pageDir, `${s.id}: 在 src/scenarios 下找不到页目录`).toBeTruthy()
      for (const [stackId, stack] of Object.entries(s.stacks)) {
        for (const rel of Object.keys(stack.files)) {
          expect(existsSync(join(REPO, 'src/scenarios', String(pageDir), rel)), `${s.id}/${stackId}: ${rel} 不在盘上`).toBe(true)
        }
      }
    }
  })

  it('datasets：缺省或「去重后的非空字符串数组」', () => {
    for (const s of scenarios) {
      if (s.datasets === undefined) continue
      expect(Array.isArray(s.datasets), `${s.id}: datasets 不是数组`).toBe(true)
      expect(s.datasets.every((d) => typeof d === 'string' && d.trim() !== ''), `${s.id}: datasets 里有空值/非字符串`).toBe(true)
      expect(new Set(s.datasets).size, `${s.id}: datasets 有重复项`).toBe(s.datasets.length)
    }
  })
})

describe('doc.md 的 stacks 行（页级资产，栈无关）', () => {
  // 分母来自 registry：不是「扫了几个文件」，是「registry 的每一页都带了这一行」。
  it(`每页 doc.md 的 stacks 行 = 本页 registry 的栈键集（共 ${scenarios.length} 页）`, () => {
    for (const s of scenarios) {
      const { data, error } = parseFrontMatter(s.doc)
      expect(error, `${s.id}: doc.md front-matter 解析失败`).toBeNull()
      expect(data?.stacks, `${s.id}: doc.md 缺 stacks 行（或写法不是行内数组）`).toEqual(Object.keys(s.stacks))
    }
  })
})

describe('门 6 的 front-matter 闭集认 stacks', () => {
  const CATALOG = readFileSync(join(REPO, 'docs/pattern-catalog.md'), 'utf8')
  const { vocab } = parseVocab(CATALOG)

  // 一份最小合法 doc.md，只差被测量字段：stacks 在闭集里 → 无违规；不在 → schema.unknown。
  const doc = (stacksLine: string) => `---
title: 契约测试页
${stacksLine}verified: null
fails_when: [hidden_branch_dependency]
fail_kind: mechanism
injected_globals: []
cost:
  unit: char-ratio
  measured: false
  range: [3.4, 5.9]
  source: mock-fixtures
sources:
  - url: https://example.com/a
    kind: official
    assert: ["x"]
tools: []
---
正文
`

  it('stacks: [langgraph, ai-sdk] 被接受（无 schema.unknown）', () => {
    const r = verifyDoc({ text: doc('stacks: [langgraph, ai-sdk]\n'), vocab, now: null })
    expect(r.violations.map((v: { code: string }) => v.code)).toEqual([])
  })

  // 反向对照：证明上面那条不是「任何字段都放行」的假绿。
  it('反向对照：没进闭集的键仍判 schema.unknown', () => {
    const r = verifyDoc({ text: doc('stacksx: [langgraph]\n'), vocab, now: null })
    expect(r.violations.map((v: { code: string }) => v.code)).toContain('schema.unknown')
  })

  // 删掉 TOP_KEYS 里的 'stacks' → 20 页 doc.md 全红（门 6 是 pnpm verify 的一段）。
  // 这里直接读脚本里的闭集，红时报的是「闭集里没有 stacks」，而不是 20 条无关的 schema.unknown。
  it("scripts/verify-docs.mjs 的 TOP_KEYS 含 'stacks'", () => {
    const src = readFileSync(join(REPO, 'scripts/verify-docs.mjs'), 'utf8')
    const block = src.match(/const TOP_KEYS = \[([\s\S]*?)\n\]/)
    expect(block, 'scripts/verify-docs.mjs 里找不到 TOP_KEYS 字面量（改结构了？同步改这条断言）').not.toBeNull()
    const keys = (block as RegExpMatchArray)[1]
      .split('\n')
      .map((l) => l.replace(/\/\/.*$/, '').trim())
      .filter((l) => l !== '')
    expect(keys, "TOP_KEYS 里没有 'stacks'：doc.md 的 stacks 行会让门 6 对 20 页全判 schema.unknown").toContain("'stacks',")
  })
})