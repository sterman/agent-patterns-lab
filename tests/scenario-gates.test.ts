// 门 2b（docs/acceptance-gates.md §2b）：每页 ok / fail 两态。断言全是精确值 + 该页 marker，不用「不等于」。
// fail 态也走契约校验：坏得对，也是契约的一部分。
//
// 逐条对齐 §2b 原文：
//   ok   = 本页 ok marker 出现 + `terminatedBy === 'completed'`
//   fail = **精确** `terminatedBy`（禁 `!= completed`）+ 本页 fail marker **作为类型化事件**
//          （`guard.block{rule}` / 专属 `note`），**禁子串匹配**
//   两态共同：`validate` 空、无 `fallback:used`、无 `cost_measured === true`
//
// v5.16（t_eba01e68）改的就是 fail 侧那条子串断言（原 U14：`expect(json(trace)).toContain(marker)`）：
// 整条 trace 的 JSON 里出现某段文本，异常消息也能满足它（第 1 页 `guard.block{rule:'checkpoint-failed'}`
// 与 `Error('checkpoint-failed: …')` 同字符串，删掉 emit 那行测试照样绿）。现在改成
// 「事件类型 + 字段精确相等」，异常消息再也不能冒充类型化证据。
//
// 为什么期望值放在测试侧，而不是 scenarios/*/fixtures.ts：
// fixtures 只是模型桩（喂给页面的假 LLM），它顺带声明「我期望产出什么」没有任何东西
// 会去执行——门 6 也不采信声明，只认事件流（U10 的死规格源）。测试才是这些值的消费者，
// 所以期望值必须跟着断言走，放在这张表里；新增页面忘了写期望值会被下面的护栏测试拦下。
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { costRatio } from '../src/runtime/cost'
import { FALLBACK_MARKER } from '../src/runtime/mock'
import { validate, type Ev, type TerminatedBy } from '../src/runtime/schema'
import { scenarios } from '../src/registry'
import { runScenario } from './helpers'

// 类型化证据的四种形状。前两种是 §2b 点名的形态（`guard.block{rule}` / 专属 `note`），
// `step` 只用于 ok 侧的形状标记，`textPrefix` 只给「语法层崩溃、没人接得住」的那一页
// （structured-output：`doc.md` 明写它连 `guard.block` 都没有，凭空补一条就改了业务语义）。
// 四种都必须「事件类型 + 字段」，没有一种允许「整条 trace 里含某段文本」。
type Evidence =
  | { type: 'guard.block'; rule: string }
  | { type: 'step'; name: string }
  | { type: 'note'; text: string }
  | { type: 'note'; textPrefix: string }

interface Expected {
  ok: { terminatedBy: TerminatedBy; marker: Evidence }
  fail: { terminatedBy: TerminatedBy; evidence: Evidence }
  // 多档页的**第二个失效面**（U13）：页 13 主档是分票（model-flake），silent 档是「全票一致但错」。
  // 有这一项的页，registry 里必须有同名档（下面的护栏按「有档 ⟺ 有金值」判）。
  silent?: { terminatedBy: TerminatedBy; evidence: Evidence }
}

