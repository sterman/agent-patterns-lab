// 门 6 · batch-1 验收合同：把「这一批页面能证明自己会坏」的承诺钉成自动化用例。
// 四条各自的守点：
//   A. 三处绑定与计数守恒 —— 表里写了几个标签，门就必须跑几条、并且每条都能在页面真的找到档；
//      计数是 A7 的硬底线：声明了没跑 = 假绿。
//   B. 页 1 的变异见证 —— 内容质量门那行删掉，红必须落在 silent 档的标签上；
//      这是「门真的在看代码」的唯一证据（不删代码就能绿的检查，等于没检查）。
//   C. 页 5 的双档 —— A11 首个真实用例：一页两标签各绑一档，改绑成同一档必红；
//      证明「专项档」不是摆设。
//   D. U10 —— fixtures.ts 里不许有死规格（expect）：没人执行的自述会被当成证据来源，
//      期望值只能跟着断言走。
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
// scripts/lib/ts-runtime.mjs 没有 .d.mts（本卡只许新增这一个测试文件，不补声明）：
// 关掉这一行的模块类型解析，运行时行为与门脚本自用的加载器完全一致。
// @ts-expect-error 未声明类型的手写 .mjs 加载器
import { createTsLoader } from '../scripts/lib/ts-runtime.mjs'

const REPO = resolve(import.meta.dirname, '..')
const GATE = join(REPO, 'scripts/verify-docs.mjs')
const SCENARIOS_ROOT = join(REPO, 'src/scenarios')
const MAP_PATH = join(REPO, 'src/registry/fail-fixtures.json')
const NOW = '2026-11-08'

// 真表：多处断言以它为基线（计数、绑定、双档）。读盘解析，不 copy 一份常量 ——
// 复制一份表就等于给「表改了测试不知道」留后门。
const REAL_MAP = JSON.parse(readFileSync(MAP_PATH, 'utf8'))

const tmpDirs: string[] = []
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

const runGate = (dir: string, args: string[] = []) =>
  spawnSync(process.execPath, [join(dir, 'scripts/verify-docs.mjs'), '--now', NOW, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  })

/** 违规行（门只用 `✗` 标记违规，notice 不带它）。断言定位信息时只看这些行。 */
const violationLines = (stdout: string) => stdout.split('\n').filter((l) => l.includes('✗'))

/** 递归列出目录下所有指定文件名的绝对路径。 */
const walkFiles = (dir: string, name: string, out: string[] = []): string[] => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walkFiles(p, name, out)
    else if (e.name === name) out.push(p)
  }
  return out
}

/** 页 id → 场景目录。页 id 的唯一定义就是目录名（与门脚本同一条规则）。 */
const pageDirs = () => {
  const m = new Map<string, string>()
  for (const doc of walkFiles(SCENARIOS_ROOT, 'doc.md')) m.set(basename(dirname(doc)), dirname(doc))
  return m
}

/**
 * 临时副本要软链到一份**真的** node_modules：worktree 里 `REPO/node_modules` 本身是指向主树的
 * 软链，直接软它进副本会得到「软链套软链 + 相对解析」，门的 sucrase 解析会飘。
 * 按真实包解析结果取 node_modules 根，主树与 worktree 都对（与 tests/silent-branch.test.ts 同一做法）。
 */
const MODULES_ROOT = (() => {
  const entry = createRequire(join(REPO, 'package.json')).resolve('sucrase')
  return entry.slice(0, entry.indexOf('node_modules') + 'node_modules'.length)
})()

/** 复制一份可跑的仓库副本：脚本/文档/页面都是原物，唯一的差别由用例自己注入。 */
const copyRepo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate6-batch1-'))
  tmpDirs.push(dir)
  for (const p of ['scripts', 'docs', 'src', 'package.json']) cpSync(join(REPO, p), join(dir, p), { recursive: true })
  symlinkSync(MODULES_ROOT, join(dir, 'node_modules'), 'dir')
  return dir
}

/** doc.md front-matter 里的 fail_kind：单值或 `[a, b]`，行尾注释先剥掉。 */
const docFailKinds = (docPath: string): string[] => {
  const m = readFileSync(docPath, 'utf8').match(/^fail_kind:[ \t]*(.+)$/m)
  if (!m) return []
  const raw = m[1].replace(/\s+#.*$/, '').trim()
  return raw.startsWith('[')
    ? raw
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean)
    : [raw]
}

