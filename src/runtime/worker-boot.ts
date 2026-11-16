// 两个 worker 宿主（手写 / 框架）共用的引导。
//
// 配置只读一次：模块级 promise，run 之间复用 —— 每次 run 都 fetch 会拖慢首屏，
// dev 下还会每点一次按钮发一个请求。
//
// 非法配置**不降级**：错误存在这里，等 createContext 被调用时抛出，由 execute 收敛成
// error 终止 + `note{text:'error: …'}`，页面上能看见原因（而不是悄悄跑 mock）。
import { loadConfig, type DemoConfig } from '../config'

/**
 * 消息协议的类型定义在 `core.ts`（单文件 `code` / 多文件 `files`+`entry` 二选一）：
 * 生产方（runner，主线程）与消费方（worker）都要它，而本模块有「加载即 fetch 配置」的副作用，
 * 主线程不能为了一个类型把它拉进产物。这里只是转出口，worker 侧照旧从本模块 import。
 */
export type { WorkerRequest } from './core'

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