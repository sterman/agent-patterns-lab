// 双栈改造 4/9（K4）：状态面板三段 + 输出迁入 + 技术栈选择器。判据分组如下，每组都对应一处能被改坏的实现：
//   ① 六区域集合：src/**/*.vue 的 data-region 恰好 6 处，取值仍是六区域（第 7 个区域一出现就红）；
//   ② 三段顺序与段标题：message data / state 记忆行为 / 输出，顺序固定、区域标题是「状态面板」；
//   ③ 输出段的 testid 仍在面板内：event-log / cost-ratio / error-banner 的位置都在第三段之后；
//   ④ 选择器：App.vue 的 #stack 块（不是区域）、AppShell 的 .shell-stack 位置、stackPanel 纯函数、接线；
//   ⑤ 代码列只剩编辑器：App.vue 的 #code 块里没有 RunPane（它归 MessagePane 第三段）。
//
// 风格照 tests/visual-regions.test.ts / tests/twin-view.test.ts：读源码 + createSSRApp + renderToString 真渲染，
// 本仓没有 jsdom / @vue/test-utils。所有失败信息都写清「哪条实现被改坏」。
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { scenarios, type Scenario, type StackId } from '../src/registry'
import { costBreakdown } from '../src/runtime/cost'
import type { Ev, Msg } from '../src/runtime/schema'
import { filesForStack, resolveStackOnSwitch, stackIdsOf, stackLabel, STACK_LABELS } from '../src/ui/stackPanel'
import AppShell from '../src/components/AppShell.vue'
import MessagePane from '../src/components/MessagePane.vue'
import { runScenario } from './helpers'

// src/env.d.ts 把 *.vue 声明成 `unknown`（只给 tsc 一个占位），SSR 用例里要真当组件渲染，
// 所以在这里显式收窄成 Component —— 与 ui-shell / twin-view / visual-regions 同一处理。
const Shell = AppShell as unknown as Component
const Msg = MessagePane as unknown as Component

const REPO = resolve(import.meta.dirname, '..')
const SRC = join(REPO, 'src')
const APP_VUE = readFileSync(join(SRC, 'App.vue'), 'utf8')
const MSG_VUE = readFileSync(join(SRC, 'components/MessagePane.vue'), 'utf8')
const SHELL_VUE = readFileSync(join(SRC, 'components/AppShell.vue'), 'utf8')

/** 六个区域（K4 起 msg → state：右栏是「状态面板」，不只是 message 数组）。 */
const REGIONS = ['header', 'tree', 'doc', 'code', 'chat', 'state'] as const

/** 子串出现次数（分母护栏全靠它：数不出来就等于没断言）。 */
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

function ssr(comp: Component, props: Record<string, unknown>, slots?: Record<string, () => unknown>): Promise<string> {
  return renderToString(createSSRApp({ render: () => h(comp, props, slots) }))
}

/** src/** 下全部 .vue（① 扫的是「源码层」，不是某一两个文件）。 */
function walkVue(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) walkVue(p, out)
    else if (entry.name.endsWith('.vue')) out.push(p)
  }
  return out
}

const ALL_VUE = walkVue(SRC)

/** 取一个模板块的**内文**：从 `<template #name>` 到它对应的 `……</template>`（这两块内部都没有嵌套 template）。 */
function templateBlock(source: string, name: string): string {
  const open = source.indexOf(`<template #${name}>`)
  expect(open, `App.vue 里没有 <template #${name}> 块`).toBeGreaterThanOrEqual(0)
  const close = source.indexOf('</template>', open)
  expect(close, `<template #${name}> 块没有闭合`).toBeGreaterThan(open)
  return source.slice(open, close)
}

const scenario = (id: string): Scenario => {
  const s = scenarios.find((x) => x.id === id)
  if (!s) throw new Error(`registry 里没有 ${id}`)
  return s
}

describe('K4 · ① 六区域集合：data-region 仍是恰好六处，msg 已改名 state', () => {
  it('src/**/*.vue 里 data-region="…" 恰好 6 处，取值集合 = 六区域（多一处 = 多出一个区域）', () => {
    expect(ALL_VUE.length, 'src/** 下扫到的 .vue 太少，下面的判据会空转').toBeGreaterThan(5)

    const found: string[] = []
    for (const file of ALL_VUE) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/data-region="([^"]+)"/g)) found.push(m[1])
    }
    expect(found.length, `data-region 出现 ${found.length} 次，应恰好 6 次（技术栈选择器那条 strip 不许带 data-region）`).toBe(6)
    expect([...new Set(found)].sort(), 'data-region 的取值不是六区域（msg 改名为 state 了吗？）').toEqual([...REGIONS].sort())
  })

  it('MessagePane SSR：data-region="state" 恰好 1 次、data-region="msg" 0 次', async () => {
    const html = await ssr(Msg, { messages: [], events: [], hasRun: false, linkedSeq: null })
    expect(count(html, 'data-region="state"'), 'MessagePane 的 data-region 不是恰好一个 state（区域标题与 tint 都靠它）').toBe(1)
    expect(count(html, 'data-region="msg"'), 'MessagePane 还挂着 data-region="msg"（区域没改名 = 没有 tint）').toBe(0)
  })
})

