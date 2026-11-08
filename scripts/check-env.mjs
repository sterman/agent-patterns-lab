#!/usr/bin/env node
// 环境自检：node 必须来自 nvm 且等于 .nvmrc；python 必须走本仓库 .venv（uv 管理）。
// 任何一条不满足 → 非零退出，并打印可直接照抄的修复命令。
// 只读检查，不安装、不联网。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fail = []
const ok = []

const read = (name) => {
  const p = join(root, name)
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : null
}

// ── node：版本 + 来源 ────────────────────────────────────────────────
const wantNode = read('.nvmrc')
const gotNode = process.versions.node
if (!wantNode) fail.push('.nvmrc 缺失（应为 nvm 固定的 node 版本）')
else if (wantNode !== gotNode) fail.push(`node 版本 ${gotNode} ≠ .nvmrc ${wantNode} → 运行: nvm use`)
else ok.push(`node ${gotNode} = .nvmrc`)

const nvmDir = process.env.NVM_DIR || join(process.env.HOME, '.nvm')
if (!process.execPath.startsWith(join(nvmDir, 'versions', 'node'))) {
  fail.push(`node 不在 nvm 目录下（${process.execPath}）→ 运行: nvm use && which node`)
} else ok.push(`node 由 nvm 管理（${dirname(dirname(process.execPath))}）`)

// ── python：必须命中本项目 .venv，且版本匹配 .python-version ─────────
const wantPy = read('.python-version')
const venvPy = join(root, '.venv', 'bin', 'python')
if (!wantPy) fail.push('.python-version 缺失（应由 uv 固定项目解释器）')
if (!existsSync(venvPy)) {
  fail.push('.venv 不存在 → 运行: uv sync')
} else {
  const probe = execFileSync(
    venvPy,
    ['-c', 'import sys;print(sys.version.split()[0]);print(sys.prefix)'],
    { encoding: 'utf8' },
  ).trim().split('\n')
  const [pyVer, prefix] = probe
  if (!wantPy || !pyVer.startsWith(wantPy)) fail.push(`python ${pyVer} 不匹配 .python-version ${wantPy} → 运行: uv sync`)
  else ok.push(`python ${pyVer} = .python-version`)

  // 隔离性：前缀必须就是本仓库 .venv，而不是系统/工具链解释器
  if (resolve(prefix) !== resolve(join(root, '.venv'))) {
    fail.push(`python 未使用项目 venv（sys.prefix=${prefix}）→ 运行: uv sync`)
  } else ok.push(`python 使用项目 venv（${prefix}）`)

  // uv 管理的证据：venv 里应有 uv 生成的标记
  if (!existsSync(join(root, '.venv', 'pyvenv.cfg'))) fail.push('.venv 缺少 pyvenv.cfg（不是有效 venv）→ 删除后 uv sync')
}

// ── 输出 ─────────────────────────────────────────────────────────────
for (const line of ok) console.log(`ok   ${line}`)
for (const line of fail) console.error(`FAIL ${line}`)
if (fail.length) {
  console.error(`\n环境不合格：${fail.length} 项。修复后重跑 pnpm env:check`)
  process.exit(1)
}
console.log('\n环境合格：node 由 nvm 固定、python 使用项目 .venv（uv）')