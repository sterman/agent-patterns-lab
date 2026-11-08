// U15 + U16 的机器判据自测（门 6）。
//
// 这两条此前都是「规格已写、脚本零检查」：
//   · U15 §6.1 第 7 条末句「页面措辞不得出现实测」—— 16 页里 5 处正文把 mock 字符比写成「实测」，
//     三张卡都只是记一笔，没有一条能红；
//   · U16 catalog §6 硬约束 #2 `framework:no_retry_no_jitter` —— `rg` 零命中，只活在文档里。
//
// 本文件要证明四件事（顺序即缺陷形态）：
//   1. 判据本身对：mock-fixtures 页正文的「实测」红、「未实测」/「mock 实跑」绿、front-matter 注释不计；
//   2. 判据真的接进 main()（「实现了没接线」是本仓反复出现的形态，所以两条都有端到端红用例）；
//   3. 反向不误伤：front-matter 的 cost 注释里写「实测」必须**不**红；
//   4. 扫描集合从 registry 的 runtime 标记推出：改 runtime / 删页，扫描目标跟着变，分母为 0 不许判绿。
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  checkFrameworkDeterminism,
  checkFrameworkPage,
  checkLanggraphRetryMechanism,
  isForbiddenModule,
  scanFrameworkSource,
} from '../scripts/lib/framework-determinism.mjs'
import { checkMockProse, findMeasuredClaims, splitDocBody } from '../scripts/lib/mock-prose.mjs'
import { main, readRegistryScenarios } from '../scripts/verify-docs.mjs'
import { scenarios } from '../src/registry'

const REPO = resolve(import.meta.dirname, '..')
const NOW = '2026-11-08'

const tmpDirs: string[] = []
const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix))
  tmpDirs.push(d)
  return d
}
afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

interface Recorder {
  log: (m: string) => void
  error: (m: string) => void
  out: string
  err: string
}
const recorder = (): Recorder => {
  const r = { out: '', err: '', log: (m: string) => void (r.out += `${m}\n`), error: (m: string) => void (r.err += `${m}\n`) }
  return r as Recorder
}

// ── U15：措辞判据 ─────────────────────────────────────────────────────────────

const doc = (body: string, cost: string = 'source: mock-fixtures') =>
  ['---', 'title: t', 'cost:', `  ${cost}`, '---', '', body].join('\n')

