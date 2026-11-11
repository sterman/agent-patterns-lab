// 两个 worker 宿主（手写 / 框架）共用的引导。
//
// 配置只读一次：模块级 promise，run 之间复用 —— 每次 run 都 fetch 会拖慢首屏，
// dev 下还会每点一次按钮发一个请求。
//
// 非法配置**不降级**：错误存在这里，等 createContext 被调用时抛出，由 execute 收敛成
// error 终止 + `note{text:'error: …'}`，页面上能看见原因（而不是悄悄跑 mock）。
import { loadConfig, type DemoConfig } from '../config'

export interface WorkerRequest {
  code: string
  runId: number
  fixtureKey?: string
  tone?: 'ok' | 'fail'
}

let config: DemoConfig | null = null
let configError: Error | null = null

const ready = loadConfig()
  .then((c) => {
    config = c
  })
  .catch((err: unknown) => {
    configError = err instanceof Error ? err : new Error(String(err))
  })

/** 等首次配置加载结束；返回结果而不是抛出 —— 抛出的时机在 createContext（见文件头）。 */
export async function readyConfig(): Promise<{ config: DemoConfig | null; error: Error | null }> {
  await ready
  return { config, error: configError }
}

/** createContext 里用它取配置：非法配置在这里抛，正常时一定拿得到。 */
export function configOrThrow(
  loaded: { config: DemoConfig | null; error: Error | null },
): DemoConfig {
  if (loaded.error) throw loaded.error
  if (!loaded.config) throw new Error('demo.config.json 未加载')
  return loaded.config
}