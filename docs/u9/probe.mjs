#!/usr/bin/env node
// U9 设计卡探针 —— A13「model-flake 必须有可判别的对照证据」的**判别器参考实现** + 红绿对照。
//
// 它回答的是设计问题，不是产品问题：给定一对假 trace（同页、两档、各跑一次），
// 「差异恰好等于声明」这条判据到底判不判得动、会不会被廉价差异骗过去。
//
// 约束（与卡一致）：
//   · 只用假 trace 对象，不 import 仓库任何代码、不依赖 vitest、不改测试基线；
//   · 判别器闭集与 src/runtime/events.schema.json 的现有字段对齐（本文件里只有一份定义）；
//   · 退出码 0 = 全部用例结论与预期一致；1 = 有结论不符（探针自证非空转用 --mutate）。
//
// 用法：
//   node docs/u9/probe.mjs            # 三组验收对照 + 两组附加自检
//   node docs/u9/probe.mjs --mutate   # 故意把第③组的预期写反 → 必须 EXIT 1（证明探针不是打印常量）
//
// 判据（与 docs/u9/README.md §2/§3 同一份文字）：
//   判别器闭集 D ∈ {terminatedBy, event-count:<结构事件类型>, guard.block.rule, outputChars}
//     · event-count 只数**结构事件**，note / run.start / run.end 不计；
//     · 非法判别器（含 note.text / event-count:note / 整条 trace 深比较）→ 拒。
//   同输入：两条 trace 的 llm.call.promptChars 序列**公共前缀长度 ≥ 1**（逐项相等）。
//   判定：D = ∅ → 拒（pair-identical）；D ≠ 声明 → 拒（pair-undeclared）；
//         声明里没有结构判别器 → 拒（pair-weak）；其余 → 过。

// ── 闭集定义（唯一一处）─────────────────────────────────────────────────────
/** 计数类判别器覆盖的事件类型：只数结构事件。note 是诊断通道，run.start/run.end 恒为 1，都不计。 */
const COUNTED_EVENT_TYPES = [
  'step',
  'llm.call',
  'llm.result',
  'tool.call',
  'tool.result',
  'handoff',
  'memory.write',
  'memory.read',
  'hitl.ask',
  'hitl.answer',
  'guard.block',
]
const STRUCTURAL_DISCRIMINATORS = new Set([
  'terminatedBy',
  'guard.block.rule',
  ...COUNTED_EVENT_TYPES.map((t) => `event-count:${t}`),
])
/** outputChars 是**辅助**判别器：不许单独声明（多一个字符就算抖动）。 */
const ALL_DISCRIMINATORS = new Set([...STRUCTURAL_DISCRIMINATORS, 'outputChars'])

// ── 判别器取值 ───────────────────────────────────────────────────────────────
const eventsOf = (trace) => (Array.isArray(trace?.events) ? trace.events : [])
const countOf = (trace, type) => eventsOf(trace).filter((e) => e.type === type).length

/** guard.block 的 rule **集合**（不是序列、不是计数）：顺序不同不算差异。 */
function ruleSetOf(trace) {
  const rules = eventsOf(trace)
    .filter((e) => e.type === 'guard.block' && typeof e.rule === 'string' && e.rule.trim() !== '')
    .map((e) => e.rule)
  return [...new Set(rules)].sort()
}

function outputCharsOf(trace) {
  return eventsOf(trace)
    .filter((e) => e.type === 'llm.result' && Number.isFinite(e.outputChars))
    .reduce((n, e) => n + e.outputChars, 0)
}

/** 同输入判据的原料：llm.call.promptChars 序列。 */
const promptSeqOf = (trace) =>
  eventsOf(trace)
    .filter((e) => e.type === 'llm.call')
    .map((e) => e.promptChars)

/** 两个序列的公共前缀长度（逐项严格相等）。 */
function commonPrefixLength(a, b) {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i] === b[i]) i += 1
  return i
}

/** 在闭集上算差异集合（排序后的判别器 id 数组）。∅ 表示两档在任何判别器上都一样。 */
function diffSet(a, b) {
  const out = []
  if (a.terminatedBy !== b.terminatedBy) out.push('terminatedBy')
  if (JSON.stringify(ruleSetOf(a)) !== JSON.stringify(ruleSetOf(b))) out.push('guard.block.rule')
  if (outputCharsOf(a) !== outputCharsOf(b)) out.push('outputChars')
  for (const t of COUNTED_EVENT_TYPES) {
    if (countOf(a, t) !== countOf(b, t)) out.push(`event-count:${t}`)
  }
  return out.sort()
}