describe('U15 · 正文「实测」判据（§6.1 第 7 条末句）', () => {
  it('正文起点是 front-matter 闭合 --- 的下一行（注释里的实测因此天然不扫）', () => {
    const text = '---\ntitle: t\ncost:\n  range: [1, 2] # mock 实测三档\n---\n\n正文\n'
    const { startLine, lines } = splitDocBody(text)
    // 闭合 `---` 在 5 行，正文从第 6 行（空行）算起 —— 行号是**原文行号**，不是"正文内序号"
    expect(startLine).toBe(6)
    expect(lines[0]).toBe('')
    // 「正文」在第 7 行，注释里的「实测」在第 4 行：不扫注释 = 只命中 0 条
    expect(lines[1]).toBe('正文')
    expect(findMeasuredClaims(text)).toEqual([])
  })

  it('mock-fixtures 页：正文「实测」红，「未实测」/「mock 实跑」绿，且给出行号与片段', () => {
    const text = doc(['第一行', '本页 mock 实跑 1.0，未实测真模型', '而这一档实测 3.8'].join('\n'))
    const hits = findMeasuredClaims(text)
    expect(hits).toHaveLength(1)
    expect(hits[0].line).toBe(9) // 8 行 front-matter + 1
    expect(hits[0].snippet).toContain('实测 3.8')

    const r = checkMockProse({ text, file: 'x/doc.md', pageId: 'page-x', cost: { source: 'mock-fixtures' } })
    expect(r.eligible).toBe(true)
    expect(r.violations).toHaveLength(1)
    expect(r.violations[0].code).toBe('prose.measured-claim')
    expect(r.violations[0].field).toBe('prose')
    expect(r.violations[0].line).toBe(9)
    // 报错必须能照着改：页 id + 行号 + 命中片段
    expect(r.violations[0].message).toContain('page-x')
    expect(r.violations[0].message).toContain('实测 3.8')
  })

  it('非 mock-fixtures 来源不受这条约束（真源可以写实测）', () => {
    const text = doc('这一档实测 3.8 次调用')
    for (const source of ['catalog-v1', 'https://example.com/cost']) {
      const r = checkMockProse({ text, file: 'x/doc.md', pageId: 'p', cost: { source } })
      expect(r.eligible, source).toBe(false)
      expect(r.violations, source).toEqual([])
    }
  })

  it('同一行出现两次也算两处（不去重、不塌成一条）', () => {
    const text = doc('实测 1、实测 2')
    expect(findMeasuredClaims(text)).toHaveLength(2)
  })

  it('front-matter 的 cost 注释里写「实测」不报（反向：不许误伤注释）', () => {
    const text = doc('正文没有断言', 'source: mock-fixtures # mock 实测三档：ok 6.8 / fail 5.8')
    const r = checkMockProse({ text, file: 'x/doc.md', pageId: 'p', cost: { source: 'mock-fixtures' } })
    expect(r.violations).toEqual([])
    expect(r.eligible).toBe(true) // 适用范围对，只是没命中
  })

  it('真仓库：16 页全绿，汇总行带「措辞=… 页/命中 0」', async () => {
    const rec = recorder()
    const code = await main(['--now', NOW], rec)
    expect(code, rec.out + rec.err).toBe(0)
    expect(rec.out).toContain('措辞=16 页/命中 0')
  })
})

// ── U16：框架页确定性 ─────────────────────────────────────────────────────────

const FRAMEWORK_SRC = `// 一个框架页的最小形状（判据只看这些）
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'

export default async function run(ctx: any) {
  const g = new StateGraph(Annotation.Root({ draft: Annotation<string>({ reducer: (_: string, b: string) => b, default: () => '' }) }))
    .addNode('planner', ctx.node('planner', async () => ({ draft: await ctx.llm('列出要点') })))
    .addEdge(START, 'planner')
    .addEdge('planner', END)
  await g.compile().invoke({})
}
`

