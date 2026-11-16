// K2（双栈改造 2/9）：runtime 多文件执行 + 整页超时因子 4 → 8。
//
// 这一组用例钉的是**契约**，不是实现细节：
//   ① 多文件 `require` 正向（`entry` 引 `./helpers.ts` 能取到导出，两种书写后缀都认）；
//   ② 反向（引不存在文件 → `module-not-allowed`，不许放开成任意 require）；
//   ③ 单文件兼容（`{code}` 与 `{files:{'scenario.ts':code}}` 事件流逐字节相等）；
//   ④ 超时因子 = 8（写死断言 + 一条「6 次串行调用装得下」的语义断言）。
//
// 另外几条是这批实现的边界：目录基准、`/index.ts` 兜底、循环依赖的半求值导出、
// 入口才有 `export default`、`modules` 白名单只对裸请求生效、run 投递前的 structuredClone。
import * as lg from '@langchain/langgraph'
import { describe, expect, it } from 'vitest'
import { createFrameworkContext } from '../src/runtime/framework'
import { createMockContext } from '../src/runtime/mock'
import { execute, normalizePath, resolveFileId } from '../src/runtime/core'
import {
  LIVE_PAGE_TIMEOUT_FACTOR,
  MOCK_TIMEOUT_MS,
  createRunner,
  runnerTimeoutMs,
  type RunnerWorker,
} from '../src/runtime/runner'
import type { Ev } from '../src/runtime/schema'
import { scenarios, type Scenario } from '../src/registry'

const LG_MODULES = { '@langchain/langgraph': lg as unknown as Record<string, unknown> }

/** 只跑入口、不开 ctx 的最小页面：`run` 里只 emit 一条 note 把依赖求值结果带出来。 */
const probe = (imports: string) => `${imports}
export default async function run(ctx) {
  ctx.emit({ type: 'note', text: JSON.stringify({
    greet: typeof greet === 'function' ? greet('x') : null,
    add: typeof add === 'function' ? add(1, 2) : null,
  }) })
}
`

/** 事件流规范串：逐字节比较用（对象相等 + 序列化相等，两条都钉）。 */
const serialize = (events: Ev[]) => JSON.stringify(events)

async function runFiles(files: Record<string, string>, entry = 'scenario.ts', modules?: Record<string, unknown>) {
  return execute({
    files,
    entry,
    modules,
    createContext: (emit) => createMockContext(emit, undefined),
  })
}

/** 最后一条 note 的文本（探针页把结果写在它里面）。 */
function lastNote(trace: Awaited<ReturnType<typeof execute>>): string {
  const notes = trace.events.filter((e) => e.type === 'note')
  return String((notes.at(-1) as { text?: unknown } | undefined)?.text ?? '')
}

const HELPERS = `export function greet(name: string): string {
  return 'hello ' + name
}
export function add(a: number, b: number): number {
  return a + b
}
`

describe('① 多文件 require 正向：入口引依赖取到导出', () => {
  it("`import … from './helpers.ts'`（带后缀）→ 取到导出，事件流 completed", async () => {
    const trace = await runFiles({
      'scenario.ts': probe("import { greet, add } from './helpers.ts'"),
      'helpers.ts': HELPERS,
    })
    expect(trace.terminatedBy).toBe('completed')
    expect(JSON.parse(lastNote(trace))).toEqual({ greet: 'hello x', add: 3 })
  })

  it("`import … from './helpers'`（不带后缀，sucrase 原样保留）→ 补 `.ts` 后命中", async () => {
    const trace = await runFiles({
      'scenario.ts': probe("import { greet, add } from './helpers'"),
      'helpers.ts': HELPERS,
    })
    expect(trace.terminatedBy).toBe('completed')
    expect(JSON.parse(lastNote(trace))).toEqual({ greet: 'hello x', add: 3 })
  })

  it('每个文件各过一遍 transpile：依赖里的 interface / 类型标注被剥掉，不报语法错', async () => {
    const trace = await runFiles({
      'scenario.ts': probe("import { greet, add } from './helpers'"),
      'helpers.ts': `interface Raw { name: string }
type Name = Raw['name']
export function greet(name: Name): string {
  const raw: Raw = { name }
  return 'hello ' + raw.name
}
export function add(a: number, b: number): number { return a + b }
`,
    })
    expect(trace.terminatedBy).toBe('completed')
    expect(JSON.parse(lastNote(trace))).toEqual({ greet: 'hello x', add: 3 })
  })
})