describe('K4 · ② 状态面板三段：顺序固定、段标题逐字', () => {
  it('react 真 trace：data-seg 序列 = message-data / state-log / output，三个 seg-title 文案依次对应', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const messages = trace.messages ?? []
    expect(messages.length, 'react 没有消息，段内行数断言会空转').toBeGreaterThan(2)

    const html = await ssr(Msg, { messages, events: trace.events, hasRun: true, linkedSeq: null })

    const segs = [...html.matchAll(/data-seg="([^"]+)"/g)].map((m) => m[1])
    expect(segs, '三段的 data-seg 序列不对（顺序 = message data → state 日志 → 输出，第 3 段必须是 output）').toEqual([
      'message-data',
      'state-log',
      'output',
    ])

    const titles = [...html.matchAll(/<h3[^>]*class="seg-title"[^>]*>([\s\S]*?)<\/h3>/g)].map((m) => m[1].trim())
    expect(titles, '三个段标题的文案/顺序不对').toEqual(['message data', 'state / 记忆 / 行为', '输出'])

    // 区域标题：右栏是「状态面板」，仍是六区域那一套 region-title（字号/色条都由 App.vue 给）
    const heading = html.match(/<h2[^>]*class="([^"]*)"[^>]*>([^<]*)<\/h2>/)
    expect(heading, '状态面板没有 <h2> 区域标题').toBeTruthy()
    expect(heading?.[1], '区域标题没挂 region-title（会失去统一字号与色条）').toContain('region-title')
    expect(heading?.[2].trim(), '区域标题文案不是「状态面板」').toBe('状态面板')
  })
})

describe('K4 · ③ 输出段：三个 testid 仍在面板内，且都落在第三段之后', () => {
  it('event-log / cost-ratio / error-banner 都在 data-seg="output" 与 data-region="state" 之后', async () => {
    const trace = await runScenario(scenario('react'), 'ok')
    const events: Ev[] = trace.events
    const messages: Msg[] = trace.messages ?? []
    const cost = costBreakdown(events)
    expect(events.length, 'react 没有事件，输出段断言会空转').toBeGreaterThan(0)

    const html = await ssr(Msg, {
      messages,
      events,
      hasRun: true,
      linkedSeq: null,
      cost,
      violations: ['schema.unknown 示例'],
      errorText: null,
      runId: 1,
      taskId: 'react',
      linkedEventIndex: 0,
    })

    const atOutput = html.indexOf('data-seg="output"')
    const atRegion = html.indexOf('data-region="state"')
    expect(atOutput, 'SSR 里没有第三段 data-seg="output"').toBeGreaterThanOrEqual(0)
    expect(atRegion, 'SSR 里没有 data-region="state"').toBeGreaterThanOrEqual(0)
    expect(atRegion, 'data-region="state" 应在 output 段之前（面板包着三段）').toBeLessThan(atOutput)

    for (const testid of ['event-log', 'cost-ratio', 'error-banner']) {
      const at = html.indexOf(`data-testid="${testid}"`)
      expect(at, `输出段里没有 data-testid="${testid}"（迁进面板时丢了接线）`).toBeGreaterThanOrEqual(0)
      expect(at, `${testid} 不在第三段之后（被摆到了别处 = 输出没真迁入状态面板）`).toBeGreaterThan(atOutput)
      expect(at, `${testid} 不在 data-region="state" 之内（跑到了面板外面）`).toBeGreaterThan(atRegion)
    }
  })
})

