// 技术栈选择器（K4）的纯函数层：展示名、栈 id 顺序、按栈取文件表。
//
// 为什么单独一个模块：选择器要判的三件事（有哪些栈 / 按钮上写什么 / 换栈后拿哪份源码）
// 都是**值**的映射，与 Vue 无关 —— 放这里就能用假 scenario 直测（tests/state-panel.test.ts ④），
// 不必为了验「换栈真的换了文件」去挂一个 DOM。
//
// 只 `import type`：本模块不引入 registry 的任何运行时代码（registry 是 20 页的静态 import 集合，
// 被 ui 层顺带拖进来会让单测与首屏都背一份用不上的依赖）。
import type { Scenario, StackId } from '../registry'

/** 栈 id → 按钮上的展示名。加一个栈 = 先在 registry 的 StackId 里加 id，再在这里补一行。 */
export const STACK_LABELS: Record<StackId, string> = {
  langgraph: 'LangGraph',
  'ai-sdk': 'AI SDK',
}

/**
 * 展示名。缺省回落 String(id)：新增栈还没写标签时按钮上也是可读的 id，
 * 而不是「undefined / 空白按钮」—— 空白按钮既点不准也测不出。
 */
export function stackLabel(id: StackId): string {
  return STACK_LABELS[id] ?? String(id)
}

/**
 * 这一页注册了哪些栈。Object.keys 保持**注册顺序**（选择器按钮的顺序 = registry 里写下的顺序），
 * 排序交给调用方按需做，这里不擅自 sort —— 顺序变了，按钮位置就变了，是用户能看见的改动。
 */
export function stackIdsOf(scenario: Pick<Scenario, 'stacks'>): StackId[] {
  return Object.keys(scenario.stacks) as StackId[]
}

/**
 * 某个栈的文件表（结构化克隆）。
 *
 * 克隆而不是直接给引用：CodePane 的编辑只许改副本，registry 里那份原文是 reset() 的唯一真源
 * （见 App.vue 的 reset）。返回同一个对象，编辑就会就地改写 registry。
 *
 * 未知栈 id 直接抛（fail fast）：静默返回 {} 会让页面拿着空文件表跑起来，
 * 症状（「运行立刻报 note: error」）落在很远的地方，比这里抛一句清楚的话难查得多。
 */
export function filesForStack(scenario: Pick<Scenario, 'stacks'>, id: StackId): Record<string, string> {
  const stack = scenario.stacks[id]
  if (!stack) throw new Error(`registry 里没有栈 ${String(id)}`)
  return structuredClone(stack.files)
}

/**
 * 换页后该停在哪个栈：新页注册了当前栈就**保持**（用户切页不该丢选择），
 * 没注册才回落该页 `defaultStack`（否则 filesForStack 会抛「registry 里没有栈 X」）。
 *
 * 为什么不直接写 `currentStack = next.defaultStack`：那会把「用户选的栈」当成页属性，
 * 每翻一页就悄悄改回默认栈 —— 症状是「切页后代码换了，但选择器高亮没跟着变」。
 * 判据只依赖 `stacks` 的键集，与 registry 里各页 `defaultStack` 的取值无关。
 */
export function resolveStackOnSwitch(
  current: StackId,
  next: Pick<Scenario, 'stacks' | 'defaultStack'>,
): StackId {
  return Object.prototype.hasOwnProperty.call(next.stacks, current) ? current : next.defaultStack
}