describe('② require 解析规则：基准是引用方所在目录，兜底 .ts / /index.ts', () => {
  it('子目录里的文件引 `./b` → 落在**同目录**（不是入口目录）', async () => {
    const trace = await runFiles({
      'scenario.ts': probe("import { greet, add } from './lib/a'"),
      'lib/a.ts': "import { greet, add } from './b'\nexport { greet, add }\n",
      'lib/b.ts': HELPERS,
      // 同名但不同路径：若解析基准错成入口目录，拿到的就是这一份（greet 前缀不同 → 断言会红）
      'b.ts': "export function greet() { return 'WRONG' }\nexport function add() { return -1 }\n",
    })
    expect(trace.terminatedBy).toBe('completed')
    expect(JSON.parse(lastNote(trace))).toEqual({ greet: 'hello x', add: 3 })
  })

  it("`../x` 从子目录回到上一级", async () => {
    const trace = await runFiles({
      'scenario.ts': probe("import { greet, add } from './lib/a'"),
      'lib/a.ts': "import { greet, add } from '../shared'\nexport { greet, add }\n",
      'shared.ts': HELPERS,
    })
    expect(trace.terminatedBy).toBe('completed')
    expect(JSON.parse(lastNote(trace))).toEqual({ greet: 'hello x', add: 3 })
  })

  it('`./sub` 在有 `sub/index.ts` 时命中 index', async () => {
    const trace = await runFiles({
      'scenario.ts': probe("import { greet, add } from './sub'"),
      'sub/index.ts': HELPERS,
    })
    expect(trace.terminatedBy).toBe('completed')
    expect(JSON.parse(lastNote(trace))).toEqual({ greet: 'hello x', add: 3 })
  })

  it('反向：引不存在的文件 → `module-not-allowed:<书写原样>`（不是 TypeError/ENOENT）', async () => {
    const trace = await runFiles({
      'scenario.ts': probe("import { greet } from './nope'"),
    })
    expect(trace.terminatedBy).toBe('error')
    expect(lastNote(trace)).toBe('error: module-not-allowed:./nope')
  })

  it('裸请求只认 modules 白名单：不在表里 → module-not-allowed（不许放开成任意 require）', async () => {
    const denied = await runFiles({ 'scenario.ts': probe("import { greet } from 'left-pad'") })
    expect(denied.terminatedBy).toBe('error')
    expect(lastNote(denied)).toBe('error: module-not-allowed:left-pad')

    const allowed = await execute({
      code: probe("import { greet } from 'left-pad'"),
      modules: { 'left-pad': { greet: (n: string) => `hello ${n}` } },
      createContext: (emit) => createMockContext(emit, undefined),
    })
    expect(allowed.terminatedBy).toBe('completed')
    expect(JSON.parse(lastNote(allowed))).toMatchObject({ greet: 'hello x' })
  })

  it('入口不在 files 里 → module-not-allowed（入口写错也要说清楚是哪个 id）', async () => {
    const trace = await runFiles({ 'a.ts': HELPERS }, 'main.ts')
    expect(trace.terminatedBy).toBe('error')
    expect(lastNote(trace)).toBe('error: module-not-allowed:main.ts')
  })

  it('归一化：`./x/../y` 与 `y` 是同一个 id；越过根的 `..` 原样保留 → 永远匹配不到', () => {
    expect(normalizePath('./lib/../helpers.ts')).toBe('helpers.ts')
    expect(normalizePath('lib//./a.ts')).toBe('lib/a.ts')
    const ids = ['helpers.ts', 'lib/helpers.ts']
    expect(resolveFileId('./lib/../helpers', 'scenario.ts', ids)).toBe('helpers.ts')
    expect(resolveFileId('./helpers', 'lib/a.ts', ids)).toBe('lib/helpers.ts')
    expect(resolveFileId('../helpers', 'lib/a.ts', ids)).toBe('helpers.ts')
    expect(resolveFileId('../secret', 'scenario.ts', ids)).toBeNull()
  })
})