const sameInput = (a, b) => commonPrefixLength(promptSeqOf(a), promptSeqOf(b)) >= 1
const eqSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

// ── 判定函数：A13 的参考实现 ────────────────────────────────────────────────
/**
 * @param {{also?: string, diverges?: string[]}} entry 登记表条目（只用到 also / diverges）
 * @param {object} primary 标签绑定的那一档 trace（entry.fixture）
 * @param {object} also    对照档 trace（entry.also）
 */
function checkPair(entry, primary, also) {
  const declared = Array.isArray(entry?.diverges) ? [...entry.diverges].sort() : []
  const reject = (code, why, extra = {}) => ({ verdict: '拒', code, why, declared, ...extra })

  if (!primary || !also) return reject('fixture.no-evidence', '两档里至少一档没有 trace：没跑过就没有对照')
  if (!entry?.also) return reject('fixture.flake-pair', '条目没有 also：单档只有声明，没有对照')
  if (declared.length === 0) return reject('fixture.flake-pair', '条目没有 diverges：差异没有声明，等于没说的话就不算证据')
  const unknown = declared.filter((id) => !ALL_DISCRIMINATORS.has(id))
  if (unknown.length > 0) {
    return reject('fixture.pair-weak', `diverges 含闭集外的判别器 ${JSON.stringify(unknown)}（note.text / event-count:note / 整条 trace 深比较一律不合法）`)
  }

  if (!sameInput(primary, also)) {
    const pa = promptSeqOf(primary)
    const pb = promptSeqOf(also)
    return reject(
      'fixture.pair-input',
      `同输入不成立：promptChars 公共前缀 = ${commonPrefixLength(pa, pb)}（首问就不同）primary=[${pa.join(',')}] also=[${pb.join(',')}]`,
    )
  }

  const D = diffSet(primary, also)
  if (D.length === 0) {
    return reject('fixture.pair-identical', '两档在闭集判别器上完全一致：抖动是声明出来的，不是跑出来的', { D })
  }
  if (!eqSet(D, declared)) {
    return reject(
      'fixture.pair-undeclared',
      `差异集合必须**恰好等于**声明：实际 D=[${D.join(',')}]，声明 diverges=[${declared.join(',')}]（缺的补上、多的删掉，照抄本行即可）`,
      { D },
    )
  }
  if (!declared.some((id) => STRUCTURAL_DISCRIMINATORS.has(id))) {
    return reject('fixture.pair-weak', '声明的判别器里没有结构判别器（只有 outputChars）：多一个字符就算抖动', { D })
  }
  return { verdict: '过', code: 'ok', why: `差异恰好等于声明：D=[${D.join(',')}]`, declared, D }
}

// ── 假 trace 构造（形状与 events.schema.json 一致）────────────────────────────
const ev = {
  start: () => ({ type: 'run.start', runId: 1 }),
  step: (name) => ({ type: 'step', name }),
  call: (promptChars) => ({ type: 'llm.call', model: 'mock', promptChars }),
  result: (outputChars) => ({ type: 'llm.result', model: 'mock', outputChars, cost_measured: false }),
  tool: (tool, argsShape) => ({ type: 'tool.call', tool, argsShape }),
  toolRes: (tool, ok = true) => ({ type: 'tool.result', tool, ok }),
  guard: (rule) => ({ type: 'guard.block', rule }),
  note: (text) => ({ type: 'note', text }),
  end: (terminatedBy) => ({ type: 'run.end', terminatedBy }),
}
const mkTrace = (tone, terminatedBy, body) => ({
  tone,
  terminatedBy,
  events: [ev.start(), ...body, ev.end(terminatedBy)],
})

/** 页 6 形态：同一次提问，模型选了不同的工具。 */
const reactPickLookup = () =>
  mkTrace('fail', 'completed', [
    ev.step('think'),
    ev.call(128),
    ev.result(37),
    ev.tool('lookup', 'query'),
    ev.toolRes('lookup'),
    ev.note('tool-result verified'),
    ev.step('verify'),
  ])
const reactPickCalculator = () =>
  mkTrace('failToolFlip', 'error', [
    ev.step('think'),
    ev.call(128), // 第一问同一份 prompt：128 = 128
    ev.result(41),
    ev.tool('calculator', 'expression'),
    ev.toolRes('calculator'),
    ev.guard('unverifiable-tool-result'),
  ])

// ── 五组对照 ─────────────────────────────────────────────────────────────────
const PAIR = { also: 'failToolFlip' }
const D_OF_PAIR = diffSet(reactPickLookup(), reactPickCalculator())

