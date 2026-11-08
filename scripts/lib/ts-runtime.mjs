// 让 Node 直接跑 src/ 里的 TS：用 sucrase 转成 CJS，再配一个只认相对路径的 require。
//
// 为什么不 `import('./src/runtime/core.ts')`：
//   src 用的是 bundler 解析（`from './schema'` 不写扩展名、`import raw from '../x.json'`），
//   Node 原生 ESM 两条都不认（实测 ERR_MODULE_NOT_FOUND / ERR_IMPORT_ATTRIBUTE_MISSING）。
//   改 src 的 import 风格去迁就门脚本 = 让被检对象为检查工具让路，不做。
//
// 为什么不另写一份执行核心：
//   门 6 要断言的是「真实页面的事件流」。复制一份 execute 出来，门证明的是副本。
//   所以这里只做「把真核心加载进来」这一件事，逻辑零复制。
//
// 一致性由 tests/fail-fixtures.test.ts 守着：门自己跑出的 trace 必须与
// tests/helpers.ts（vitest 侧、直接 import）跑出的 trace 逐字段相等。
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import * as sucrase from 'sucrase'

// CJS 求值器。不用 vm：与 tests/helpers.ts 同处宿主 realm，
// core.ts 对 globalThis.Date/Math 的遮蔽行为才和 vitest 里完全一致。
const evaluateCjs = new Function('exports', 'module', 'require', '__filename', '__dirname', 'code', 'return eval(code)')

/**
 * 建一个 TS 加载器。hostModules 里的 id 直接返回其值（例如 sucrase 自身、@langchain/langgraph）。
 * 返回 load(absPath) → 该模块的 exports。
 */
export function createTsLoader(hostModules = {}) {
  const cache = new Map()
  const host = { sucrase, ...hostModules }

  function load(absPath) {
    const hit = cache.get(absPath)
    if (hit) return hit.exports // 循环依赖时拿到「半成品 exports」，与 CJS 语义一致
    const mod = { exports: {} }
    cache.set(absPath, mod)
    const dir = dirname(absPath)
    const js = sucrase.transform(readFileSync(absPath, 'utf8'), { transforms: ['typescript', 'imports'], filePath: absPath }).code
    evaluateCjs(mod.exports, mod, makeRequire(dir), absPath, dir, js)
    return mod.exports
  }

  function makeRequire(dir) {
    return (id) => {
      if (id in host) return host[id]
      const base = isAbsolute(id) ? id : resolve(dir, id)
      for (const cand of [base, `${base}.ts`, `${base}.json`, `${base}/index.ts`]) {
        if (existsSync(cand) && statSync(cand).isFile()) {
          return cand.endsWith('.json') ? JSON.parse(readFileSync(cand, 'utf8')) : load(cand)
        }
      }
      throw new Error(`gate-loader: 解析不了 ${JSON.stringify(id)}（来自 ${dir}）`)
    }
  }

  return load
}

/** 加载运行时核心（execute + 两种 ctx），全部走真实现。 */
export function loadRuntime(load, repoRoot) {
  const core = load(resolve(repoRoot, 'src/runtime/core.ts'))
  const mock = load(resolve(repoRoot, 'src/runtime/mock.ts'))
  const framework = load(resolve(repoRoot, 'src/runtime/framework.ts'))
  return {
    execute: core.execute,
    createMockContext: mock.createMockContext,
    createFrameworkContext: framework.createFrameworkContext,
  }
}