// 与 worker 完全同构的运行入口：手写页用 mock ctx，框架页额外注入 langgraph。
import * as lg from '@langchain/langgraph'
import * as ai from 'ai'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execute } from '../src/runtime/core'
import { createFrameworkContext } from '../src/runtime/framework'
import { createMockContext } from '../src/runtime/mock'
import type { Ev } from '../src/runtime/schema'
import type { Scenario, StackId } from '../src/registry'

// 双栈（K7 起）：模块注入与 ctx 形态由**栈**决定，不由页决定。
//   · langgraph 栈：框架 ctx（提供 node()：节点进入发 step、换节点发 handoff）+ langgraph 裸模块；
//   · ai-sdk 栈：mock ctx（没有 node()，页面不该用）+ `ai` 裸模块（页面的模型调用走 generateText）。
// 这张表是「栈 → 运行能力」的唯一真源：浏览器侧按栈选 worker 的那一格还没落地（见卡片 follow-up），
// 但测试面必须先真跑两栈，否则双栈只是两份文本。
const STACK_MODULES: Record<StackId, Record<string, unknown>> = {
  langgraph: { '@langchain/langgraph': lg as unknown as Record<string, unknown> },
  'ai-sdk': { ai: ai as unknown as Record<string, unknown> },
}
/**
 * 这一栈要不要框架 ctx（提供 `node()` + 非 strict 的 `expect`）？
 * 判据是**入口文件的位置**，不是栈 id 也不是页级 `runtime`：
 *   · 迁移过的页（K7 起）把入口放在 `stacks/<stack>/scenario.ts` —— 其中 langgraph 栈是图定义，需要 `node()`；
 *   · 还没迁移的页（K8 之前）两栈仍是同一份页根 `scenario.ts` 投影，入口路径就是这个文件名，
 *     ctx 形态继续由页级 `runtime` 决定（与迁移前逐字节一致）。
 */
const usesFrameworkCtx = (stackId: StackId, entry: string, pageRuntime: Scenario['runtime']) =>
  entry.startsWith('stacks/') ? stackId === 'langgraph' : pageRuntime === 'framework'

/**
 * 页根的**业务核心**源码（两栈共用那一份，也就是磁盘门 `runPageFixture` 读的文件）。
 * 单文件执行面（live 档、门脚本的单文件通道）只认它：栈入口是多文件 + 裸模块，
 * 走 `execute({ code })` 一定 module-not-allowed —— 那是通道限制，不是页面坏了。
 */
export function coreSource(s: Scenario): string {
  return s.stacks[s.defaultStack].files['scenario.ts'] ?? s.code
}

export function runScenario(
  s: Scenario,
  tone: 'ok' | 'fail' | 'failSilent' = 'ok',
  extra: { now?: number; seed?: number; runId?: number; stack?: StackId } = {},
) {
  const fixture = s.fixtures[tone]
  const stackId = extra.stack ?? s.defaultStack
  // 走**多文件**形态（K2 起的执行契约）：栈的 `files` + `entry` 原样交给 execute。
  const stack = s.stacks[stackId]
  const framework = usesFrameworkCtx(stackId, stack.entry, s.runtime)
  const { stack: _stack, ...rest } = extra
  return execute({
    files: stack.files,
    entry: stack.entry,
    createContext: framework
      ? (emit) => createFrameworkContext(emit, fixture)
      : (emit) => createMockContext(emit, fixture),
    modules: STACK_MODULES[stackId],
    ...rest,
  })
}

/**
 * 包装一个 createContext：返回的 ctx 里的 `llm` 换成「先把调用点真正收到的 prompt 记进 captured，
 * 再交给原实现」。用途是把 `llm.call.promptHash` 钉到**调用点实参**上 ——
 * 只测哈希函数的话，`promptHash(prompt.slice(0, 10))` 这种调用点变异照样全绿。
 *
 * ctx 里没有 `llm`（或者不是函数）时原样返回，不做任何代理 —— 包装不改变被测语义。
 */
export function createCapturingContext(
  createContext: (emit: (e: Ev) => void) => Record<string, unknown>,
  captured: string[],
): (emit: (e: Ev) => void) => Record<string, unknown> {
  return (emit) => {
    const ctx = createContext(emit)
    const llm = ctx.llm
    if (typeof llm !== 'function') return ctx
    const original = llm as (prompt: string) => Promise<unknown>
    return {
      ...ctx,
      llm: async (prompt: string) => {
        // 记的是**实参**，不是任何加工后的形态：调用点做了 slice/trim/拼接，这里立刻看得出来。
        captured.push(prompt)
        return original(prompt)
      },
    }
  }
}