describe('门 6 · batch-1：三处绑定与计数守恒', () => {
  it('真表全量表：8 页 / 11 标签，计数与表自身一致（改页或改标签必须改这条）', () => {
    const r = runGate(REPO)
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout, '全绿输出里不该有违规标记').not.toContain('✗')

    // 分子分母都从真表自己算：遍历 pages.*.tags 计数，不偷看门的内部状态。
    const pages = REAL_MAP.pages ?? {}
    const pageCount = Object.keys(pages).length
    const tagCount = Object.values(pages).reduce<number>((n, p: any) => n + Object.keys(p?.tags ?? {}).length, 0)

    expect(r.stdout, '页数必须等于表里的页数').toContain(`门 6：${pageCount} 页`)
    expect(r.stdout, '每个标签都要真的跑过：fixtures 分子 == 分母 == 标签总数').toContain(`fixtures=${tagCount}/${tagCount}`)

    // 钉死本次形状：页/标签增删的人会被迫读到这里，而不是让计数静默漂移。
    expect(pageCount, '合并后的页数（batch-1 三页 + A13 三页，与既有两页）').toBe(8)
    expect(tagCount, '合并后的标签总数（batch-1 7 + A13 6 - 交集页 1 重绑 + 1 = 11）').toBe(11)
  })

  it('每个标签的档名都能在该页 fixtures.ts 里找到同名导出（表里写了档、页面没有 = 红）', () => {
    const dirs = pageDirs()
    // 用门自己的 TS 加载器读真 fixtures.ts：正则会猜错注释里的档名，加载器拿到的是真导出。
    const load = createTsLoader()
    for (const [pageId, page] of Object.entries<any>(REAL_MAP.pages)) {
      const dir = dirs.get(pageId)
      expect(dir, `表里的页 ${pageId} 必须在 src/scenarios 下有目录`).toBeTruthy()
      const exports = load(join(dir!, 'fixtures.ts'))
      for (const [tag, entry] of Object.entries<any>(page.tags ?? {})) {
        expect(typeof entry.fixture, `${pageId}.${tag} 的 fixture 档名`).toBe('string')
        expect(entry.fixture in exports, `${pageId}.${tag} 绑的 ${entry.fixture} 档在 fixtures.ts 里没有导出`).toBe(true)
      }
    }
  })

  it('新增三页（routing / parallelization / evaluator-optimizer）的 doc fail_kind 与表里绑定一致', () => {
    const dirs = pageDirs()
    const newPages = ['routing', 'parallelization', 'evaluator-optimizer']
    for (const pageId of newPages) {
      const docKinds = docFailKinds(join(dirs.get(pageId)!, 'doc.md'))
      expect(docKinds.length, `${pageId} 的 doc 必须声明 fail_kind`).toBeGreaterThan(0)
      const tags = REAL_MAP.pages[pageId]?.tags ?? {}
      const tableKinds = new Set<string>()
      for (const [tag, entry] of Object.entries<any>(tags)) {
        // 正向：表里每个标签的 fail_kind 必须落在 doc 声明的集合里（表不许自造形态）。
        expect(docKinds, `${pageId}.${tag} 的 fail_kind 不在 doc 声明里`).toContain(entry.fail_kind)
        tableKinds.add(entry.fail_kind)
      }
      // 反向对称覆盖：doc 声明的每种形态都至少有一个标签在验它（声明了没人验 = 空承诺）。
      for (const kind of docKinds) {
        expect(tableKinds, `${pageId} 的 ${kind} 形态没有任何标签绑定`).toContain(kind)
      }
    }
  })
})

describe('门 6 · 页 1 变异见证：删掉 scenario.ts:18 → 红在 silent 档', () => {
  it('删掉内容质量门那一行 → EXIT=1，红只落在 silent 标签上（mechanism 标签不跟着红）', () => {
    const dir = copyRepo()
    const file = join(dir, 'src/scenarios/base/prompt-chaining/scenario.ts')
    const lines = readFileSync(file, 'utf8').split('\n')
    // 先确认删的是对的那一行：删错行也会红，但红的原因就不是我们要证的了。
    expect(lines[17], '场景第 18 行应该是内容质量门（quality-gate:chapters-drift）').toContain('quality-gate:chapters-drift')
    lines.splice(17, 1)
    writeFileSync(file, lines.join('\n'))

    const r = runGate(dir)
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout, '证据缺失必须报 fixture.no-evidence，不是笼统的失败').toContain('[fixture.no-evidence]')
    expect(r.stdout, '红要指出丢的是哪条证据').toContain('quality-gate:chapters-drift')
    expect(r.stdout, '红要定位到具体标签').toContain('pages.prompt-chaining.tags.no_checkpoint_between_steps')

    // 变异只打掉 silent 档：mechanism 档的结构校验还在，它不该被牵连 ——
    // 牵连了就说明这条用例证明不了「哪一行在守哪个档」。
    const bad = violationLines(r.stdout)
    expect(bad.length, `变异应该只留下 1 条违规：\n${r.stdout}`).toBe(1)
    for (const l of bad) expect(l, 'mechanism 标签 no_schema_retry 不该出现在违规行里').not.toContain('no_schema_retry')
  })

  it('同一副本把那行写回原位 → EXIT=0、fixtures=7/7（红是那一行造成的，不是副本本身）', () => {
    const dir = copyRepo()
    const file = join(dir, 'src/scenarios/base/prompt-chaining/scenario.ts')
    const original = readFileSync(file, 'utf8')
    const lines = original.split('\n')
    const line = lines[17]
    expect(line, '第 18 行应该是内容质量门').toContain('quality-gate:chapters-drift')

    // 删了再写回：证明 it 里的红可逆，且恢复后的文本与原件逐字节相同。
    lines.splice(17, 1)
    writeFileSync(file, lines.join('\n'))
    lines.splice(17, 0, line)
    writeFileSync(file, lines.join('\n'))
    expect(readFileSync(file, 'utf8'), '恢复后必须与原件逐字节一致').toBe(original)

    const r = runGate(dir)
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('fixtures=11/11')
    expect(r.stdout, '恢复后不该有任何违规').not.toContain('✗')
  })
})