describe('③ 循环依赖：CJS 缓存语义（半求值导出 {}），可预测优先于正确', () => {
  it('a ↔ b 互引：先求值的一方在被回引时拿到空导出，不递归爆栈', async () => {
    const trace = await runFiles({
      'scenario.ts': `import { aName, bAtImportTime } from './a'
import { bName, aAtImportTime } from './b'
export default async function run(ctx) {
  ctx.emit({ type: 'note', text: JSON.stringify({ aName, bName, bAtImportTime, aAtImportTime: String(aAtImportTime) }) })
}
`,
      'a.ts': "import { bName } from './b'\nexport const aName = 'A'\nexport const bAtImportTime = bName\n",
      'b.ts': "import { aName } from './a'\nexport const bName = 'B'\nexport const aAtImportTime = aName\n",
    })
    expect(trace.terminatedBy).toBe('completed')
    // b 在 a 求值途中被加载：此时 a 的 exports 已建但还没有 aName → b 侧看到 undefined。
    // a 反过来引 b 时 b 已求值完 → 拿得到 'B'。这就是 CJS 的半求值语义，形态固定。
    expect(JSON.parse(lastNote(trace))).toEqual({
      aName: 'A',
      bName: 'B',
      bAtImportTime: 'B',
      aAtImportTime: 'undefined',
    })
  })
})

describe('④ `export default` 必须在入口', () => {
  it('依赖有 default、入口只有具名导出 → missing-default-export:run', async () => {
    const trace = await runFiles({
      'scenario.ts': "import { greet } from './helpers'\nexport const onlyNamed = greet('x')\n",
      'helpers.ts': 'export default function () { return 1 }\nexport function greet(n: string) { return n }\n',
    })
    expect(trace.terminatedBy).toBe('error')
    expect(lastNote(trace)).toBe('error: missing-default-export:run')
  })

  it('入口有 default 就行（依赖有没有 default 无所谓）', async () => {
    const trace = await runFiles({
      'scenario.ts': "import { greet } from './helpers'\nexport default async function run(ctx) { ctx.emit({ type: 'note', text: greet('ok') }) }\n",
      'helpers.ts': 'export function greet(n: string) { return n }\n',
    })
    expect(trace.terminatedBy).toBe('completed')
    expect(lastNote(trace)).toBe('ok')
  })
})

describe('⑤ 单文件兼容路径：`{code}` ≡ `{files:{[DEFAULT_ENTRY]:code}, entry}`', () => {
  it('同一次 run 的事件流逐字节相等（对象相等 + JSON 相等）', async () => {
    const code = `export default async function run(ctx) {
  ctx.emit({ type: 'step', name: 'one' })
  ctx.expect(true, 'never-fails')
}`
    const viaCode = await execute({ code, createContext: (emit) => createMockContext(emit, undefined) })
    const viaFiles = await runFiles({ 'scenario.ts': code })
    expect(viaFiles.events).toEqual(viaCode.events)
    expect(serialize(viaFiles.events)).toBe(serialize(viaCode.events))
    expect(viaFiles.terminatedBy).toBe(viaCode.terminatedBy)
  })

  it('20 页全量：`{code: s.code}` 与「栈的 files + entry」事件流逐字节相等', async () => {
    // 这条是「兼容路径真的等价」的强证据：内容取自真仓 20 页，不是构造样例。
    // runScenario（tests/helpers.ts）走的是多文件侧，所以这里两态各跑一遍直接比。
    const traces: string[] = []
    for (const s of scenarios) {
      const stack = s.stacks[s.defaultStack]
      const framework = s.runtime === 'framework'
      const ctxOf = (scenario: Scenario) => (emit: (e: Ev) => void) =>
        framework ? createFrameworkContext(emit, scenario.fixtures.ok) : createMockContext(emit, scenario.fixtures.ok)
      const viaCode = await execute({
        code: s.code,
        createContext: ctxOf(s),
        modules: framework ? LG_MODULES : {},
      })
      const viaFiles = await execute({
        files: stack.files,
        entry: stack.entry,
        createContext: ctxOf(s),
        modules: framework ? LG_MODULES : {},
      })
      expect(serialize(viaFiles.events), `页面 ${s.id} 的两条路径事件流不一致`).toBe(serialize(viaCode.events))
      traces.push(serialize(viaFiles.events))
    }
    expect(traces).toHaveLength(scenarios.length)
    expect(scenarios.length).toBe(20)
  })
})