/**
 * 与 runScenario 同构（同 code / 同 fixture / 框架页同 LG_MODULES / 同 execute），
 * 额外返回 `prompts`：llm 调用点收到的 prompt，按 emit 顺序，与实际 `llm.call` 一一对应。
 */
export async function runScenarioCapturing(
  s: Scenario,
  tone: 'ok' | 'fail' | 'failSilent' = 'ok',
  stackId: StackId = s.defaultStack,
): Promise<{ trace: Awaited<ReturnType<typeof execute>>; prompts: string[] }> {
  const prompts: string[] = []
  const fixture = s.fixtures[tone]
  const stack = s.stacks[stackId]
  const framework = usesFrameworkCtx(stackId, stack.entry, s.runtime)
  const base = framework
    ? (emit: (e: Ev) => void) => createFrameworkContext(emit, fixture)
    : (emit: (e: Ev) => void) => createMockContext(emit, fixture)
  // 与 runScenario 同形：走栈的 files + entry（多文件形态），不读投影出来的 `s.code`。
  const trace = await execute({
    files: stack.files,
    entry: stack.entry,
    createContext: createCapturingContext(base, prompts),
    modules: STACK_MODULES[stackId],
  })
  return { trace, prompts }
}

/**
 * 副本仓库（tests/silent-branch / multi-tone / flake-pair 里那种「真仓 + 一页」的临时目录）里
 * 新增的页必须**真的注册**进 `src/registry.ts`。
 *
 * 为什么：门 6 的分母双向闭合（G4）——`src/scenarios` 下有 doc.md、`src/registry.ts` 里没有，
 * 就是 `page.unregistered` 红。副本所以也要补一条**合法可编译**的 registry 条目（raw imports +
 * fixtures 引用），而不是靠「门看不到这一页」蒙混过去。
 *
 * 写的是文本而不是构造对象：门 6 的 `readRegistryPageIds` 就是从这段文本里取 `id: '...'`。
 * 副本不会被构建，但条目照真条目的形状写，读的人不必猜这一页为什么长这样。
 * 双栈（K1）后顶层 `code` 是 `stacks[defaultStack].files[entry]` 的投影，所以副本条目同样走
 * `singleFileStacks()`（副本的 registry.ts 是真仓的拷贝，这个函数在，形状就与真条目一致）。
 */
export function registerCopyPage(
  repoRoot: string,
  opts: { id: string; dirRel: string; title: string; failExport: string; okExport?: string },
): void {
  const path = join(repoRoot, 'src/registry.ts')
  const text = readFileSync(path, 'utf8')
  const alias = opts.id.replace(/[^a-zA-Z0-9]/g, '_')
  const imports = [
    `import ${alias}Code from './${opts.dirRel}/scenario.ts?raw'`,
    `import ${alias}Doc from './${opts.dirRel}/doc.md?raw'`,
    `import { ${opts.failExport} as ${alias}Fail${
      opts.okExport && opts.okExport !== opts.failExport ? `, ${opts.okExport} as ${alias}Ok` : ''
    } } from './${opts.dirRel}/fixtures'`,
  ].join('\n')

  const entry = [
    '  {',
    `    id: '${opts.id}',`,
    `    title: '${opts.title}',`,
    "    section: '组合与进阶',",
    `    ...singleFileStacks(${alias}Code),`,
    `    doc: ${alias}Doc,`,
    "    runtime: 'hand-written',",
    // 副本页只供门 6 的分母与 fail 档使用；没有单独的 ok 桩时 ok 位沿用同一份，别让副本编译不过。
    `    fixtures: { ok: ${alias}${opts.okExport && opts.okExport !== opts.failExport ? 'Ok' : 'Fail'}, fail: ${alias}Fail },`,
    '  },',
  ].join('\n')

  const iface = text.indexOf('export interface Scenario')
  if (iface < 0) throw new Error('副本 registry.ts 里找不到 export interface Scenario，无法插入 import')
  const withImports = `${text.slice(0, iface)}${imports}\n${text.slice(iface)}`
  // 下标必须在**插完 import 之后**的文本上取：先算下标再插 import 会把数组结尾切到条目中间。
  const arrayEnd = withImports.lastIndexOf('\n]')
  if (arrayEnd < 0) throw new Error('副本 registry.ts 里找不到 scenarios 数组结尾，无法插入条目')
  const inserted = `${withImports.slice(0, arrayEnd)}\n${entry}${withImports.slice(arrayEnd)}`
  writeFileSync(path, inserted)
}
