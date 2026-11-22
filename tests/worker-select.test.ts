// 本卡（T2/S）：worker 由**运行中的那一次**（选中栈 + 该栈入口 + 页 runtime）决定，判据只有 registry 一处。
//
// 为什么要有这个文件：
//   · 已迁移的页（K7/K8 共 20 页）页级 `runtime` 仍是 'hand-written'（页根核心不带框架依赖），
//     所以「按页选 worker」会把 langgraph 栈送进手写 worker —— 那里没有 `node()`，图跑不起来；
//   · 判据一旦有两份（App.vue 一份、tests/helpers.ts 一份），测试面与浏览器面就分家了，
//     症状是「测试全绿、页面跑不动」，只能靠人去逐字比对两份源码。所以这里同时钉判据、钉单一真源、钉接线。
//
// 缺口登记表（显式，不静默放过）：已迁移的页在 ai-sdk 栈上 import 了裸模块 `ai`，
// 而手写 worker（src/runtime/worker.ts）原本不注任何裸模块 —— 这条缺口已由 `t_2087eb61`
// （PM 裁定 A 档：手写宿主**按需**注入 `ai`）修掉，所以 KNOWN_GAPS 现在是空的。
// 表留着不是摆设：补上模块、或多出别的缺口，都必须回来改这张表，不让它静默漂移。
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { scenarios, usesFrameworkCtx, type Scenario, type StackId } from '../src/registry'

const REPO = join(import.meta.dirname, '..')
const STACKS: StackId[] = ['langgraph', 'ai-sdk']

/** 迁移判据（与 registry 的两条装配助手同义）：入口在 `stacks/` 下 = 这页已经拆成真双栈。 */
const migrated = (s: Scenario) => s.stacks[s.defaultStack].entry.startsWith('stacks/')
const MIGRATED = scenarios.filter(migrated)
const REST = scenarios.filter((s) => !migrated(s))

/** 裸模块 specifier：`from 'x'` 里不以 `.` 开头的那些（相对 import 由 execute 的 files 解析）。 */
const BARE_IMPORT = /from\s+['"]([^'"]+)['"]/g

function bareModules(files: Record<string, string>): string[] {
  const found = new Set<string>()
  for (const text of Object.values(files)) {
    for (const m of text.matchAll(BARE_IMPORT)) {
      if (!m[1].startsWith('.')) found.add(m[1])
    }
  }
  return [...found].sort()
}

/**
 * 两个宿主的模块表：**解析自两个宿主源文件（静态，不是手写副本）**。
 * framework 来自 src/runtime/worker-framework.ts，hand 来自 src/runtime/worker.ts；
 * 抽的是各自 `execute({ …, modules: { '<specifier>': … } })` 里对象字面量的键。
 * 没有 `modules:` 键 = 该宿主是空表（[]），但「文件读不到 / 读空 / 括号不闭合」不算空表，
 * 由下面那条分母断言判红，免得解析失效被当成「什么都不提供」而假绿。
 */
const WORKER_SRC: Record<'framework' | 'hand', string> = {
  framework: 'src/runtime/worker-framework.ts',
  hand: 'src/runtime/worker.ts',
}

const workerSrc = (which: 'framework' | 'hand') => readFileSync(join(REPO, WORKER_SRC[which]), 'utf8')

/** 去掉整行的 // 与块注释行：注释里也会出现 `modules: { … }` 字样，不能当代码读。 */
const stripComments = (src: string) =>
  src
    .split('\n')
    .filter((line) => {
      const t = line.trim()
      return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*')
    })
    .join('\n')

/**
 * 从 `open` 处的 `{` 起做花括号配平，返回配平到的 `}` 下标（-1 = 不闭合）。
 * 不用非贪婪正则截到第一个 `}`：模块值是表达式，里面可能出现 `{}` / 泛型实参（`as Record<string, …>`）。
 */