describe('⑥ 整页超时因子 = 8（写死断言，不是注释）', () => {
  it('LIVE_PAGE_TIMEOUT_FACTOR 是 8；30s × 8 = 240s（原值 4 → 120s）', () => {
    expect(LIVE_PAGE_TIMEOUT_FACTOR).toBe(8)
    expect(runnerTimeoutMs({ provider: 'live', timeoutMs: 30_000 })).toBe(240_000)
    expect(runnerTimeoutMs({ provider: 'live', timeoutMs: 1_000 })).toBe(8_000)
  })

  it('语义：最长页 6 次串行调用（6 × 30s = 180s）必须装得下（因子 4 的 120s 装不下）', () => {
    const LONGEST_PAGE_SERIAL_CALLS = 6
    const perCall = 30_000
    expect(LONGEST_PAGE_SERIAL_CALLS * perCall).toBe(180_000)
    expect(LONGEST_PAGE_SERIAL_CALLS * perCall).toBeLessThan(perCall * LIVE_PAGE_TIMEOUT_FACTOR)
    // 反证：旧因子 4 会被这最长的一页撞穿（这条会随因子回退而红）
    expect(LONGEST_PAGE_SERIAL_CALLS * perCall).toBeGreaterThan(perCall * 4)
    expect(perCall * 4).toBe(120_000)
  })

  it('mock 档不受影响：仍恒 5s（老行为、快照与门 2b 的基准）', () => {
    expect(MOCK_TIMEOUT_MS).toBe(5_000)
    expect(runnerTimeoutMs({ provider: 'mock', timeoutMs: 30_000 })).toBe(5_000)
  })
})

describe('⑦ runner 透传 files：投递前 structuredClone（运行中编辑不影响在飞的 run）', () => {
  function fakeWorker() {
    return {
      posted: [] as Array<Record<string, unknown>>,
      terminated: 0,
      postMessage(message: unknown) {
        this.posted.push(message as Record<string, unknown>)
      },
      terminate() {
        this.terminated += 1
      },
      onmessage: null,
      onerror: null,
    } satisfies RunnerWorker & { posted: Array<Record<string, unknown>>; terminated: number }
  }

  it('多文件：投递的是 files + entry（不带 code），且是投递时刻的快照', () => {
    const w = fakeWorker()
    const runner = createRunner(MOCK_TIMEOUT_MS, { boot: () => w })
    const files: Record<string, string> = { 'scenario.ts': 'export default async () => {}', 'helpers.ts': 'export const a = 1' }
    void runner.run({ files, entry: 'scenario.ts' }, 'page-id', 'ok', true).catch(() => {})
    // 投递已发生（run 内同步 postMessage）；此刻改调用方手里的对象
    expect(w.posted).toHaveLength(1)
    files['scenario.ts'] = 'MUTATED'
    delete files['helpers.ts']

    const msg = w.posted[0]
    expect(msg.code).toBeUndefined()
    expect(msg.entry).toBe('scenario.ts')
    expect(msg.runId).toBe(1)
    expect(msg.fixtureKey).toBe('page-id')
    expect(msg.tone).toBe('ok')
    expect(msg.files).toEqual({ 'scenario.ts': 'export default async () => {}', 'helpers.ts': 'export const a = 1' })
    runner.dispose()
  })

  it('单文件：投递的仍是 code 字段（老调用方式零改动）', () => {
    const w = fakeWorker()
    const runner = createRunner(MOCK_TIMEOUT_MS, { boot: () => w })
    void runner.run('export default async () => {}').catch(() => {})
    const msg = w.posted[0]
    expect(msg.code).toBe('export default async () => {}')
    expect(msg.files).toBeUndefined()
    expect(msg.entry).toBeUndefined()
    runner.dispose()
  })
})