describe('门 6 · 页 5 双档（A11 首个真实用例）', () => {
  it('两个标签各绑一档 → 该页 fixtures=2/2 绿，且两档不共用', () => {
    const r = runGate(REPO, ['--file', 'src/scenarios/base/evaluator-optimizer/doc.md'])
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('fixtures=2/2')
    expect(r.stdout).not.toContain('✗')

    const tags = REAL_MAP.pages['evaluator-optimizer'].tags
    expect(Object.keys(tags).sort(), '双档页必须恰好两个标签').toEqual(['no_termination_condition', 'same_source_judge_no_signal'])
    // 一个标签一条档：silent 要 completed，mechanism 要 ≠completed，共用一条 trace 物理上满足不了两边。
    expect(tags.same_source_judge_no_signal.fixture, 'silent 标签绑专项档').toBe('failSilent')
    expect(tags.no_termination_condition.fixture, 'mechanism 标签绑通用 fail').toBe('fail')
    expect(new Set(Object.values<any>(tags).map((t) => t.fixture)).size, '两档不许共用一个档名').toBe(2)
  })

  it('把 mechanism 标签改绑 failSilent → 红，且定位到该标签（trace 是 completed，满足不了 ≠completed）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate6-batch1-map-'))
    tmpDirs.push(dir)
    const map = JSON.parse(JSON.stringify(REAL_MAP))
    map.pages['evaluator-optimizer'].tags.no_termination_condition.fixture = 'failSilent'
    const mapFile = join(dir, 'fail-map.json')
    writeFileSync(mapFile, JSON.stringify(map))

    // 走与 CI 同一条 CLI（--fail-map 只是测试注入面，A8）：红是门的判定，不是本测试的推论。
    const r = runGate(REPO, ['--fail-map', mapFile])
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain('[fixture.no-evidence]')
    const bad = violationLines(r.stdout)
    expect(bad.length, `改绑后必须留下违规行：\n${r.stdout}`).toBeGreaterThan(0)
    expect(
      bad.some((l) => l.includes('pages.evaluator-optimizer.tags.no_termination_condition')),
      `违规行要定位到被改绑的标签：\n${r.stdout}`,
    ).toBe(true)
    // 同页另一个标签不受影响：改绑只该打掉被改的那一条。
    for (const l of bad) expect(l).not.toContain('same_source_judge_no_signal')
  })
})

describe('U10 · fixtures.ts 里不许有死规格（expect）', () => {
  it('所有 fixtures.ts 与 registry.ts 都没有 expect 字段/Expect 接口（死规格会被误当成证据源）', () => {
    const files = walkFiles(SCENARIOS_ROOT, 'fixtures.ts')
    expect(files.length, '一条 fixtures.ts 都没扫到 = 空扫描假绿').toBeGreaterThan(0)

    // 两个模式分别抓「声明了期望值」和「expectOk 这种自证约定」。
    const DEAD_SPEC = /\bexpect\s*:/
    const DEAD_SPEC_OK = /\bexpectOk\b/
    const offenders = files.filter((f) => {
      const src = readFileSync(f, 'utf8')
      return DEAD_SPEC.test(src) || DEAD_SPEC_OK.test(src)
    })
    expect(offenders.map((f) => relative(REPO, f)), '这些 fixtures.ts 写了死规格（expect / expectOk）').toEqual([])

    const registry = readFileSync(join(REPO, 'src/registry.ts'), 'utf8')
    expect(registry.match(DEAD_SPEC), 'src/registry.ts 不许有 expect 字段').toBeNull()
    expect(/\binterface\s+Expect\b/.test(registry), 'src/registry.ts 不许有 Expect 接口').toBe(false)
  })
})