// 按 pageId 键控：值全是跑事件流比出来的金值，不是从 fixtures 抄来的。
// 覆盖 registry 全 20 页（手写 17 + 框架 3：orchestrator-workers / supervisor / durable-run）。
// 只有 silent 档的页（routing / memory / hitl / rag / cost-budget）fail 位跑的是它的专项档：
// terminatedBy 仍是 completed，判据是质量门那条 guard.block。两档页（页 1 / 5 / 12 / 13 / 17）的
// 主档 fail 走 mechanism/model-flake，silent 侧另有 failSilent 专项档与 silent 金值。
// 页 18 / 19 / 20（业务组合场景）同样是两档：主档 = mechanism，专项档 = silent。
const EXPECTED: Record<string, Expected> = {
  'prompt-chaining': {
    ok: { terminatedBy: 'completed', marker: { type: 'step', name: '大纲：3 条' } },
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'checkpoint-failed' } },
  },
  routing: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: '退款工单已建 ticket=T-1042 [marker:路由完成]' } },
    fail: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:misrouted' } },
  },
  parallelization: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: '导语=导语：fact:复购率 42% 值得强调 [marker:归并完成]' } },
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'hidden-branch-dependency' } },
  },
  'orchestrator-workers': {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:归并通过 3 个子任务' } },
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'unplannable-subtasks' } },
  },
  'evaluator-optimizer': {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: '定稿：三个要点都在，补了例子 [marker:终稿 score=10]' } },
    // §1.1 的类型化证据：预算耗尽留的那条 guard.block，不是 error note 里的字符串
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'steps-over-max' } },
  },
  react: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:react 收尾 tool=lookup' } },
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'unverifiable-tool-result' } },
  },
  'structured-output': {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:structured 一轮通过' } },
    // 语法层：JSON.parse 抛错，本页**没有**任何 guard 接住（doc.md 的教学点就是这个）。
    // 证据只能是 runtime 收尾写的那条 note，前缀是本页自己包装的具名错误码 `json-parse-failed: `，
    // 后面跟着 SyntaxError 原文——所以此处是「类型 + 具名前缀」，不是整条 trace 的子串。
    fail: { terminatedBy: 'error', evidence: { type: 'note', textPrefix: 'error: json-parse-failed: ' } },
  },
  memory: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:记忆命中 7 天' } },
    fail: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:stale-memory' } },
  },
  guardrails: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:放行 ORD-1024 → 已受理' } },
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'stale-rule:order-id-format' } },
  },
  hitl: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:审批有驳回 1/5' } },
    fail: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:approval-fatigue' } },
  },
  supervisor: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:终稿 turns=2' } },
    // 框架页同样走 §1.1 的预算证据（18 次 handoff、1 次模型调用的典型坏法）
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'steps-over-max' } },
  },
  reflection: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:reflection 外部校验通过 轮=1' } },
    // 主档 fail（mechanism）：循环的唯一出口是裁判判通过，自评永不判通过 → 撞 §1.1 的预算证据
    // （与页 5 的同名档同形：guard.block{steps-over-max}，紧贴 runtime 的 error note 之前）。
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'steps-over-max' } },
    // 专项档 failSilent（silent）：跑完了、自评给满分，由末尾质量门拦下。
    silent: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:self-judge-no-signal' } },
  },
  'self-consistency': {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:self-consistency 票=16×2' } },
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'vote-disagreement' } },
    // §9.1 silent 形态：票全一致（相关样本）→ 流程 completed，只有质量门的独立算式拦下它。
    silent: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:unverified-consensus' } },
  },
  rag: {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:RAG 有据作答 数字=-' } },
    fail: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:unsupported-by-retrieval' } },
  },
  'durable-run': {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:durable-run 复原 fetch 续跑至 fetch/draft/review' } },
    // 复原失败是框架页里唯一「没有 guard.block」的失效形态：证据就是本页写明的那条定位 note，
    // 全文精确相等（重跑的步数变了就得改表，不能靠子串含混过去）。
    fail: { terminatedBy: 'error', evidence: { type: 'note', text: 'marker:durable-run 检查点不可解析 重跑 3 步' } },
  },
  'cost-budget': {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:成本口径 输入=1298 输出=54 合计=1352 预算=1500 段=5' } },
    fail: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:unmeasured-cost' } },
  },
  'loop-interop': {
    ok: { terminatedBy: 'completed', marker: { type: 'note', text: 'marker:loop-interop 回边 1 次 产能锁 1 次 工单 WO-2311' } },
    // 主档 fail（mechanism）：回边无上限 → 两个 loop 互相踢 → 撞 §1.1 的预算证据（与页 5/6/11/12 同名档同形）
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'steps-over-max' } },
    // 专项档 failSilent（silent）：台账读不回来 → 重入把产能锁再做一遍 → completed + 质量门
    silent: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:reentrant-duplicate' } },
  },
  'complaint-triage': {
    ok: {
      terminatedBy: 'completed',
      marker: { type: 'note', text: 'marker:complaint-triage 分诊=process-parameter 根因=setting-temp-low 变更=setting_temp 158→168 复算qc=22.2' },
    },
    // 主档 fail（mechanism）：信封自称已获审批、跳过 hitl 直接改参数 → guard 拦下后抛错
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'process-change-unapproved' } },
    // 专项档 failSilent（silent）：分诊进错队列 → completed + 质量门（工序表 vs 模型类别）
    silent: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:triage-misroute' } },
  },
  'procurement-sourcing': {
    ok: {
      terminatedBy: 'completed',
      marker: { type: 'note', text: 'marker:procurement 复算 S-A=17120 S-B=14720 S-C=14800 选中=S-B 信号=landed-cost' },
    },
    // 主档 fail（mechanism）：三个并行分支互相覆盖 → 3 家汇并成 1 家
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'hidden-branch-dependency' } },
    // 专项档 failSilent（silent）：阶梯档缺失 → 回退用自评分 → 选中被支配的 S-A，仍 completed
    silent: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:dominated-choice' } },
  },
  'equipment-triage': {
    ok: {
      terminatedBy: 'completed',
      marker: { type: 'note', text: 'marker:equipment-triage 诊断=BRG-WEAR 备件=bearing-6204x2 恢复自=record 领料=1 次 调度=WO-2601-0318' },
    },
    // 主档 fail（mechanism）：检查点写成一句人话 → 解析不出进度 → 抛错
    fail: { terminatedBy: 'error', evidence: { type: 'guard.block', rule: 'checkpoint-unparsable' } },
    // 专项档 failSilent（silent）：台账键不一致 → 恢复时又领一次备件 → completed + 质量门
    silent: { terminatedBy: 'completed', evidence: { type: 'guard.block', rule: 'quality-gate:duplicate-parts' } },
  },
}