describe('U16 · 源码扫描：重试配置 / provider 接入面', () => {
  it('干净框架页：只有 ctx.llm，两项判据都不红', () => {
    const scan = scanFrameworkSource(FRAMEWORK_SRC)
    expect(scan.retry).toEqual([])
    expect(scan.clients).toEqual([])
    expect(scan.network).toEqual([])
    expect(scan.modules.map((m) => m.spec)).toEqual(['@langchain/langgraph'])
    expect(scan.ctxLlm.length).toBe(1)
    expect(checkFrameworkPage({ pageId: 'p', files: [{ file: 'p/scenario.ts', text: FRAMEWORK_SRC }] })).toEqual([])
  })

  it('retryPolicy / maxAttempts 一出现就红（带行号）——这就是「重试次数 = 1」的判据化', () => {
    const text = FRAMEWORK_SRC.replace(
      ".addNode('planner', ctx.node('planner', async () => ({ draft: await ctx.llm('列出要点') })))",
      ".addNode('planner', ctx.node('planner', async () => ({ draft: await ctx.llm('列出要点') })), { retryPolicy: { maxAttempts: 3 } })",
    )
    const scan = scanFrameworkSource(text)
    expect(scan.retry.map((h) => h.name).sort()).toEqual(['maxAttempts', 'retryPolicy'])
    const v = checkFrameworkPage({ pageId: 'p', files: [{ file: 'p/scenario.ts', text }] })
    expect(v.every((x) => x.code === 'framework:no_retry_no_jitter')).toBe(true)
    expect(v.map((x) => x.message).join('\n')).toContain('重试次数必须 = 1')
    expect(v[0].line).toBeGreaterThan(1)
  })

  it('jitter 单写也红（它是第二个随机源，遮蔽全局挡不住）', () => {
    const text = FRAMEWORK_SRC.replace('await g.compile().invoke({})', 'await g.compile({ retryPolicy: { jitter: false } }).invoke({})')
    expect(scanFrameworkSource(text).retry.map((h) => h.name)).toContain('jitter')
  })

  it('@langchain/openai 的 import（只 import 不调用）必须红', () => {
    const text = `import { ChatOpenAI } from '@langchain/openai'\n${FRAMEWORK_SRC}`
    const scan = scanFrameworkSource(text)
    expect(scan.modules.some((m) => m.spec === '@langchain/openai')).toBe(true)
    expect(scan.clients.map((h) => h.name)).toContain('ChatOpenAI')
    const v = checkFrameworkPage({ pageId: 'p', files: [{ file: 'p/scenario.ts', text }] })
    expect(v.some((x) => x.message.includes('@langchain/openai'))).toBe(true)
    expect(v.every((x) => x.code === 'framework:no_retry_no_jitter')).toBe(true)
  })

  it('网络出口 / LLM 端点 / 凭据环境变量 三类都红', () => {
    const cases: Record<string, string> = {
      fetch: FRAMEWORK_SRC.replace('await g.compile().invoke({})', "await fetch('https://api.openai.com/v1/chat/completions')"),
      'node:https': `import https from 'node:https'\n${FRAMEWORK_SRC}`,
      凭据: FRAMEWORK_SRC.replace('await g.compile().invoke({})', 'const k = process.env.OPENAI_API_KEY'),
    }
    for (const [label, text] of Object.entries(cases)) {
      const v = checkFrameworkPage({ pageId: 'p', files: [{ file: 'p/scenario.ts', text }] })
      expect(v.length, label).toBeGreaterThan(0)
      expect(v.every((x) => x.code === 'framework:no_retry_no_jitter'), label).toBe(true)
    }
  })

  it('反向：把 fetch 当步骤名 / 字符串里的 retry 不算（durable-run 的真实形状）', () => {
    const text = `${FRAMEWORK_SRC.replace('await g.compile().invoke({})', 'const CK: any = { fetch: 1 }\n  await g.compile().invoke({})\n  const t = "durable-run-retry"\n  void CK\n  void t')}`
    const scan = scanFrameworkSource(text)
    expect(scan.network).toEqual([])
    expect(scan.retry).toEqual([])
  })

  it('模块判据：langgraph / core 放行，其余 @langchain/* 与 provider SDK / 网络库全拦', () => {
    for (const ok of ['@langchain/langgraph', '@langchain/core', '@langchain/core/messages']) expect(isForbiddenModule(ok), ok).toBe(false)
    for (const bad of ['@langchain/openai', '@langchain/anthropic', 'langchain', 'openai', '@anthropic-ai/sdk', 'node:https', 'undici', 'ws'])
      expect(isForbiddenModule(bad), bad).toBe(true)
  })

  it('正面锚点：一处 ctx.llm 都没有的框架页红（provider = mock 无落点）', () => {
    const text = FRAMEWORK_SRC.replace("draft: await ctx.llm('列出要点')", "draft: '硬编码'")
    const v = checkFrameworkPage({ pageId: 'p', files: [{ file: 'p/scenario.ts', text }] })
    expect(v.map((x) => x.message).join('\n')).toContain('ctx.llm')
  })
})

