// 测试基线守门（修复卡 t_a1efd818）：
// worktree 建在仓库内 `.worktrees/<task>/` 下后，每个 worktree 里都有一份同样的 tests/，
// vitest 默认 include 会把它们全部收进来，让 `pnpm test` 把同一套用例跑 N 遍、虚报用例数
// （实测主树根跑出 23 文件 / 392 条，真值是 6 文件 / 99 条）。
//
// 这里不靠 grep 配置文本，而是用 `vitest list --filesOnly` 取**真实收集结果**，
// 与主树 tests/ 下的用例文件逐项对齐：配置写对但行为没变、或者有人又往仓库里塞测试目录，
// 两种回归都能抓到。
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
// 门 2（v5.16）：测试配置从 vite.config.ts 迁到 vitest.config.ts —— exclude 的守卫跟着搬，
// 否则「配置写对但没人验」会静默失效。读的是 vitest 真正加载的那份配置。
import vitestConfig from '../vitest.config'

const REPO = resolve(import.meta.dirname, '..')
const TESTS = join(REPO, 'tests')
const VITEST_BIN = join(REPO, 'node_modules/vitest/vitest.mjs')
const CASE_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/

// 子进程里必须去掉 VITEST*，否则它把自己当成某个 worker，而不是独立 CLI。
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('VITEST')) delete env[k]
  return env
}

// vitest 实际收集到的用例文件（绝对路径，已排序）。
function collected(): string[] {
  const raw = execFileSync(process.execPath, [VITEST_BIN, 'list', '--filesOnly', '--json'], {
    cwd: REPO,
    encoding: 'utf8',
    env: childEnv(),
    timeout: 120_000,
  })
  const start = raw.indexOf('[')
  if (start < 0) throw new Error(`vitest list 没有输出 JSON：${raw.slice(0, 200)}`)
  return (JSON.parse(raw.slice(start)) as { file: string }[]).map((f) => resolve(f.file)).sort()
}

// 主树 tests/ 下真实存在的用例文件（绝对路径，已排序）。
function expected(): string[] {
  return readdirSync(TESTS, { withFileTypes: true })
    .filter((e) => e.isFile() && CASE_FILE.test(e.name))
    .map((e) => join(TESTS, e.name))
    .sort()
}

describe('测试基线：收集到的用例文件 == 主树 tests/ 的真实文件', () => {
  it('没有 tests/ 之外的目录被 include 收进来（.worktrees/** 等）', () => {
    const got = collected()
    const want = expected()
    // 先给可读的计数断言：红了能一眼看出多收了几份
    expect(got.length, `vitest 收集 ${got.length} 个文件，tests/ 下只有 ${want.length} 个：\n${got.join('\n')}`).toBe(
      want.length,
    )
    // 再逐项比对：红了能直接定位是哪个路径混进来了
    expect(got).toEqual(want)
  }, 180_000)

  it('配置显式排除 .worktrees/**，并保留 node_modules/dist 默认排除', () => {
    const exclude = (vitestConfig as { test?: { exclude?: string[] } }).test?.exclude ?? []
    expect(exclude.some((p) => p.includes('.worktrees'))).toBe(true)
    expect(exclude.some((p) => p.includes('node_modules'))).toBe(true)
    expect(exclude.some((p) => p.includes('dist'))).toBe(true)
  })
})