// 类型化匹配：先比事件类型，再比该类型的字段（精确相等或具名前缀）。没有「整条 trace」这条通道。
function matchesEvidence(e: Ev, want: Evidence): boolean {
  if (e.type !== want.type) return false
  if (want.type === 'guard.block') return e.rule === want.rule
  if (want.type === 'step') return e.name === want.name
  if ('textPrefix' in want) return typeof e.text === 'string' && e.text.startsWith(want.textPrefix)
  return e.text === want.text
}

const countEvidence = (events: Ev[], want: Evidence) => events.filter((e) => matchesEvidence(e, want)).length

const showEvidence = (w: Evidence): string => {
  if (w.type === 'guard.block') return `${w.type}{rule:'${w.rule}'}`
  if (w.type === 'step') return `${w.type}{name:'${w.name}'}`
  if ('textPrefix' in w) return `${w.type}{text ^= '${w.textPrefix}'}`
  return `${w.type}{text:'${w.text}'}`
}

const hasNote = (events: Ev[], needle: string) => events.some((e) => e.type === 'note' && String(e.text).includes(needle))

describe('门 2b：scenario:fixture-marker（全 20 页 ok / fail 两态）', () => {
  for (const s of scenarios) {
    it(`${s.id} · ok 态：completed + 本页 ok marker + 契约干净`, async () => {
      const expected = EXPECTED[s.id]
      expect(expected, `registry 里的 ${s.id} 缺少期望值条目`).toBeDefined()
      const trace = await runScenario(s, 'ok')
      expect(trace.terminatedBy).toBe('completed')
      expect(trace.terminatedBy).toBe(expected.ok.terminatedBy)
      const hits = countEvidence(trace.events, expected.ok.marker)
      expect(hits, `ok 态应恰有一条 ${showEvidence(expected.ok.marker)}，实际 ${hits} 条；事件流=${JSON.stringify(trace.events)}`).toBe(1)
      expect(validate(trace, trace.declared)).toEqual([])
      expect(hasNote(trace.events, FALLBACK_MARKER), '该页 fixture 没命中，落到了全局兜底').toBe(false)
      expect(trace.events.every((e) => e.cost_measured !== true)).toBe(true)
    })

    it(`${s.id} · fail 态：精确 terminatedBy + 类型化证据 + 契约干净（坏得对）`, async () => {
      const expected = EXPECTED[s.id]
      expect(expected, `registry 里的 ${s.id} 缺少期望值条目`).toBeDefined()
      const trace = await runScenario(s, 'fail')
      expect(trace.terminatedBy).toBe(expected.fail.terminatedBy)
      const hits = countEvidence(trace.events, expected.fail.evidence)
      expect(hits, `fail 态应恰有一条 ${showEvidence(expected.fail.evidence)}，实际 ${hits} 条；事件流=${JSON.stringify(trace.events)}`).toBe(1)
      // 异常路径最容易随手 emit 一个没进白名单的类型
      expect(validate(trace, trace.declared)).toEqual([])
      expect(hasNote(trace.events, FALLBACK_MARKER), '该页 fixture 没命中，落到了全局兜底').toBe(false)
      expect(trace.events.every((e) => e.cost_measured !== true)).toBe(true)
    })
  }

  // U13：silent 档金值。跑的是页面自己的专项档 fixture —— 证据必须落在「completed + 质量门」上，
  // 而不是「崩了」：silent 失效的危害恰恰是它看起来成功了。
  for (const s of scenarios.filter((x) => EXPECTED[x.id]?.silent)) {
    it(`${s.id} · silent 档：completed + 质量门证据 + 契约干净`, async () => {
      const expected = EXPECTED[s.id]
      const want = expected.silent
      expect(want, `registry 的 ${s.id} 缺 silent 金值`).toBeDefined()
      const trace = await runScenario(s, 'failSilent')
      expect(trace.terminatedBy).toBe(want!.terminatedBy)
      expect(trace.terminatedBy, 'silent 的定义是「跑完了但被质量门拦下」，completed 是它的一半').toBe('completed')
      const hits = countEvidence(trace.events, want!.evidence)
      expect(hits, `silent 档应恰有一条 ${showEvidence(want!.evidence)}，实际 ${hits} 条；事件流=${JSON.stringify(trace.events)}`).toBe(1)
      expect(validate(trace, trace.declared)).toEqual([])
      expect(hasNote(trace.events, FALLBACK_MARKER), '该页 fixture 没命中，落到了全局兜底').toBe(false)
      expect(trace.events.every((e) => e.cost_measured !== true)).toBe(true)
    })
  }

  // 护栏：期望表的键必须与 registry 的 id 集合严格相等。
  // 少一条 = 新增页静默跳过断言；多一条 = 页面被删了期望值还留着骗人。
  it('期望表与 registry 的页面集合一一对应', () => {
    const registryIds = scenarios.map((s) => s.id).sort()
    const tableIds = Object.keys(EXPECTED).sort()
    expect(tableIds).toEqual(registryIds)
  })

  // 护栏：silent 档「有档 ⟺ 有金值」。只有一边有，就是「跑了档没人断言」或「断言指向不存在的档」。
  it('silent 金值与 registry 的 failSilent 档一一对应', () => {
    for (const s of scenarios) {
      const hasTone = s.fixtures.failSilent !== undefined
      const hasGold = EXPECTED[s.id]?.silent !== undefined
      expect(hasGold, `${s.id}: registry failSilent=${hasTone} / 金值 silent=${hasGold}（必须同时存在或同时缺席）`).toBe(hasTone)
    }
  })

  // 护栏：证据形状只许 §2b 点名的那几种，禁止退回「整条 trace 含子串」。
  it('证据形状白名单：没有 substring 通道', () => {
    const shapes = new Set<string>()
    for (const { ok, fail } of Object.values(EXPECTED)) {
      for (const w of [ok.marker, fail.evidence]) {
        shapes.add(w.type)
        const keys = Object.keys(w).filter((k) => k !== 'type').sort()
        expect(keys, `证据 ${showEvidence(w)} 的字段必须是「类型 + 一个字段」`).toHaveLength(1)
        expect(['rule', 'name', 'text', 'textPrefix'], `证据字段 ${keys.join(',')} 不在白名单`).toContain(keys[0])
      }
    }
    expect([...shapes].sort()).toEqual(['guard.block', 'note', 'step'])
  })
})