describe('U16 · 机制自检（判据不许过期）', () => {
  it('真仓：装着 langgraph 且「无 retryPolicy ⇒ 1 次尝试 / jitter 默认开」仍成立', () => {
    const r = checkLanggraphRetryMechanism({ root: REPO })
    expect(r.violations, JSON.stringify(r.violations)).toEqual([])
    expect(r.version).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('实现里那两个标记消失 → 红（框架升级改了默认重试行为时，门自己先响）', () => {
    const root = tmp('gate6-fw-mech-')
    const pkgDir = join(root, 'node_modules/@langchain/langgraph')
    mkdirSync(join(pkgDir, 'dist/pregel'), { recursive: true })
    cpSync(join(REPO, 'node_modules/@langchain/langgraph/package.json'), join(pkgDir, 'package.json'))
    // 换成「重试默认开」的假实现（没有 `resolvedRetryPolicy === void 0` 这个早退，也没有 jitter）
    writeFileSync(join(pkgDir, 'dist/pregel/retry.js'), 'const sleepMs = interval\nwhile (attempts < 3) { await proc(); attempts += 1 }\n')
    const r = checkLanggraphRetryMechanism({ root })
    expect(r.violations).toHaveLength(1)
    expect(r.violations[0].code).toBe('framework:no_retry_no_jitter')
    expect(r.violations[0].message).toContain('判据可能已过期')
  })

  it('没装依赖只是 notice（核不了 ≠ 判据失效）', () => {
    const root = tmp('gate6-fw-nodeps-')
    const r = checkLanggraphRetryMechanism({ root })
    expect(r.violations).toEqual([])
    expect(r.notices).toHaveLength(1)
    expect(r.version).toBe(null)
  })
})

describe('U16 · 扫描集合从 registry 推出（不手抄文件名）', () => {
  const page = (id: string, runtime: string, source: string) => {
    const dir = tmp(`gate6-fw-${id}-`)
    writeFileSync(join(dir, 'scenario.ts'), source)
    writeFileSync(join(dir, 'fixtures.ts'), "import type { Fixture } from '../../../runtime/mock'\nexport const ok: Fixture = { llm: () => 'x' }\n")
    return { id, runtime, dir }
  }

  it('registry 标 framework 的页被扫，标 hand-written 的页不进集合（同一份坏源码两种结论）', () => {
    const badSource = `${FRAMEWORK_SRC}\nconst cfg = { retryPolicy: { maxAttempts: 3 } }\nvoid cfg\n`
    const asFramework = page('a', 'framework', badSource)
    const asHandWritten = page('b', 'hand-written', badSource)
    const dirs = new Map([
      [asFramework.id, asFramework.dir],
      [asHandWritten.id, asHandWritten.dir],
    ])
    const r = checkFrameworkDeterminism({
      pages: [
        { id: asFramework.id, runtime: asFramework.runtime },
        { id: asHandWritten.id, runtime: asHandWritten.runtime },
      ],
      dirs,
      root: REPO,
    })
    expect(r.expected).toBe(1)
    expect(r.checked).toBe(1)
    // 同一份坏源码：挂在 framework 页上红，挂在 hand-written 页上根本不进扫描集合
    expect(r.violations.filter((v) => v.file.startsWith(asFramework.dir))).not.toHaveLength(0)
    expect(r.violations.filter((v) => v.file.startsWith(asHandWritten.dir))).toEqual([])
  })

  it('分母为 0 不许判绿：registry 里没有框架页 / 解析不到 registry 都红', () => {
    const none = checkFrameworkDeterminism({ pages: [{ id: 'a', runtime: 'hand-written' }], dirs: new Map(), root: REPO })
    expect(none.violations.some((v) => v.message.includes('分母为 0'))).toBe(true)
    const empty = checkFrameworkDeterminism({ pages: [], dirs: new Map(), root: REPO })
    expect(empty.violations.some((v) => v.message.includes('分母为空'))).toBe(true)
  })

  it('registry 说有框架页但盘上找不到 scenario.ts → 红（fail-closed）', () => {
    const r = checkFrameworkDeterminism({ pages: [{ id: 'ghost', runtime: 'framework' }], dirs: new Map(), root: REPO })
    expect(r.violations.some((v) => v.code === 'framework:unreadable' && v.message.includes('ghost'))).toBe(true)
  })

  it('文本解析出的 registry 与 TS 对象里的 runtime 标记一致（两个读者不许分家）', () => {
    const fromText = readRegistryScenarios()
    expect(fromText.map((p) => p.id)).toEqual(scenarios.map((s) => s.id))
    expect(fromText.filter((p) => p.runtime === 'framework').map((p) => p.id)).toEqual(
      scenarios.filter((s) => s.runtime === 'framework').map((s) => s.id),
    )
    expect(fromText.filter((p) => p.runtime === 'framework')).toHaveLength(3)
  })
})

// ── 端到端：真 CLI（副本仓，红→绿都走与 CI 同一条入口）────────────────────────
//
// 为什么不改真仓：vitest 并行跑多个文件，改真仓的 doc.md 会与快照门/其它用例互相踩。
// 副本仓 = 真仓的 scripts/docs/src/package.json + node_modules 软链（与 silent-branch / flake-pair 同一手法），
// 判据、入口、退出码都是真的，只有落盘位置是临时的。
//
// 偶发失败已定性（t_005e9440，E2）：不是门抖，是**用例预算不够**。每条端到端用例要
// 串起来跑 1–3 次真 CLI，单次空载 0.74s、21 文件满载下最差约 3.6s，整条用例墙上时间
// 空载 4.1s、满载观测 10.8s；vitest 默认 5s 会在断言之前就把用例判失败，报
// `Error: Test timed out in 5000ms`（10 次全量跑 4 次如此，单文件跑 5/5 绿）。
// 处置：预算抬到 120s（vitest.config.ts，只动预算不动判据）+ 这里的 30s 子进程上限；
// 断言一条没改，门真红时仍是 EXIT=1 + 违规码。

const copyRepo = (() => {
  let dir: string | null = null
  return () => {
    if (dir) return dir
    dir = tmp('gate6-u15-u16-')
    for (const p of ['scripts', 'docs', 'src', 'package.json']) cpSync(join(REPO, p), join(dir, p), { recursive: true })
    symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'), 'dir')
    return dir
  }
})()

// 子进程上限 30s：单次门 6 空载 0.74s、21 文件满载下最差约 3.6s，30s 留了 8 倍余量；
// 真挂住时 spawnSync 会杀掉子进程（status=null / signal=SIGTERM），断言消息里直接看得见，
// 不会一直耗到 vitest 的用例预算。
const GATE_SPAWN_TIMEOUT_MS = 30_000

const gate = (root: string) => {
  const started = Date.now()
  const r = spawnSync(process.execPath, [join(root, 'scripts/verify-docs.mjs'), '--now', NOW], {
    encoding: 'utf8',
    timeout: GATE_SPAWN_TIMEOUT_MS,
  })
  // 诊断（不改判据）：子进程为什么没给出退出码，必须能在失败消息里看见 ——
  // status=null 时 error/signal 才是真因（EAGAIN? 被杀? 还是压根没跑起来），没有这行就只能猜。
  const diag = `\n[gate-diag] status=${r.status} signal=${r.signal} elapsedMs=${Date.now() - started}${
    r.error ? ` error.code=${(r.error as NodeJS.ErrnoException).code} error.message=${r.error.message}` : ''
  }`
  return { code: r.status, out: r.stdout ?? '', err: (r.stderr ?? '') + diag }
}

const inCopy = (rel: string) => join(copyRepo(), rel)
const readCopy = (rel: string) => readFileSync(inCopy(rel), 'utf8')
const writeCopy = (rel: string, text: string) => writeFileSync(inCopy(rel), text)

describe('端到端 · 门 6 真的会红（U15 / U16 各自一条）', () => {
  it('U15 变异：某页正文「mock 实跑」改回「实测」→ EXIT=1 且指名该页行号；恢复回绿', () => {
    const rel = 'src/scenarios/base/routing/doc.md'
    const original = readCopy(rel)
    const base = gate(copyRepo())
    expect(base.code, base.out + base.err).toBe(0)

    const line = original.split('\n').findIndex((l) => l.includes('mock fixture 实跑')) + 1
    expect(line).toBeGreaterThan(0)
    writeCopy(rel, original.replace('mock fixture 实跑', 'mock fixture 实测'))
    const red = gate(copyRepo())
    expect(red.code, red.out + red.err).toBe(1)
    const hit = red.out.split('\n').find((l) => l.includes('prose.measured-claim'))
    expect(hit, red.out).toBeTruthy()
    expect(hit).toContain(`routing/doc.md:${line}:prose ✗`)
    expect(hit).toContain('页 routing')

    writeCopy(rel, original)
    const green = gate(copyRepo())
    expect(green.code, green.out + green.err).toBe(0)
    expect(green.out).toContain('措辞=16 页/命中 0')
  })

  it('U15 反向：front-matter 的 cost 注释里加「实测」→ 不红（没误伤注释）', () => {
    const rel = 'src/scenarios/quality/hitl/doc.md'
    const original = readCopy(rel)
    const mutated = original.replace('  range: [1, 1.1] # mock 实测：', '  range: [1, 1.1] # mock 实测实测：')
    expect(mutated).not.toBe(original) // 变异真落到了注释行上
    writeCopy(rel, mutated)
    const r = gate(copyRepo())
    expect(r.code, r.out + r.err).toBe(0)
    expect(r.out).not.toContain('prose.measured-claim')
    writeCopy(rel, original)
  })

  it('U16 变异 ①：supervisor 一个节点加 retryPolicy → EXIT=1', () => {
    const rel = 'src/scenarios/orchestration/supervisor/scenario.ts'
    const original = readCopy(rel)
    // 注意括号层级：`retryPolicy` 是 addNode 的**第三参**，必须插在 addNode 的右括号之内。
    // 挂在右括号外面会变语法错（门会以 framework:unreadable 红）—— 那是**另一种**红，
    // 所以下面的断言专门排除它：这条用例要证明的是「重试配置被抓到」，不是「文件写坏了」。
    const mutated = original.replace(
      'await ctx.llm(`扩写：${s.draft}`) })))',
      'await ctx.llm(`扩写：${s.draft}`) })), { retryPolicy: { maxAttempts: 3 } })',
    )
    expect(mutated).not.toBe(original)
    writeCopy(rel, mutated)
    const red = gate(copyRepo())
    expect(red.code, red.out + red.err).toBe(1)
    const line = red.out.split('\n').find((l) => l.includes('framework:no_retry_no_jitter'))
    expect(line, red.out).toBeTruthy()
    expect(line).toContain('supervisor/scenario.ts:22:framework ✗')
    expect(line).toContain('重试配置 retryPolicy')
    expect(red.out).not.toContain('framework:unreadable')

    writeCopy(rel, original)
    expect(gate(copyRepo()).code).toBe(0)
  })

  it('U16 变异 ②：框架 scenario.ts 加一行 ChatOpenAI import（不调用）→ EXIT=1', () => {
    const rel = 'src/scenarios/orchestration/orchestrator-workers/scenario.ts'
    const original = readCopy(rel)
    writeCopy(rel, `import { ChatOpenAI } from '@langchain/openai'\n${original}`)
    const red = gate(copyRepo())
    expect(red.code, red.out + red.err).toBe(1)
    const line = red.out.split('\n').find((l) => l.includes('framework:no_retry_no_jitter'))
    expect(line, red.out).toBeTruthy()
    expect(line).toContain('orchestrator-workers/scenario.ts:1:framework ✗')
    expect(line).toContain('@langchain/openai')

    writeCopy(rel, original)
    const green = gate(copyRepo())
    expect(green.code, green.out + green.err).toBe(0)
    expect(green.out).toContain('framework=3/3')
  })
})