describe('K4 · ④ 技术栈选择器：App 的 #stack 块 / AppShell 的 strip / stackPanel 纯函数 / 接线', () => {
  it('(a) App.vue 的 #stack 块：有 stack-picker 与 selectStack(，是普通 strip（不带 data-region、不带 --region-tint）', () => {
    const block = templateBlock(APP_VUE, 'stack')
    expect(block, '#stack 块里没有 data-testid="stack-picker"').toContain('data-testid="stack-picker"')
    expect(block, '#stack 块没有调 selectStack(').toContain('selectStack(')
    expect(block, '#stack 块的按钮没有 :data-stack（换栈状态不可观察）').toContain(':data-stack')
    expect(block, '#stack 块里出现了 data-region（选择器条被当成第七个区域了）').not.toContain('data-region')
    expect(block, '#stack 块里出现了 --region-tint（选择器条被上色成区域了）').not.toContain('--region-tint')
  })

  it('(b) AppShell SSR：.shell-stack 在 </header> 之后、.shell-main 之前，且这条 strip 内没有 data-region', async () => {
    const html = await ssr(
      Shell,
      { section: '基础构建块', title: '提示链', status: 'idle', statusText: 'idle', terminatedBy: null, runId: 0 },
      { stack: () => h('button', { type: 'button' }, 'LangGraph') },
    )

    const stripAt = html.indexOf('<div class="shell-stack">')
    expect(stripAt, 'AppShell 没渲染 .shell-stack（选择器条没有落点）').toBeGreaterThanOrEqual(0)
    expect(stripAt, '.shell-stack 不在 </header> 之后（跑到顶栏上面/里面了）').toBeGreaterThan(html.indexOf('</header>'))
    expect(stripAt, '.shell-stack 不在 .shell-main 之前（被塞进主体栅格了）').toBeLessThan(html.indexOf('class="shell-main"'))

    // strip 内文：从它的开标签到第一个 </div>（槽里只有按钮，没有更深的 div）
    const inner = html.slice(stripAt, html.indexOf('</div>', stripAt))
    expect(inner, '#stack 槽的内容没落在 .shell-stack 里').toContain('LangGraph')
    expect(inner, '.shell-stack 里出现了 data-region（选择器条会变成第 7 个区域）').not.toContain('data-region')
  })

  it('(c) stackPanel：两栈内容不同、返回克隆、未知栈抛错、顺序与标签', () => {
    const fake = {
      stacks: {
        langgraph: { files: { 'scenario.ts': 'A' }, entry: 'scenario.ts' },
        'ai-sdk': { files: { 'scenario.ts': 'B' }, entry: 'scenario.ts' },
      },
    } as unknown as Pick<Scenario, 'stacks'>

    const lg = filesForStack(fake, 'langgraph')
    const sdk = filesForStack(fake, 'ai-sdk')
    // 两栈各拿各的文件：换栈真的换内容（不是同一份投影）
    expect(sdk['scenario.ts'], 'ai-sdk 拿到的不是自己那份源码（换栈等于没换）').toBe('B')
    expect(lg['scenario.ts'], 'langgraph 拿到的不是自己那份源码').toBe('A')
    // 克隆：返回值不是 registry 那份对象，改返回值不影响入参
    expect(sdk, 'filesForStack 直接返回了 registry 的 files 引用（编辑会就地改写原文）').not.toBe(fake.stacks['ai-sdk'].files)
    sdk['scenario.ts'] = 'MUTATED'
    expect(fake.stacks['ai-sdk'].files['scenario.ts'], 'filesForStack 的返回值被改写后污染了 registry').toBe('B')

    // 未知栈 fail fast：静默给 {} 会让页面在空文件表上跑起来，症状落在很远的地方
    expect(() => filesForStack(fake, 'vue' as unknown as StackId), '未知栈 id 没有抛错（静默返回空文件表了）').toThrow()

    expect(stackIdsOf(fake), '栈 id 顺序不是注册顺序（选择器按钮位置会乱）').toEqual(['langgraph', 'ai-sdk'])
    expect(stackLabel('ai-sdk'), 'ai-sdk 的展示名不是「AI SDK」').toBe('AI SDK')
    expect(stackLabel('langgraph'), 'langgraph 的展示名不是「LangGraph」').toBe('LangGraph')
    // 缺省回落：新栈还没写标签时按钮上也得是可读的 id
    expect(stackLabel('unknown-stack' as StackId), '未知栈的展示名没有回落成 String(id)').toBe('unknown-stack')
    expect(Object.keys(STACK_LABELS).sort(), 'STACK_LABELS 的键集不是 registry 的两个栈').toEqual(['ai-sdk', 'langgraph'])
  })

  it('(d) 接线：selectStack 调 reset()；#code 拿到 files、挂 :data-stack', () => {
    const at = APP_VUE.indexOf('function selectStack')
    expect(at, 'App.vue 里没有 selectStack').toBeGreaterThanOrEqual(0)
    const body = APP_VUE.slice(at, APP_VUE.indexOf('\n}', at))
    expect(body, 'selectStack 没有走 reset()（换栈后上一轮结论不会清空）').toContain('reset()')
    expect(body, 'selectStack 没有改 currentStack').toContain('currentStack.value = id')

    expect(APP_VUE, 'CodePane 没有拿到 files（换栈后代码栏不会变）').toContain(':files="files"')
    expect(APP_VUE, '代码格没挂 :data-stack（换栈状态不可观察）').toContain(':data-stack="currentStack"')
    // 重置仍从 registry 重取（K3 的判据在 tests/code-panel.test.ts 里逐字钉住，这里只确认没被绕开）
    expect(APP_VUE, 'reset() 不再从 registry 重取 stacks[currentStack].files').toMatch(
      /files\.value = structuredClone\(scenario\.value\.stacks\[currentStack\.value\]\.files\)/,
    )
  })
})

