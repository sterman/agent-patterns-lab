// 浏览器沙箱与 node 测试共用同一份执行核心：转译 + 注入 ctx + 收事件。
import { transform } from 'sucrase'
import { MAX_STEPS, type Ev, type TerminatedBy, type Trace } from './schema'

export { validate, MAX_STEPS, TERMINATORS } from './schema'
export type { Ev, TerminatedBy, Trace } from './schema'

export function transpile(src: string): string {
  return transform(src, { transforms: ['typescript', 'imports'] }).code
}

export async function execute(opts: {
  code: string
  runId?: number
  createContext: (emit: (e: Ev) => void) => Record<string, unknown>
  maxSteps?: number
}): Promise<Trace> {
  const runId = opts.runId ?? 1
  const limit = opts.maxSteps ?? MAX_STEPS
  const events: Ev[] = []
  const emit = (e: Ev) => {
    if (events.length >= limit) throw new Error(`steps-over-max:${limit}`)
    events.push(e)
  }
  events.push({ type: 'run.start', runId })
  let terminatedBy: TerminatedBy = 'completed'
  try {
    const js = transpile(opts.code)
    // 用 AsyncFunction 执行转译产物：不解析 import、不碰模块系统，只认注入的 ctx。
    const AsyncFunction = Object.getPrototypeOf(async function () {})
      .constructor as new (...args: string[]) => (exports: Record<string, unknown>) => Promise<unknown>
    const exp: Record<string, unknown> = {}
    await new AsyncFunction('exports', js)(exp)
    const run = exp.default
    if (typeof run !== 'function') throw new Error('missing-default-export:run')
    await (run as (ctx: unknown) => Promise<unknown>)(opts.createContext(emit))
  } catch (err) {
    terminatedBy = 'error'
    events.push({ type: 'note', text: `error: ${(err as Error).message}` })
  }
  events.push({ type: 'run.end', terminatedBy })
  return { runId, events, terminatedBy }
}