const cases = [
  {
    // ① 两档结局相同（只差 note 文案与 simulated-latency 这类诊断 note）
    label: '① pair 两档结局相同 → 拒',
    entry: { also: 'failToolFlip', diverges: ['terminatedBy'] },
    primary: mkTrace('fail', 'completed', [
      ev.step('think'),
      ev.call(64),
      ev.result(12),
      ev.note('simulated-latency=120ms'),
      ev.note('tool-result verified'),
    ]),
    also: mkTrace('failToolFlip', 'completed', [
      ev.step('think'),
      ev.call(64),
      ev.result(12),
      ev.note('simulated-latency=120ms'),
      ev.note('工具结果已核对'), // 文案不同 —— 但 note.text 不是判别器
    ]),
    expect: { verdict: '拒', code: 'fixture.pair-identical' },
  },
  {
    // ② 有差异，但条目里没有声明
    label: '② 有差异但未在条目里声明 → 拒',
    entry: { ...PAIR }, // 没有 diverges
    primary: reactPickLookup(),
    also: reactPickCalculator(),
    expect: { verdict: '拒', code: 'fixture.flake-pair' },
  },
  {
    // ③ 差异与声明一致（声明 = 探针算出的实际差异集合）
    label: '③ 差异与声明一致 → 过',
    entry: { ...PAIR, diverges: D_OF_PAIR },
    primary: reactPickLookup(),
    also: reactPickCalculator(),
    expect: { verdict: '过', code: 'ok' },
  },
  {
    // 附 1：首问 promptChars 就不同 —— 不是同输入对照
    label: '附1 首问 prompt 长度不同（不是同输入）→ 拒',
    entry: { ...PAIR, diverges: D_OF_PAIR },
    primary: reactPickLookup(),
    also: (() => {
      const t = reactPickCalculator()
      t.events = t.events.map((e) => (e.type === 'llm.call' ? { ...e, promptChars: 96 } : e))
      return t
    })(),
    expect: { verdict: '拒', code: 'fixture.pair-input' },
  },
  {
    // 附 2：只声明 outputChars —— 弱对照
    label: '附2 只声明 outputChars（弱对照）→ 拒',
    entry: { also: 'failLonger', diverges: ['outputChars'] },
    primary: mkTrace('fail', 'completed', [ev.step('think'), ev.call(64), ev.result(12)]),
    also: mkTrace('failLonger', 'completed', [ev.step('think'), ev.call(64), ev.result(13)]),
    expect: { verdict: '拒', code: 'fixture.pair-weak' },
  },
  {
    // 附 3：声明漏了一项 —— 差异必须恰好等于声明，不许「多声明少声明都算过」
    label: '附3 声明漏掉实际差异（outputChars）→ 拒',
    entry: { ...PAIR, diverges: D_OF_PAIR.filter((id) => id !== 'outputChars') },
    primary: reactPickLookup(),
    also: reactPickCalculator(),
    expect: { verdict: '拒', code: 'fixture.pair-undeclared' },
  },
]

// ── 跑 ───────────────────────────────────────────────────────────────────────
const mutate = process.argv.includes('--mutate')

console.log('U9/A13 探针 —— 判别器闭集（结构）：terminatedBy | event-count:<结构类型> | guard.block.rule')
console.log(`                    辅助：outputChars（不得单独声明）  计数口径排除：note / run.start / run.end`)
console.log('同输入判据：两档 llm.call.promptChars 序列公共前缀长度 ≥ 1')
console.log('')

let failed = 0
cases.forEach((c, i) => {
  const got = checkPair(c.entry, c.primary, c.also)
  // --mutate：把第③组（索引 2）的预期写成相反的，用来证明本探针的判定不是打印常量。
  const expect = mutate && i === 2 ? { verdict: '拒', code: 'fixture.pair-identical' } : c.expect
  const ok = got.verdict === expect.verdict && got.code === expect.code
  if (!ok) failed += 1
  const tag = ok ? '（预期一致）' : `（预期不符：want ${expect.verdict}/${expect.code}）`
  const detail = got.D && got.D.length > 0 ? ` D=[${got.D.join(',')}]` : got.D ? ' D=∅' : ''
  console.log(`${c.label} [${got.code}]${detail}  ${tag}`)
  if (!ok) console.log(`    ↳ ${got.why}`)
  if (i === 2 && mutate) console.log('    ↳ --mutate 已生效：第③组预期被写反')
})

console.log('')
if (failed === 0) {
  console.log(`全部 ${cases.length} 组结论与预期一致 → EXIT 0${mutate ? '' : '（三组验收对照：①②拒 / ③过）'}`)
  process.exit(0)
}
console.log(`${failed} 组与预期不符 → EXIT 1`)
process.exit(1)