describe('K4 · ⑤ 代码列只剩编辑器：RunPane 已迁进状态面板第三段', () => {
  it('App.vue 的 #code 块里有 CodePane、没有 <RunPane / run-pane', () => {
    const block = templateBlock(APP_VUE, 'code')
    expect(block, '#code 块里没有 <CodePane（代码栏空了）').toContain('<CodePane')
    expect(block, '#code 块里还有 <RunPane（输出没有迁走，会与状态面板渲染两份事件日志）').not.toContain('<RunPane')
    expect(block, '#code 块里还有 run-pane 类（旧的两段式代码格没拆干净）').not.toContain('run-pane')
  })

  it('MessagePane 里真有 <RunPane（迁走不等于删掉）；AppShell 仍只有一个 data-region（选择器条不是区域）', () => {
    expect(MSG_VUE, 'MessagePane 没有渲染 <RunPane（输出段消失了）').toContain('<RunPane')
    // AppShell 里只该有顶栏那一个 data-region；.shell-stack 若是带了 data-region，这里立刻变 2
    expect(count(SHELL_VUE, 'data-region="'), 'AppShell 的 data-region 不是恰好 1 个（技术栈 strip 被做成了区域）').toBe(1)
    expect(SHELL_VUE, 'AppShell 里没有 .shell-stack（选择器没有落点）').toContain('class="shell-stack"')
  })
})

// K12 修复 B1：切场景时技术栈被重置回 defaultStack（用户切页丢了选择）。
// 判据分两层：纯函数层判「该取哪个栈」，源码层判 selectScenario 真的走了那条路（且 reset() 仍在）。
describe('K12 · ⑤ 换页保持当前栈（B1）', () => {
  /** 构造假场景：只关心「注册了哪些栈」与「默认栈」，其余字段与取栈无关。 */
  const fake = (ids: StackId[], def: StackId) =>
    ({ stacks: Object.fromEntries(ids.map((id) => [id, {}])), defaultStack: def }) as unknown as Pick<
      Scenario,
      'stacks' | 'defaultStack'
    >

  it('新场景注册了当前栈 → 保持当前栈（用户切页不丢选择）', () => {
    expect(resolveStackOnSwitch('langgraph', fake(['langgraph', 'ai-sdk'], 'ai-sdk')), '新页有当前栈却回了默认栈').toBe(
      'langgraph',
    )
    expect(resolveStackOnSwitch('ai-sdk', fake(['langgraph', 'ai-sdk'], 'ai-sdk')), '新页有当前栈却回了默认栈').toBe(
      'ai-sdk',
    )
  })

  it('新场景没有当前栈 → 回落该页 defaultStack（否则 filesForStack 会抛「没有栈」）', () => {
    // 当前 20 页都注册了两栈，这条分支只能靠构造用例覆盖（不因「实际不触发」就不写）
    expect(resolveStackOnSwitch('ai-sdk', fake(['langgraph'], 'langgraph')), '新页没有当前栈时没有回落默认栈').toBe(
      'langgraph',
    )
  })

  it('20 页全量：langgraph 在各页都注册 → 切换后一律保持（不回落 defaultStack）', () => {
    for (const s of scenarios) {
      expect(resolveStackOnSwitch('langgraph', s), `${s.id} 切页后丢了 langgraph 选择`).toBe('langgraph')
    }
  })

  it('App.vue：selectScenario 经纯函数取栈，不再无条件写 defaultStack；reset() 仍在', () => {
    const at = APP_VUE.indexOf('function selectScenario')
    expect(at, 'App.vue 里没有 selectScenario').toBeGreaterThanOrEqual(0)
    const body = APP_VUE.slice(at, APP_VUE.indexOf('\n}', at))
    expect(body, '换页没有走 resolveStackOnSwitch（B1：切页仍会把栈重置成 defaultStack）').toContain(
      'resolveStackOnSwitch(',
    )
    expect(body, '换页仍无条件把 currentStack 置为页默认栈（B1 未修）').not.toContain(
      'currentStack.value = scenario.value.defaultStack',
    )
    expect(body, '换页没有走 reset()（上一轮事件/结论/成本不会清）').toContain('reset()')
  })
})