function matchBrace(code: string, open: number): number {
  let depth = 0
  let quote: string | null = null
  for (let i = open; i < code.length; i += 1) {
    const ch = code[i]
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/**
 * 从源码里取出 `modules:` 那个对象字面量的**体**。两种宿主写法都要认，且不写死模块名：
 *   1. 内联字面量：`execute({ …, modules: { 'a': … } })`
 *   2. 提成常量：`execute({ …, modules: MODULES })` + 同文件 `const MODULES = { … }`
 * 返回 null = 源码里根本没有 `modules:` 键；`modules: IDENT` 却找不到同名常量声明时同样返回 null，
 * 由调用方的分母断言判红（骨架变了要说出来，不许静默当成空表 → 缺口集假绿）。
 */
function modulesBody(src: string): string | null {
  const code = stripComments(src)
  const at = /modules:\s*(\{|[A-Za-z_$][\w$]*)/.exec(code)
  if (!at) return null
  // `{` = 字面量紧跟在冒号后；否则是标识符引用 → 回同文件找它的 `const IDENT = {`（跳过类型标注）
  const decl =
    at[1] === '{'
      ? at
      : new RegExp(`(?:const|let|var)\\s+${at[1]}\\s*(?::[^=;]*)?=\\s*\\{`).exec(code)
  if (!decl) return null
  const open = decl.index + decl[0].length - 1
  const close = matchBrace(code, open)
  return close < 0 ? null : code.slice(open + 1, close)
}

/**
 * 对象字面量的顶层键。带引号键（`'@langchain/langgraph':`）与裸标识符键（`ai:`）都认 ——
 * 宿主把模块表提成 `const MODULES = { ai: … }` 之后，键就不再带引号了。
 * 按顶层逗号切段、每段只取第一个键，值里出现的 `:`（类型标注、三元）不会被当成键。
 */
function objectKeys(body: string): string[] {
  const keys: string[] = []
  let depth = 0
  let quote: string | null = null
  let seg = ''
  const takeKey = () => {
    const s = seg.trim()
    seg = ''
    if (s === '' || s.startsWith('...') || s.startsWith('[')) return // 展开 / 计算键不是字面量键
    const m = /^(?:'([^']*)'|"([^"]*)"|([A-Za-z_$][\w$]*))\s*(?::|$)/.exec(s)
    const key = m?.[1] ?? m?.[2] ?? m?.[3]
    if (key) keys.push(key)
  }
  for (const ch of body) {
    if (quote) {
      seg += ch
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      seg += ch
      continue
    }
    if ('{[('.includes(ch)) depth += 1
    else if ('}])'.includes(ch)) depth -= 1
    if (ch === ',' && depth === 0) {
      takeKey()
      continue
    }
    seg += ch
  }
  takeKey()
  return [...new Set(keys)].sort()
}

/** `modules:` 表的键集（不写死白名单：并行卡往任一宿主加模块，这里自动跟上）。 */
function parseModuleKeys(src: string): string[] {
  const body = modulesBody(src)
  return body === null ? [] : objectKeys(body)
}

function workerModules(): Record<'framework' | 'hand', string[]> {
  return {
    framework: parseModuleKeys(workerSrc('framework')),
    hand: parseModuleKeys(workerSrc('hand')),
  }
}

/**
 * 宿主源文件里 `import` 的裸包（`import type` 不算：类型运行时不存在）。
 * 用来做**数据驱动**的反向不变量：import 了就必须进 `modules:` 表 —— 否则白付字节、
 * 或者表被漏写（`modules: IDENT` 的骨架变化、删了一行），静态解析器读到的表与源码不一致。
 * 不写死任何模块名：新加/删模块不用改这里。
 */
function hostBareImports(src: string): string[] {
  const found = new Set<string>()
  for (const line of src.split('\n')) {
    const code = line.trim()
    if (!code.startsWith('import')) continue
    if (/^import\s+type\b/.test(code)) continue
    const m = /from\s+['"]([^'"]+)['"]/.exec(code)
    if (m && !m[1].startsWith('.')) found.add(m[1])
  }
  return [...found].sort()
}

/**
 * 已知缺口：需要但该次运行落到的 worker 没有提供的裸模块。
 * 曾经有 10 条（已迁移页的 ai-sdk 栈 import `ai`，而它走的是手写 worker）——`t_2087eb61`
 * 让手写宿主按需注入 `ai` 之后归零。表可以空，断言不许放宽：缺口集仍要逐条等于它。
 */
const KNOWN_GAPS: string[] = []

describe('判据真值表：usesFrameworkCtx(栈, 入口, 页 runtime)', () => {
  it('分母：20 页全部进真值表，迁移页 ≥10（否则下面的分支等于没测）', () => {
    expect(scenarios.length, '页数漂了：本卡的真值表按 20 页写').toBe(20)
    expect(MIGRATED.length, '迁移页分母为 0：入口在 stacks/ 下的页一页都没识别出来').toBeGreaterThanOrEqual(10)
    expect(MIGRATED.length + REST.length, '迁移桶 + 未迁移桶不等于总页数：两桶划分漏了页').toBe(scenarios.length)
  })

  it('已迁移页：langgraph 栈要框架 ctx（true），ai-sdk 栈不要（false）', () => {
    expect(MIGRATED.length, '迁移页分母为 0，这条断言空转').toBeGreaterThanOrEqual(10)
    for (const s of MIGRATED) {
      for (const stackId of STACKS) {
        const stack = s.stacks[stackId]
        const actual = usesFrameworkCtx(stackId, stack.entry, s.runtime)
        if (stackId === 'langgraph') {
          expect(actual, `${s.id}/langgraph: 入口在 stacks/ 下却没要框架 ctx（页面拿不到 node()）`).toBe(true)
        } else {
          expect(actual, `${s.id}/ai-sdk: 入口在 stacks/ 下却要框架 ctx（ai-sdk 栈不该背 langgraph）`).toBe(false)
        }
      }
    }
  })

  it('未迁移页判据（常驻夹具，不依赖仓库里还剩几页未迁移）', () => {
    // 2026-11-22：K8 把 20 页全迁完后 REST 归零，原先「取样真实未迁移页」的两条断言会空转
    // （`未迁移页分母为 0` 在合并树上直接报红）。判据本身仍要有人守 → 直接喂构造入口，
    // 过渡态一支永远有覆盖，与仓库当前剩几页无关。
    const SYNTHETIC: Array<{ stackId: StackId; entry: string; runtime: Scenario['runtime']; wantsFrameworkCtx: boolean }> = [
      // 未迁移页 · 手写：按页 runtime 判 → 两栈都不要框架 ctx
      { stackId: 'langgraph', entry: 'main.ts', runtime: 'hand-written', wantsFrameworkCtx: false },
      { stackId: 'ai-sdk', entry: 'main.ts', runtime: 'hand-written', wantsFrameworkCtx: false },
      // 未迁移页 · 框架：按页 runtime 判 → 两栈都要框架 ctx
      { stackId: 'langgraph', entry: 'main.ts', runtime: 'framework', wantsFrameworkCtx: true },
      { stackId: 'ai-sdk', entry: 'main.ts', runtime: 'framework', wantsFrameworkCtx: true },
      // 迁移页：入口在 stacks/ 下 → 只看栈；页 runtime 不再参与
      { stackId: 'langgraph', entry: 'stacks/langgraph/index.ts', runtime: 'hand-written', wantsFrameworkCtx: true },
      { stackId: 'ai-sdk', entry: 'stacks/ai-sdk/index.ts', runtime: 'framework', wantsFrameworkCtx: false },
    ]
    for (const f of SYNTHETIC) {
      const actual = usesFrameworkCtx(f.stackId, f.entry, f.runtime)
      expect(
        actual,
        `${f.stackId} / ${f.entry} / 页 runtime=${f.runtime}: 判据与「入口在 stacks/ 下看栈、否则看页 runtime」不一致`,
      ).toBe(f.wantsFrameworkCtx)
    }
    // 终态也要显式钉住：出现未迁移页必须回来补真实取样
    expect(REST.map((s) => s.id), '仓库里出现了未迁移页：真值表要补回未迁移分支的真实取样').toEqual([])
    // 页级 runtime 的分布也钉住：全仓 3 页 framework（编排/监督者/持久运行）、其余 17 页手写。
    expect(
      scenarios.filter((s) => s.runtime === 'framework').length,
      "全仓 runtime==='framework' 的页不再是 3 页",
    ).toBe(3)
  })

  it('默认栈 ai-sdk 的迁移页（≥10 页）：一次都不加载框架 ctx', () => {
    expect(MIGRATED.length, '迁移页分母为 0，这条断言空转').toBeGreaterThanOrEqual(10)
    for (const s of MIGRATED) {
      const stack = s.stacks[s.defaultStack]
      expect(s.defaultStack, `${s.id}: 迁移页的默认栈不再是 ai-sdk（本卡验收口径按 ai-sdk 写）`).toBe('ai-sdk')
      expect(
        usesFrameworkCtx(s.defaultStack, stack.entry, s.runtime),
        `${s.id}: 默认栈 ai-sdk 加载了框架 ctx —— 首屏会背 langgraph`,
      ).toBe(false)
    }
  })
})

describe('单一真源：判据只在 src/registry.ts 定义一次', () => {
  const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8')
  /** `const usesFrameworkCtx` / `function usesFrameworkCtx` 形态的定义。 */
  const DEF = /(?:const|function)\s+usesFrameworkCtx\b/g
  const countDefs = (src: string) => (src.match(DEF) ?? []).length

  it('registry.ts 里恰好一处定义，App.vue 与 tests/helpers.ts 里 0 处（都从 registry 导入）', () => {
    expect(countDefs(read('src/registry.ts')), 'src/registry.ts 里找不到 usesFrameworkCtx 的定义（单一真源没了）').toBe(1)
    for (const rel of ['src/App.vue', 'tests/helpers.ts']) {
      const src = read(rel)
      expect(countDefs(src), `${rel}: 又写了一份 usesFrameworkCtx 定义（两份判据迟早漂移）`).toBe(0)
      expect(src.includes('usesFrameworkCtx'), `${rel}: 没有用 usesFrameworkCtx（判据没接线）`).toBe(true)
      expect(src, `${rel}: usesFrameworkCtx 不是从 registry 导入的`).toMatch(/from '\.{1,2}\/?[^']*registry'/)
    }
  })

  it('全仓没有第二份等价判据（`startsWith` + 三元的入口判据只在 registry.ts）', () => {
    // 判据表达式 = 「入口是否在 stacks/ 下」的三元选择；单纯用入口前缀做**迁移统计**
    // （gate3-lite / registry-stacks 里的 filter）不是判据，不该被这条误伤。
    const JUDGE = /startsWith\('stacks\/'\)\s*\?/
    const files = ['src', 'tests'].flatMap((dir) =>
      readdirSync(join(REPO, dir), { recursive: true })
        .map(String)
        .filter((f) => f.endsWith('.ts') || f.endsWith('.vue'))
        .map((f) => `${dir}/${f}`),
    )
    // 非空转的分母：这两个目录里确实有 .ts/.vue 被扫到
    expect(files.length, 'src/ 与 tests/ 下一个源文件都没扫到，这条断言空转').toBeGreaterThan(50)

    const hits: string[] = []
    for (const rel of files) {
      if (rel === 'src/registry.ts') continue
      readFileSync(join(REPO, rel), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const code = line.trim()
          // 注释不是判据：跳过 //、块注释的 * 起始行
          if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return
          if (JUDGE.test(code)) hits.push(`${rel}:${i + 1}: ${code}`)
        })
    }
    expect(hits, 'registry.ts 之外又出现了「入口位置 → 框架 ctx」的判据（单一真源被复制了）').toEqual([])

    // 反向对照：同一个探针在 registry.ts 里必须命中 —— 否则上面那条「0 处」可能只是探针写错了。
    const inRegistry = read('src/registry.ts')
      .split('\n')
      .filter((line) => JUDGE.test(line.trim()))
    expect(inRegistry.length, '探针在 registry.ts 里也命中不了：上面「全仓 0 处」的绿是假的').toBe(1)
  })
})

describe('App.vue 接线：runner.run 的第 4 个实参就是这条判据', () => {
  const APP = readFileSync(join(REPO, 'src/App.vue'), 'utf8')

  /** 取出某个调用括号内的顶层实参（按顶层逗号切，忽略 (){}[] 内的逗号与注释行）。 */
  function callArgs(src: string, openParen: number): string[] {
    const args: string[] = []
    let depth = 0
    let cur = ''
    for (const ch of src.slice(openParen + 1)) {
      if (ch === ')' && depth === 0) break
      if ('({['.includes(ch)) depth += 1
      else if (')}]'.includes(ch)) depth -= 1
      if (ch === ',' && depth === 0) {
        args.push(cur)
        cur = ''
        continue
      }
      cur += ch
    }
    args.push(cur)
    return args
      .map((a) =>
        a
          .split('\n')
          .filter((l) => !l.trim().startsWith('//'))
          .join('\n')
          .trim(),
      )
      .filter((a) => a !== '')
  }

  it('第 4 个实参 = usesFrameworkCtx(currentStack.value, entry.value, scenario.value.runtime)', () => {
    const open = APP.indexOf('runner.run(')
    expect(open >= 0, 'App.vue 里找不到 runner.run( —— 接线判据失配').toBe(true)
    const args = callArgs(APP, APP.indexOf('(', open))
    expect(args.length, `runner.run 的实参变成了 ${args.length} 个（应当是 files/tone/… 共 4 个）`).toBe(4)
    expect(
      args[3],
      'worker 选择不再按「选中栈 + 入口 + 页 runtime」判（第 4 个实参不是 usesFrameworkCtx(...)）',
    ).toBe('usesFrameworkCtx(currentStack.value, entry.value, scenario.value.runtime)')
  })

  it("不再按页级 runtime 选 worker（旧的 `scenario.value.runtime === 'framework'` 已删除）", () => {
    expect(
      APP.includes("scenario.value.runtime === 'framework'"),
      'App.vue 仍在按页级 runtime 选 worker：迁移页的 langgraph 栈会被送进手写 worker',
    ).toBe(false)
  })
})

describe('worker 模块覆盖矩阵（缺口显式登记）', () => {
  it('分母：两个宿主源文件读得到且非空；框架表解析出 langgraph；手写表只认 ai（langgraph 仍不在表里）；宿主 import 的裸包都进了表', () => {
    const frameworkSrc = workerSrc('framework')
    const handSrc = workerSrc('hand')
    expect(frameworkSrc.length, `${WORKER_SRC.framework}: 读不到或读空了（解析失效，不许当成空表放过）`).toBeGreaterThan(0)
    expect(handSrc.length, `${WORKER_SRC.hand}: 读不到或读空了（解析失效，不许当成空表放过）`).toBeGreaterThan(0)

    const mods = workerModules()
    expect(
      mods.framework.length,
      `${WORKER_SRC.framework}: modules: 里一个键都解析不出来（探针失效，或框架宿主真的不注模块了）`,
    ).toBeGreaterThanOrEqual(1)
    expect(mods.framework, `${WORKER_SRC.framework}: modules: 里没有 @langchain/langgraph`).toContain(
      '@langchain/langgraph',
    )

    // 手写宿主的边界（`t_2087eb61`，PM 裁定 A 档）：只允许 `ai`，且必须解析得出来。
    // 解析成空表 = 解析器没跟上新骨架（`...(ai ? { modules: { ai } } : {})`），缺口集会假绿。
    expect(mods.hand, `${WORKER_SRC.hand}: modules: 里没有 ai（按需注入的边界没了）`).toContain('ai')
    expect(mods.hand, `${WORKER_SRC.hand}: 手写宿主注了 @langchain/langgraph —— 白名单被放开了`).not.toContain(
      '@langchain/langgraph',
    )

    // 成对对照：若表为空，源码里必须**确实没写** modules:，而不是解析器漏看。
    if (mods.hand.length === 0) {
      expect(
        handSrc.includes('modules:'),
        `${WORKER_SRC.hand}: 源码里有 modules: 却解析成空表 —— 解析器漏了，缺口集会假绿`,
      ).toBe(false)
    }

    // 反向不变量（数据驱动，不写死模块名）：宿主 import 的裸包必须都在这张表里。
    // 这条是「解析器真的读到了表」的最小证据 —— 表为空 / 少一行时缺口矩阵可能毫无变化
    // （需要该包的栈不一定落到这个宿主），只有拿源码的 import 逐条对表才能立刻发现。
    for (const which of ['framework', 'hand'] as const) {
      const imported = hostBareImports(workerSrc(which))
      expect(
        imported.filter((m) => !mods[which].includes(m)),
        `${WORKER_SRC[which]}: 这些裸包 import 了却没进 modules: 表 —— 解析器读到的表与源码不一致（或表漏项）`,
      ).toEqual([])
    }
  })

  it('扫描非空转：迁移页的 langgraph 栈要 @langchain/langgraph，ai-sdk 栈要 ai', () => {
    expect(MIGRATED.length, '迁移页分母为 0，这条断言空转').toBeGreaterThanOrEqual(10)
    for (const s of MIGRATED) {
      const lg = bareModules(s.stacks.langgraph.files)
      const sdk = bareModules(s.stacks['ai-sdk'].files)
      expect(lg, `${s.id}/langgraph: 扫不出 @langchain/langgraph（模块扫描失效，矩阵会假绿）`).toContain(
        '@langchain/langgraph',
      )
      expect(sdk, `${s.id}/ai-sdk: 扫不出 ai（模块扫描失效，矩阵会假绿）`).toContain('ai')
    }
  })

  it('每页每栈：需要的裸模块 ⊆ 该次运行落到的 worker 模块表，缺口集恰好等于 KNOWN_GAPS', () => {
    // 分母不空转：扫的是全部 20 页 × 2 栈，其中迁移页 ≥10 页（它们是唯一需要 `ai` 的一组）。
    expect(scenarios.length, '页数漂了：本卡的覆盖矩阵按 20 页写').toBe(20)
    expect(MIGRATED.length, '已迁移页为 0：需要 ai 的那一组一页都没扫到，缺口矩阵空转').toBeGreaterThanOrEqual(10)
    // 模块表解析自两个宿主源文件（静态，不是手写副本）：`t_2087eb61` 把 `ai` 按需注进手写宿主后，
    // hand 表从 [] 变成 ['ai']、缺口集从 10 条归零。谁再改宿主的表，这里解析出的 key 集就变，
    // 下面的缺口集随之变红、逼人回来改 KNOWN_GAPS —— 这正是它存在的意义。
    const mods = workerModules()
    const actual: string[] = []
    for (const s of scenarios) {
      for (const stackId of STACKS) {
        const stack = s.stacks[stackId]
        const needs = bareModules(stack.files)
        const framework = usesFrameworkCtx(stackId, stack.entry, s.runtime)
        const provided = mods[framework ? 'framework' : 'hand']
        for (const mod of needs) {
          if (!provided.includes(mod)) actual.push(`${s.id}/${stackId}:${mod}`)
        }
      }
    }
    expect(
      [...actual].sort(),
      '实际缺口与 KNOWN_GAPS 不一致：补上了模块就删掉表里的条目，多出别的缺口先查清该不该由这张卡修',
    ).toEqual([...KNOWN_GAPS].sort())
  })
})