describe('scenario:no-maxsteps-in-source —— 页面源码里不许出现 maxSteps（静态门）', () => {
  const root = join(process.cwd(), 'src/scenarios')
  // 扩展点声明文件（`stacks/<stack>/extension-points.ts`）不是页面源码：零 import、零运行时、刻意不进
  // registry（进了 registry 就会被 vite 打进产物）。所以把它从「有实现没进 registry」的判据里剔除 ——
  // 它的守卫是独立的 `tests/extension-points.test.ts`：12 块 id 与 docs 矩阵一致、每块声明了接口、
  // 文件零 import、且没有任何 `src/**` 模块引用它。剔除只针对这一个文件名，其余散落源码照样红。
  const files = readdirSync(root, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.ts') && !f.includes('fixtures') && !f.endsWith('/extension-points.ts'))

  // §1.2：分母由**被保护对象**决定，不由扫描器自己报。
  // 「扫了 N 个文件」若只断言 N > 0，扫描器少扫一页（或扫了个空目录）照样绿 —— 自证不了任何事。
  // 分母仍然由**被保护对象**决定，但双栈（K7）后一页不再只有一份源码：
  // 页根 `scenario.ts`（两栈共用的业务核心）+ 每栈自己的 `stacks/<stack>/scenario.ts`。
  // 所以判据从「文件数 == 页数」换成「扫描集合 ⊇ 每页登记的每一个栈文件，且没有漏登记的散落文件」：
  //   · 少一页 / 少一栈 / 栈里多了个没人登记的文件，三种漂移都红；
  //   · 每个 registry 页的页根 scenario.ts 仍必须被扫到（静态门漏页照样红）。
  it(`扫了 ${files.length} 个页面源码文件 = registry 登记的页根 + 栈文件全集`, () => {
    const expected = new Set<string>()
    for (const s of scenarios) {
      const rootFile = files.find((f) => f.endsWith(`/${s.id}/scenario.ts`))
      expect(rootFile, `registry 页 ${s.id} 的页根 scenario.ts 没被扫到（静态门漏页）`).toBeTruthy()
      const pageDir = String(rootFile).replace(/\/scenario\.ts$/, '')
      expected.add(String(rootFile))
      for (const [stackId, stack] of Object.entries(s.stacks)) {
        for (const rel of Object.keys(stack.files)) {
          const full = `${pageDir}/${rel}`
          expect(files, `${s.id}/${stackId}: 栈文件 ${rel} 没被扫到（静态门漏栈）`).toContain(full)
          expected.add(full)
        }
      }
    }
    const stray = files.filter((f) => !expected.has(f))
    expect(stray, `扫描集合里有 ${stray.length} 个没人登记的文件：多出来的源码 = 有实现没进 registry`).toEqual([])
  })

  it('扫到的页面源码里没有 maxSteps', () => {
    const offenders = files.filter((f) => /\bmaxSteps\b/.test(readFileSync(join(root, f), 'utf8')))
    expect(offenders).toEqual([])
  })
})

describe('成本口径：唯一实现 + 金值，不靠测试自己复算', () => {
  const crafted: Ev[] = [
    { type: 'llm.call', model: 'mock', promptChars: 10 },
    { type: 'llm.result', model: 'mock', outputChars: 5, cost_measured: false },
    { type: 'llm.call', model: 'mock', promptChars: 20 },
    { type: 'llm.result', model: 'mock', outputChars: 10, cost_measured: false },
  ]

  it('charRatio：总字符 / 单次基线，一位小数', () => {
    expect(costRatio(crafted)).toEqual({ calls: 2, promptChars: 30, outputChars: 15, charRatio: 3 })
  })

  it('分母钉死为第一次调用：多算一轮基线不变，分子才变', () => {
    const more = [...crafted, { type: 'llm.call', model: 'mock', promptChars: 20 }, { type: 'llm.result', model: 'mock', outputChars: 10, cost_measured: false }]
    const snap = costRatio(more)
    expect(snap.charRatio).toBe(5) // 75/15，分母仍是第一次调用
    expect(snap.promptChars).toBe(50)
  })

  it('页面上的倍数必须能由事件流重算（本页 ok 态金值）', async () => {
    const s = scenarios[0]
    const trace = await runScenario(s, 'ok')
    // 金值手算：4 次调用（1 次条款盘点 + 3 次条款审阅），prompt 合计 888、output 合计 198，
    // 基线 = 第一次调用（条款盘点的 promptChars + outputChars）→ (888+198) ÷ 基线 = 2.6（一位小数）。
    // ⚠ 提示词改文案（C5b1 合同审阅场景）后这两个数跟着变：它们量的是本页的真实调用规模，不是常量。
    expect(costRatio(trace.events)).toEqual({ calls: 4, promptChars: 888, outputChars: 198, charRatio: 2.6 })
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════
// 门 2b 两桶审计（2026-11-23 转正）+ 门 5 的注入档替代判据
//
// 两桶的**唯一真源是文档**：`docs/acceptance-gates.md` §2b.1 的那张 20 行表。本文件只**解析**它，
// 代码里不留 `new Set([...])` 这种报废桶副本 —— 同一事实两处维护，一处改了另一处漂，
// 正是 `5ce8a0d` 废掉的 `SCOPE_EXPANSIONS` 反模式。
// 机器真源（`src/registry/fail-fixtures.json`）在这四条里只当**对照**：
// 表里 `fail_kind` 真是 `model-flake` 的才许进报废桶，文档里的标签也必须真的存在于该表。
// ═══════════════════════════════════════════════════════════════════════════════════════════

type Bucket = 'retained' | 'retired'
interface BucketRow {
  pageId: string
  tag: string
  /** 文档里写的 `fail_kind`（`null` 表示该页 JSON 没这一项，§2b 判 mechanism）。 */
  kind: string | null
  bucket: Bucket
}

/** 门的规格真源（与 tests/gate7-scope.test.ts 同一路径常量名）。 */
const GATES_DOC = join(process.cwd(), 'docs/acceptance-gates.md')

/** 解析 §2b.1 的表格行（与 tests/gate7-scope.test.ts 解析 §7 白名单同一写法：文档是规格，测试解析规格）。 */
function readBucketRows(): BucketRow[] {
  const doc = readFileSync(GATES_DOC, 'utf8')
  const at = doc.indexOf('### 2b.1')
  if (at < 0) throw new Error('docs/acceptance-gates.md 里找不到 `### 2b.1` 两桶审计归档（表被删了？）')
  const rest = doc.slice(at)
  const next = rest.search(/\n## /) // 下一节标题
  const section = next < 0 ? rest : rest.slice(0, next)
  const rows: BucketRow[] = []
  for (const line of section.split('\n')) {
    // 只认「页 id / 标签都是行内代码 + fail_kind 单元格以行内代码开头」的行：
    // 表头、分隔行与说明文字自然落选；`supervisor` 那行的 kind 单元格还带一句括号注释（`null`（§2b 判 mechanism）），
    // 所以这里只取**开头**那个行内代码，不要求整格都是代码。
    const m = line.match(/^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|/)
    if (!m) continue
    const cells = line.split('|').map((c) => c.trim())
    const km = (cells[3] ?? '').match(/^`([^`]+)`/)
    if (!km) continue
    const bucketCell = cells[6] ?? '' // '| a | b | c | d | e | f | g |' → cells[1..7]
    const bucket: Bucket | null = bucketCell.includes('报废') ? 'retired' : bucketCell === '保留' ? 'retained' : null
    if (!bucket) throw new Error(`§2b.1 的 ${m[1]}/${m[2]} 桶列既不是「保留」也不是「报废」：${bucketCell}`)
    rows.push({ pageId: m[1], tag: m[2], kind: km[1] === 'null' ? null : km[1], bucket })
  }
  return rows
}

describe('门 2b 两桶审计：文档 §2b.1 是唯一真源', () => {
  const FAIL_MAP = JSON.parse(readFileSync(join(process.cwd(), 'src/registry/fail-fixtures.json'), 'utf8')) as {
    pages: Record<string, { tags: Record<string, { fail_kind?: string }> }>
  }
  const kindOf = new Map<string, string | null>(
    Object.entries(FAIL_MAP.pages).flatMap(([pageId, page]) =>
      Object.entries(page.tags).map(([tag, e]): [string, string | null] => [`${pageId}/${tag}`, e.fail_kind ?? null]),
    ),
  )
  const rows = readBucketRows()

  it('覆盖全集：每页恰好一行（少一行 = 有一条 fail 态没归桶，多一行 = 有幽灵页）', () => {
    const pages = Object.keys(FAIL_MAP.pages)
    expect(rows.length, `§2b.1 有 ${rows.length} 行，fail-fixtures 有 ${pages.length} 页`).toBe(pages.length)
    expect([...new Set(rows.map((r) => r.pageId))].sort()).toEqual([...pages].sort())
    // 每页只能有一行：同一页两行 = 桶归属出现歧义（两条相反的判断都能「通过」）
    const dup = [...new Set(rows.map((r) => r.pageId))].filter((p) => rows.filter((r) => r.pageId === p).length > 1)
    expect(dup, '这些页在 §2b.1 里出现了不止一行').toEqual([])
  })

  it('报废桶里的每一条都是 model-flake（理由与结构一致，不是随手挑的）', () => {
    const retired = rows.filter((r) => r.bucket === 'retired')
    // 分母护栏：报废桶被清空时上面的循环会「全绿」，而清空本身要么有依据、要么是改坏了。
    expect(retired.length, '报废桶空了：要么真没有 model-flake 了，要么表被改坏').toBeGreaterThan(0)
    for (const r of retired) {
      expect(
        kindOf.get(`${r.pageId}/${r.tag}`),
        `${r.pageId}/${r.tag} 进报废桶的唯一理由是「同输入两次模型行为不同」，fail_kind 必须是 model-flake`,
      ).toBe('model-flake')
    }
  })

  it('保留桶里不许有 model-flake（否则就是「主张报废了却还留着」）', () => {
    const leaked = rows.filter((r) => r.bucket === 'retained' && kindOf.get(`${r.pageId}/${r.tag}`) === 'model-flake')
    expect(
      leaked.map((r) => `${r.pageId}/${r.tag}`),
      '这些标签是 model-flake，按文档自己的桶判据必须进报废桶',
    ).toEqual([])
  })

  it('文档里的每个标签在 fail-fixtures 表里都存在，且 fail_kind 两处一致', () => {
    for (const r of rows) {
      const key = `${r.pageId}/${r.tag}`
      expect(kindOf.has(key), `§2b.1 写了 ${key}，但 fail-fixtures.json 里没有这条（表与机器真源分家了）`).toBe(true)
      expect(r.kind, `${key} 的 fail_kind：文档写 ${r.kind}，机器真源写 ${kindOf.get(key) ?? 'null'}`).toBe(
        kindOf.get(key) ?? null,
      )
    }
  })
})

describe('门 5 的替代判据：注入档两次跑逐字段等值（零模型调用）', () => {
  // 门 5 的「同 code 两次等值」在真模型下必不成立（§5.2），但**注入档**里它仍成立且必须有：
  // 故障是确定的，两次跑就必须一模一样 —— 这是「注入式」这三个字唯一能被验证的方式。
  it('每页每档跑两次：events 与 terminatedBy 逐字段相等', async () => {
    const tones = ['ok', 'fail', 'failSilent'] as const
    let combos = 0
    for (const s of scenarios) {
      for (const tone of tones) {
        if (!s.fixtures[tone]) continue
        const a = await runScenario(s, tone)
        const b = await runScenario(s, tone)
        expect(b.events, `${s.id}/${tone}：注入档两次跑事件流不等 —— 故障不是确定性的`).toEqual(a.events)
        expect(b.terminatedBy, `${s.id}/${tone}：两次 terminatedBy 不等`).toBe(a.terminatedBy)
        combos += 1
      }
    }
    // 分母护栏：一页都没跑（例如 fixtures 全被删）时上面的循环会「全绿」。
    expect(combos, '一档都没跑 = 这条判据没有对象').toBeGreaterThan(scenarios.length)
  }, 120_000)
})