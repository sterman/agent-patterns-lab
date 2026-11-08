// 门 6 · fail fixture 档：把 catalog §3 / §9.1 的硬约束接上机器。
// 「每个标签必须在**该页 fixture 表**里有至少一个可触发的 fail fixture，其事件流出现与标签对应的证据」
//
// 四件事分开做，出问题时能指到具体是哪一件：
//   1. 表形状      —— 映射表自身合法（纯数据校验，不跑代码）
//   2. 覆盖        —— doc.md 的标签 ↔ 映射表条目，双向不多不少（纯数据校验）
//   3. 分档        —— 条目按 fail_kind 分支：silent 走「跑通但被质量门拦下」，其余走「没跑完」；
//                     mechanism 还要有一条能指出「怎么坏的」定位证据（A12）
//   4. 证据        —— 真的把 fail fixture 跑起来，在事件流里找证据（要跑页面的真实代码）
//   5. 对照        —— model-flake 的证据是**两条 trace 之间的关系**（A13）：同页两档各跑一次，
//                     差异必须落在判别器闭集内、且恰好等于条目声明的 diverges
//
// 证据只认事件（terminatedBy / guard.block / note）。fixture 里的 `expect` 字段一律不采信：
// 那是「声明」，不是「演示」—— 只声明知道它会坏、没演示它会坏，正是这条硬约束要消灭的形态。
export const FAIL_FIXTURE_KINDS = ['terminatedBy', 'guard.block', 'note']
// 只认 fail 档：ok 档跑通证明不了「它会坏」。
// A11：档名不再是闭集，而是**形态**校验 —— `fail` = 通用档，`failSilent` / `failGuard` = 该页专项档。
// 档名必须与页面 fixtures.ts 的导出同名（同名才跑得起来，跑不起来由 fixture.run-failed 报）。
// ok 一类不 share 这个前缀，仍被挡在外面。
export const FIXTURE_TONE_RE = /^fail[A-Za-z0-9]*$/
/** 通用档：所有页共有的那一份 fail fixture。多档页里它是兜底，不是专项档。 */
const GENERIC_TONE = 'fail'
const PAGE_RUNTIMES = ['hand-written', 'framework']
// 与 doc.md 的 fail_kind 同一套值（catalog §9）。
const FAIL_KINDS = ['mechanism', 'model-flake', 'silent']
// silent 形态的质量门前缀（catalog §9.1：guard.block{quality-gate:*}）。
const SILENT_RULE_PREFIX = 'quality-gate:'

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string' && v.trim() !== ''
/** 档名形态合法（fail 前缀），且不是通用档 —— 即该页专项档。 */
const isSpecialTone = (v) => isStr(v) && FIXTURE_TONE_RE.test(v) && v !== GENERIC_TONE

// ── A13：对照证据（pair）的判别器闭集 ────────────────────────────────────────
// 判别器 = 两条 trace 之间**可以合法地「不同」**的那几件事。取值全部落在现有事件字段与事件计数上
// （零 schema 变更）。定义只此一处：门、用例与报错文案共用，避免「文案列了闭集、代码比的是别的」。
//
// 计数只数**结构事件**：note 是诊断通道（simulated-latency / fallback / runtime 的 error 前缀句
// 都在这条通道上），它的差异可能来自诊断而不是行为；run.start / run.end 每份合法 trace 恒各 1 条，
// 差异只意味着 trace 被截断/损坏，不是行为差异。见 docs/u9/README.md §2。
export const FLAKE_COUNTED_EVENT_TYPES = [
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
/** 结构判别器：能独立支撑「抖动」的差异维度。 */
const STRUCTURAL_DISCRIMINATORS = new Set([
  'terminatedBy',
  'guard.block.rule',
  ...FLAKE_COUNTED_EVENT_TYPES.map((t) => `event-count:${t}`),
])
/** outputChars 是**辅助**判别器：它证明「模型输出变了」，但不得单独声明（多一个字符就算抖动）。 */
const AUXILIARY_DISCRIMINATORS = new Set(['outputChars'])
/** 合法判别器的全集（闭集）。不在里面的 id 一律 `fixture.pair-weak`。 */
export const FLAKE_DISCRIMINATORS = new Set([...STRUCTURAL_DISCRIMINATORS, ...AUXILIARY_DISCRIMINATORS])

const eventsOf = (trace) => (Array.isArray(trace?.events) ? trace.events : [])
const countOf = (trace, type) => eventsOf(trace).filter((e) => isObj(e) && e.type === type).length
/** guard.block 的 rule 取**集合**（去重 + 排序）：顺序不同不算差异，重复拦同一 rule 也不算。 */
const ruleSetOf = (trace) => {
  const rules = eventsOf(trace)
    .filter((e) => isObj(e) && e.type === 'guard.block' && isStr(e.rule))
    .map((e) => e.rule)
  return [...new Set(rules)].sort()
}
const outputCharsOf = (trace) =>
  eventsOf(trace)
    .filter((e) => isObj(e) && e.type === 'llm.result' && Number.isFinite(e.outputChars))
    .reduce((n, e) => n + e.outputChars, 0)
/**
 * 同输入判据的原料：`llm.call.promptHash` 序列（U11）。
 *
 * 为什么不是 `promptChars`：长度只到「等长」——等长异文、同长重排都会被判成同一次调用
 * （docs/acceptance-gates.md §6.0.1 U11 原样写着的洞）。promptHash 是输入内容的标识。
 * fail-closed：缺 promptHash 的位置记为 null，**不与任何值相等**（含另一个 null）——
 * 否则「两档都没发 hash」会以 `undefined === undefined` 判成同输入。
 */
const promptHashOf = (e) => (isObj(e) && isStr(e.promptHash) ? e.promptHash : null)
const promptSeqOf = (trace) => eventsOf(trace).filter((e) => isObj(e) && e.type === 'llm.call').map(promptHashOf)
/** 该 trace 里有没有至少一个真 hash（缺 hash 时用来把报错说清楚，而不是只说「前缀 = 0」）。 */
const hasPromptHash = (trace) => promptSeqOf(trace).some((h) => h !== null)
/** 两个序列的公共前缀长度（逐项严格相等；null 立刻截断）。 */
function commonPrefixLength(a, b) {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i] !== null && b[i] !== null && a[i] === b[i]) i += 1
  return i
}
/**
 * 在闭集上算两档的差异集合 D（排序后的判别器 id 数组）。∅ = 两档在任何判别器上都一样。
 * 与 docs/u9/probe.mjs 的 diffSet 判定等价（探针是设计卡的参考实现，落地实现以本函数为准）。
 */
export function diffSet(a, b) {
  const out = []
  if ((a?.terminatedBy ?? null) !== (b?.terminatedBy ?? null)) out.push('terminatedBy')
  if (JSON.stringify(ruleSetOf(a)) !== JSON.stringify(ruleSetOf(b))) out.push('guard.block.rule')
  if (outputCharsOf(a) !== outputCharsOf(b)) out.push('outputChars')
  for (const t of FLAKE_COUNTED_EVENT_TYPES) {
    if (countOf(a, t) !== countOf(b, t)) out.push(`event-count:${t}`)
  }
  return out.sort()
}
/** 同输入：两档 llm.call.promptHash 序列的公共前缀 ≥ 1（分歧点之前拿到的是同一份输入）。 */
export const sameInput = (a, b) => commonPrefixLength(promptSeqOf(a), promptSeqOf(b)) >= 1
const eqSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

/** doc.md 的 fail_kind 可以是单值或数组（catalog §9 允许一页多档）。 */
export const normalizeKinds = (v) => (Array.isArray(v) ? v.filter(isStr) : isStr(v) ? [v] : [])

/** 把一条证据描述成人话，报错和展示共用一份，避免「文案列了规则、代码比的是别的」。 */
export function describeEvidence(ev) {
  if (!isObj(ev)) return JSON.stringify(ev)
  if (ev.kind === 'terminatedBy') {
    if ('notEquals' in ev) return `terminatedBy ≠ ${ev.notEquals}`
    if ('equals' in ev) return `terminatedBy = ${ev.equals}`
  }
  if (ev.kind === 'guard.block') return `guard.block${ev.rule ? `{rule=${ev.rule}}` : ''}`
  if (ev.kind === 'note') return `note 含 ${JSON.stringify(ev.contains)}`
  return JSON.stringify(ev)
}

/** 一条证据是否成立。分散在别处的规则不许在这里重写一套。 */
export function evidenceHolds(ev, trace) {
  const events = trace.events ?? []
  if (ev.kind === 'terminatedBy') {
    return 'notEquals' in ev ? trace.terminatedBy !== ev.notEquals : trace.terminatedBy === ev.equals
  }
  if (ev.kind === 'guard.block') {
    // rule 精确匹配：前缀/子串一律不算（「有一种 guard 拦过」不是证据）。
    // A12 fail-closed：rule 缺失时**不成立**（不是「任意 guard 都算」）。
    // 两侧都要有 rule —— 只写 `e.rule === ev.rule` 时，两边都缺 rule 会以
    // `undefined === undefined` 假成立，等于给 `{kind:'guard.block'}` 空壳开后门。
    return isStr(ev.rule) && events.some((e) => e.type === 'guard.block' && e.rule === ev.rule)
  }
  if (ev.kind === 'note') {
    return events.some((e) => e.type === 'note' && String(e.text).includes(ev.contains))
  }
  return false
}

const hasTerminatedBy = (entry, pred) => (entry.evidence ?? []).some((ev) => isObj(ev) && ev.kind === 'terminatedBy' && pred(ev))
const hasSilentGate = (entry) =>
  (entry.evidence ?? []).some((ev) => isObj(ev) && ev.kind === 'guard.block' && isStr(ev.rule) && ev.rule.startsWith(SILENT_RULE_PREFIX))
/**
 * A12：**定位证据** —— 能指出「怎么坏的」的那一种：guard.block（rule 必填）或 note（contains 必填）。
 * 空壳 `{kind:'guard.block'}` / `{kind:'note'}` 不算：那是形状错（checkMapShape 报 fixture.evidence），
 * 这里再拒一次，免得它的「有病历无结论」形态被当成定位证据 —— 两道都要 fail-closed。
 */
const hasLocator = (entry) =>
  (entry.evidence ?? []).some(
    (ev) =>
      isObj(ev) &&
      ((ev.kind === 'guard.block' && isStr(ev.rule)) || (ev.kind === 'note' && isStr(ev.contains))),
  )

/** ① 表形状。JSON 没有行号语义，所以定位信息全在 field（JSON 路径）里，line 恒为 1。 */
export function checkMapShape(map, mapPath = 'src/registry/fail-fixtures.json') {
  const v = []
  const at = (field, message, code) => v.push({ file: mapPath, line: 1, field, message, code })
  if (!isObj(map) || !isObj(map.pages) || Object.keys(map.pages).length === 0) {
    at('pages', '映射表必须有非空的 pages 对象（页 id → { runtime, tags }）', 'fixture.map')
    return v
  }
  for (const [pageId, page] of Object.entries(map.pages)) {
    const p = `pages.${pageId}`
    if (!isObj(page)) {
      at(p, '页条目必须是对象 { runtime, tags }', 'fixture.map')
      continue
    }
    if (!PAGE_RUNTIMES.includes(page.runtime)) {
      at(`${p}.runtime`, `runtime 只能是 ${PAGE_RUNTIMES.join(' / ')}，收到 ${JSON.stringify(page.runtime)}（决定要不要注入 @langchain/langgraph）`, 'fixture.runtime')
    }
    if (!isObj(page.tags) || Object.keys(page.tags).length === 0) {
      at(`${p}.tags`, '页条目必须至少有一个标签（没有标签的页不该出现在这张表里）', 'fixture.map')
      continue
    }
    for (const [tag, entry] of Object.entries(page.tags)) {
      const t = `${p}.tags.${tag}`
      if (!isObj(entry)) {
        at(t, '标签条目必须是对象 { fixture, evidence, why?, fail_kind? }', 'fixture.map')
        continue
      }
      if (!isStr(entry.fixture) || !FIXTURE_TONE_RE.test(entry.fixture)) {
        at(
          `${t}.fixture`,
          `fixture 必须是 /^fail[A-Za-z0-9]*$/ 形态的档名，且与页面 fixtures.ts 的导出同名（fail = 通用档，failSilent / failGuard = 该页专项档）；收到 ${JSON.stringify(entry.fixture)}：ok 档跑通证明不了它会坏`,
          'fixture.tone',
        )
      }
      if ('why' in entry && !isStr(entry.why)) at(`${t}.why`, 'why 若要写必须是非空字符串（写清这个标签在这页怎么被触发）', 'fixture.map')
      if ('fail_kind' in entry) {
        const ks = Array.isArray(entry.fail_kind) ? entry.fail_kind : [entry.fail_kind]
        if (ks.length === 0 || ks.some((k) => !FAIL_KINDS.includes(k))) {
          at(`${t}.fail_kind`, `fail_kind 只能取 ${FAIL_KINDS.join(' / ')}（可数组），收到 ${JSON.stringify(entry.fail_kind)}`, 'fixture.evidence-kind')
        }
      }
      // A13.1 的形状半边：pair 字段长什么样在这一层判；「只准出现在含 model-flake 的条目上」
      // 需要页 doc 的 fail_kind（条目可以继承页级单值），那一半在 checkFlakePairs 里判。
      if ('also' in entry) {
        if (!isStr(entry.also) || !FIXTURE_TONE_RE.test(entry.also) || entry.also === entry.fixture) {
          at(
            `${t}.also`,
            `also 必须是 /^fail[A-Za-z0-9]*$/ 形态的**另一档**档名（对照档），且与页面 fixtures.ts 的导出同名；收到 ${JSON.stringify(entry.also)}（fixture=${JSON.stringify(entry.fixture)}）：与主档同名等于拿自己对照自己`,
            'fixture.flake-pair',
          )
        }
      }
      if ('diverges' in entry) {
        const d = entry.diverges
        if (!Array.isArray(d) || d.length === 0 || d.some((id) => !isStr(id))) {
          at(
            `${t}.diverges`,
            `diverges 必须是非空的判别器 id 字符串数组（取值见闭集 ${[...FLAKE_DISCRIMINATORS].join(' / ')}）；收到 ${JSON.stringify(d)}：差异没有声明就不算证据`,
            'fixture.flake-pair',
          )
        }
      }
      if (!Array.isArray(entry.evidence) || entry.evidence.length === 0 || entry.evidence.length > 3) {
        at(`${t}.evidence`, 'evidence 必须是 1–3 条证据（证据是事件，不是断言字段名）', 'fixture.evidence')
        continue
      }
      entry.evidence.forEach((ev, i) => {
        const f = `${t}.evidence[${i}]`
        if (!isObj(ev)) return at(f, '证据条目必须是对象', 'fixture.evidence')
        if (!FAIL_FIXTURE_KINDS.includes(ev.kind)) {
          return at(`${f}.kind`, `kind 只能是 ${FAIL_FIXTURE_KINDS.join(' / ')}，收到 ${JSON.stringify(ev.kind)}（fixture 自己的 expect 字段不算证据）`, 'fixture.evidence-kind')
        }
        if (ev.kind === 'terminatedBy') {
          const keys = ['notEquals', 'equals'].filter((k) => k in ev)
          if (keys.length !== 1) return at(f, 'terminatedBy 证据必须且只能给 notEquals 或 equals 之一', 'fixture.evidence')
          if ('notEquals' in ev && ev.notEquals !== 'completed') {
            return at(`${f}.notEquals`, `notEquals 只准写 completed（收到 ${JSON.stringify(ev.notEquals)}）：这是「它真的没跑完」的规范形态`, 'fixture.evidence-weak')
          }
          if ('equals' in ev && ev.equals !== 'completed') {
            return at(`${f}.equals`, `equals 只准写 completed（收到 ${JSON.stringify(ev.equals)}）：否则「跑成什么都算」，等于没有约束`, 'fixture.evidence')
          }
        }
        if (ev.kind === 'guard.block' && !isStr(ev.rule)) at(`${f}.rule`, 'guard.block 证据必须写明 rule（否则等于「有一种 guard 拦过」）', 'fixture.evidence')
        if (ev.kind === 'note' && !isStr(ev.contains)) at(`${f}.contains`, 'note 证据必须写明 contains（该页专属文本，不接受任意 note）', 'fixture.evidence')
      })
    }
  }
  return v
}

/** ② 覆盖：doc.md 的标签 ↔ 表条目，双向都查（表里多出来的是死条目）。 */
export function checkCoverage(map, pages, mapPath = 'src/registry/fail-fixtures.json', repoPages = null) {
  const v = []
  const mapPages = isObj(map?.pages) ? map.pages : {}
  const all = repoPages ?? pages
  const seen = new Map()
  for (const pg of all) {
    if (seen.has(pg.pageId)) {
      v.push({
        file: pg.file,
        line: 1,
        field: 'pageId',
        message: `页 id ${pg.pageId} 重名：${seen.get(pg.pageId)} 与 ${pg.file}（id 取场景目录名，不同章节下同名目录会撞车）`,
        code: 'fixture.page-duplicate',
      })
    } else seen.set(pg.pageId, pg.file)
  }
  for (const pg of pages) {
    const page = mapPages[pg.pageId]
    if (!isObj(page)) {
      v.push({
        file: pg.file,
        line: 1,
        field: 'pageId',
        message: `页 ${pg.pageId} 在 ${mapPath} 里没有条目（声明了标签却没有 fail fixture，等于只声明知道它会坏）`,
        code: 'fixture.page-missing',
      })
      continue
    }
    const tags = isObj(page.tags) ? page.tags : {}
    for (const { tag, line } of pg.tags) {
      if (!isObj(tags[tag])) {
        v.push({
          file: pg.file,
          line,
          field: 'fails_when',
          message: `标签 ${tag} 在 ${mapPath} 的 pages.${pg.pageId}.tags 里没有条目：这页没有可触发的 fail fixture`,
          code: 'fixture.tag-missing',
        })
      }
    }
    const declared = new Set(pg.tags.map((t) => t.tag))
    for (const tag of Object.keys(tags)) {
      if (!declared.has(tag)) {
        v.push({
          file: mapPath,
          line: 1,
          field: `pages.${pg.pageId}.tags.${tag}`,
          message: `表里有 ${tag} 的 fail fixture，但该页 doc.md 的 fails_when 没写这个标签（死条目，要么补标签要么删条目）`,
          code: 'fixture.tag-orphan',
        })
      }
    }
  }
  const known = new Set(all.map((p) => p.pageId))
  for (const pageId of Object.keys(mapPages)) {
    if (!known.has(pageId)) {
      v.push({
        file: mapPath,
        line: 1,
        field: `pages.${pageId}`,
        message: `表里有页 ${pageId}，但 src/scenarios 下没有这个页的 doc.md（孤儿页：registry 里没有该页）`,
        code: 'fixture.page-orphan',
      })
    }
  }
  return v
}

/**
 * ③ 分档（A6 / A12）：catalog §9 / §9.1 —— 证据形态由 fail_kind 决定，不许一律 notEquals。
 *    mechanism / model-flake ：terminatedBy ≠ completed（没跑完）
 *    mechanism               ：**外加**至少一条定位证据（guard.block{rule} 或 note{contains}，A12）
 *    model-flake             ：只维持「没跑完」，不设定位下限（单 trace 证明不了抖动，见 U9）
 *    silent                  ：terminatedBy = completed + guard.block{rule:quality-gate:*}
 *                              （跑完了，但被质量门拦下 —— 这才是 silent 失效的形态）
 * 「一律要求 notEquals」会把 silent 页判成写不出合规证据，逼人删标签或伪造 mechanism 证据，
 * 那正是 §9.1 要治的系统性盲区。子集按集合比：['silent','mechanism'] 页里写单值 silent 合法。
 */
export function checkKinds(map, pages, mapPath = 'src/registry/fail-fixtures.json') {
  const v = []
  for (const pg of pages) {
    const page = map?.pages?.[pg.pageId]
    if (!isObj(page) || !isObj(page.tags)) continue
    const pageKinds = normalizeKinds(pg.kinds)
    if (pageKinds.length === 0) {
      v.push({ file: pg.file, line: 1, field: 'fail_kind', message: '页 doc.md 没有可用的 fail_kind，无法判定证据形态', code: 'fixture.evidence-kind' })
      continue
    }
    // A11 / H2：每个 fail_kind 值都必须至少有一条标签归属它（对称覆盖），
    // 只有通过 kind 校验的条目才算「归属」—— 写错的条目由下面几条码单独报，不让它冒充覆盖。
    const coveredKinds = new Set()
    for (const [tag, entry] of Object.entries(page.tags)) {
      if (!isObj(entry)) continue
      const f = `pages.${pg.pageId}.tags.${tag}`
      const entryKinds = 'fail_kind' in entry ? normalizeKinds(entry.fail_kind) : pageKinds.length === 1 ? pageKinds : []
      if (entryKinds.length === 0) {
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.fail_kind`,
          message: `页 ${pg.pageId} 的 doc fail_kind 是多值（${pageKinds.join(' + ')}），条目必须写明这条证据属于哪一档`,
          code: 'fixture.evidence-kind',
        })
        continue
      }
      const outside = entryKinds.filter((k) => !pageKinds.includes(k))
      if (outside.length > 0) {
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.fail_kind`,
          message: `条目 fail_kind ${JSON.stringify(entryKinds)} 不是该页 doc fail_kind ${JSON.stringify(pageKinds)} 的子集（多出 ${outside.join(', ')}）`,
          code: 'fixture.evidence-kind',
        })
        continue
      }
      const isSilent = entryKinds.includes('silent')
      const isHardFail = entryKinds.some((k) => k === 'mechanism' || k === 'model-flake')
      if (isSilent && isHardFail) {
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.fail_kind`,
          message: `一条证据不能同时是 silent 和 ${entryKinds.filter((k) => k !== 'silent').join('/')}：前者要求 terminatedBy = completed、后者要求 ≠ completed，互斥。拆成两条条目`,
          code: 'fixture.evidence-kind',
        })
        continue
      }
      for (const k of entryKinds) coveredKinds.add(k)
      if (isSilent) {
        const okTerm = hasTerminatedBy(entry, (e) => e.equals === 'completed')
        const okGate = hasSilentGate(entry)
        if (!okTerm || !okGate) {
          const missing = [!okTerm ? 'terminatedBy = completed' : null, !okGate ? `guard.block{rule:${SILENT_RULE_PREFIX}*}` : null].filter(Boolean)
          v.push({
            file: mapPath,
            line: 1,
            field: `${f}.evidence`,
            message: `silent 形态必须同时有 terminatedBy = completed 和 guard.block{rule:${SILENT_RULE_PREFIX}*}（跑完了但被质量门拦下）；缺 ${missing.join(' + ')}`,
            code: 'fixture.evidence-kind',
          })
        }
      } else if (isHardFail) {
        if (!hasTerminatedBy(entry, (e) => e.notEquals === 'completed')) {
          v.push({
            file: mapPath,
            line: 1,
            field: `${f}.evidence`,
            message: `${entryKinds.join('/')} 形态必须有 terminatedBy ≠ completed：它是「这次真的没跑完」的规范证据`,
            code: 'fixture.evidence-weak',
          })
        }
        // A12：mechanism 不能只停在「它崩了」——「崩了」谁都能造（让 mock 抛错即可），
        // 门要的是「怎么崩的」：guard.block{rule} 或 note{contains} 至少一条。
        // 下限**只加在 mechanism 上**：model-flake 不框 —— evidenceHolds 本身能表达 flake 形态
        // （note{contains} 命中=白名单内），真正的问题是**单条 trace 证明不了抖动**
        // （同输入两次不同结果需要 trace 对，现格式一档一条）。那是格式扩展（设计卡 U9），不是这里补一行能解决的。
        if (entryKinds.includes('mechanism') && !hasLocator(entry)) {
          const why = isStr(entry.why) ? `；条目 why：${entry.why}` : ''
          v.push({
            file: mapPath,
            line: 1,
            field: `${f}.evidence`,
            message: `mechanism 形态缺的是定位证据（guard.block{rule} 或 note{contains}）：terminatedBy ≠ completed 只证明「它崩了」，不证明「怎么崩的」—— 让 mock 抛错就能满足旧下限，等于没演示失效机制${why}`,
            code: 'fixture.evidence-weak',
          })
        }
      }
    }
    // 对称覆盖（H2）：doc 声明了哪几档，表里就得每一档都有人演示 —— 少一档就是「只声明、没演示」。
    const uncovered = pageKinds.filter((k) => !coveredKinds.has(k))
    if (uncovered.length > 0) {
      const hint = uncovered.includes('silent') ? `；silent 的规范证据是 terminatedBy=completed + guard.block{${SILENT_RULE_PREFIX}*}（§9.1 的 quality-gate fixture 无处落地）` : ''
      v.push({
        file: mapPath,
        line: 1,
        field: `pages.${pg.pageId}.tags`,
        message: `页 doc fail_kind 含 ${uncovered.join(' / ')}，但表里没有任何一条标签归属这一档：一档没人演示而门照绿，正是本门要治的假绿（每个 fail_kind 值都必须至少有一条标签归属）${hint}`,
        code: 'fixture.evidence-kind',
      })
    }
    // A11：多档页（silent + mechanism/model-flake）里，通用 fail trace 撑不起两边。
    // silent 要 terminatedBy=completed、其余要 ≠completed —— 同一条 trace 物理上只能满足一边，
    // 所以 silent 页必须有一条标签绑「专项档」（非 fail 的 fail* 档），让两类证据各跑各的。
    if (pageKinds.includes('silent') && !Object.values(page.tags).some((e) => isObj(e) && isSpecialTone(e.fixture))) {
      v.push({
        file: mapPath,
        line: 1,
        field: `pages.${pg.pageId}.tags`,
        message: `页 doc fail_kind 含 silent，但没有任何标签绑到专项档（failSilent 这类非 "fail" 的档名）：一条通用 fail trace 同时要满足 terminatedBy=completed 和 ≠completed，物理互斥 —— 给 silent 标签单独绑一个该页专项档`,
        code: 'fixture.tone',
      })
    }
  }
  return v
}

/**
 * ③b 对照（A13）：`model-flake` 的证据是**两条 trace 之间的关系**，不是单条 trace 上的一个事实。
 *
 * 判据（与 docs/u9/README.md §1–§3、探针 probe.mjs 判定等价）：
 *   A13.1 含 model-flake 的条目必须有 also + 非空 diverges；不含的条目不得有这两个字段（fixture.flake-pair）
 *   A13.2 两档都必须有 trace；缺哪一档要在消息里点名（fixture.no-evidence，与 A4 同码同语义）
 *   A13.3 同输入：llm.call.promptHash 序列公共前缀 ≥ 1（fixture.pair-input；U11 起不再用 promptChars——
 *         「等长」不是「同输入」）
 *         （同 seed/now 由调用面保证：门脚本的 runPageFixture 不传 now/seed，core 走 DEFAULT_NOW/DEFAULT_SEED，
 *          两档同页同一次调用面 ⇒ 差异只能来自 Fixture.llm。这也是 probe 的判定口径。）
 *   A13.4 闭集上的差异集合 D = ∅ → 拒（fixture.pair-identical）
 *   A13.5 D 必须**恰好等于** diverges，报错打印实际 D（fixture.pair-undeclared，照抄即修）
 *   A13.6 diverges 至少一个结构判别器；闭集外的 id（note / note.text / event-count:note / 深比较）→ 拒（fixture.pair-weak）
 *
 * 不产生标签覆盖：这是**比对**，不是「第二条标签被演示了」（否则一个 mechanism 标签 + 一个 also 档
 * 就能让 model-flake 假装 covered —— A11 对称覆盖要治的正是这个）。
 */
export function checkFlakePairs(map, pages, traces, mapPath = 'src/registry/fail-fixtures.json', { runPages = null, skipped = new Set() } = {}) {
  const v = []
  const runnable = runPages ?? pages
  for (const pg of runnable) {
    const page = map?.pages?.[pg.pageId]
    if (!isObj(page) || !isObj(page.tags)) continue
    const pageKinds = normalizeKinds(pg.kinds)
    const docTags = Array.isArray(pg.tags) && pg.tags.length > 0
      ? pg.tags.map((t) => (typeof t === 'string' ? { tag: t } : t))
      : Object.keys(page.tags).map((tag) => ({ tag, line: 1 }))
    for (const { tag } of docTags) {
      const entry = page.tags[tag]
      if (!isObj(entry)) continue
      const f = `pages.${pg.pageId}.tags.${tag}`
      // 「条目属于哪一档」与 checkKinds 同一套判定：多值页必须显式写 fail_kind，单值页可继承。
      const entryKinds = 'fail_kind' in entry ? normalizeKinds(entry.fail_kind) : pageKinds.length === 1 ? pageKinds : []
      const isFlake = entryKinds.includes('model-flake')
      const hasAlso = 'also' in entry
      const hasDiverges = 'diverges' in entry

      // A13.1 反向半边：pair 只允许出现在含 model-flake 的条目上。
      if (!isFlake) {
        if (hasAlso || hasDiverges) {
          v.push({
            file: mapPath,
            line: 1,
            field: `${f}.${hasAlso ? 'also' : 'diverges'}`,
            message: `pair 字段（also / diverges）只允许出现在含 model-flake 的条目上，本条属于 ${entryKinds.length > 0 ? entryKinds.join('/') : '（未声明 fail_kind）'}：mechanism 不许借对照免掉 A12 的定位证据，silent 的对照由 quality-gate 证据承担`,
            code: 'fixture.flake-pair',
          })
        }
        continue
      }
      if (!hasAlso || !hasDiverges) {
        const missing = [!hasAlso ? 'also' : null, !hasDiverges ? 'diverges' : null].filter(Boolean)
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.${missing[0]}`,
          message: `model-flake 条目缺 ${missing.join(' + ')}：单条 trace 证明不了抖动（A12 已裁定），必须有同页对照档、并把两档之间的差异**声明**出来；造不出对照就该改判 fail_kind（mechanism 要 locator / silent 要 quality-gate）`,
          code: 'fixture.flake-pair',
        })
        continue
      }

      // A13.2：两档都得有 trace（跑不起来的由 fixture.run-failed 先报，这里不重复报）。
      const primaryTone = entry.fixture
      const alsoTone = entry.also
      const primary = isStr(primaryTone) ? traces?.[pg.pageId]?.[primaryTone] : undefined
      const also = isStr(alsoTone) ? traces?.[pg.pageId]?.[alsoTone] : undefined
      const isSkipped = (tone) => isStr(tone) && skipped.has(`${pg.pageId}::${tone}`)
      const missingTraces = [
        !isObj(primary) && !isSkipped(primaryTone) ? `主档 fixture=${JSON.stringify(primaryTone)}` : null,
        !isObj(also) && !isSkipped(alsoTone) ? `对照档 also=${JSON.stringify(alsoTone)}` : null,
      ].filter(Boolean)
      if (missingTraces.length > 0) {
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.also`,
          message: `${missingTraces.join(' 和 ')} 没有 trace：A13 的证据是**两条 trace 之间的关系**，缺一条则关系无从谈起（该档没被加进要跑的档集合、或没在 fixtures.ts 导出）`,
          code: 'fixture.no-evidence',
        })
        continue
      }
      if (!isObj(primary) || !isObj(also)) continue // 某一档 run-failed：已由 fixture.run-failed 报，不做差分判定
      // 形状层已把「diverges 不是非空字符串数组」报成 fixture.flake-pair；这里只是不重复判（也防直接调用时崩）。
      if (!Array.isArray(entry.diverges) || entry.diverges.length === 0) continue

      const declared = [...entry.diverges].sort()

      // A13.6（闭集）：非法判别器 id 先拒 —— 它连「合法差异」都不是。
      const unknown = declared.filter((id) => !FLAKE_DISCRIMINATORS.has(id))
      if (unknown.length > 0) {
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.diverges`,
          message: `diverges 含闭集外的判别器 ${JSON.stringify(unknown)}：note / note.text / event-count:note / event-count:run.start|run.end / 整条 trace 深比较一律不合法（文本是最廉价的差异空间，改一个字就算抖动）`,
          code: 'fixture.pair-weak',
        })
        continue
      }

      // A13.3 同输入：公共前缀 ≥ 1（U11：看 promptHash，不看 promptChars）。
      const lcp = commonPrefixLength(promptSeqOf(primary), promptSeqOf(also))
      if (lcp < 1) {
        const missingHash = [!hasPromptHash(primary) ? '主档' : null, !hasPromptHash(also) ? '对照档' : null].filter(Boolean)
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.also`,
          message: `同输入不成立：两档 llm.call.promptHash 的公共前缀 = ${lcp}（要求 ≥ 1）。主档=[${promptSeqOf(primary)
            .map((h) => (h ? h.slice(0, 15) : 'null'))
            .join(',')}] 对照档=[${promptSeqOf(also)
            .map((h) => (h ? h.slice(0, 15) : 'null'))
            .join(',')}]：差异可能来自任务输入本身，归因失效——两档共享同一输入模板，差异只能来自 Fixture.llm${
            missingHash.length > 0
              ? `。另：${missingHash.join('/')} 的 llm.call 缺 promptHash（U11 之前的事件流没有内容标识，判据不可用）——先让 runtime 发 promptHash`
              : ''
          }`,
          code: 'fixture.pair-input',
        })
        continue
      }

      // A13.4：闭集上没有差异 = 抖动是声明出来的。
      const D = diffSet(primary, also)
      if (D.length === 0) {
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.also`,
          message: `两档在闭集判别器上完全一致（D=∅）：抖动是声明出来的，不是跑出来的。真实差异不存在就不该标 model-flake —— 改判 mechanism（要 locator）或 silent（要 quality-gate）`,
          code: 'fixture.pair-identical',
        })
        continue
      }
      // A13.5：差异恰好等于声明（集合相等）。报错打印实际 D —— 照抄即可。
      if (!eqSet(D, declared)) {
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.diverges`,
          message: `实际差异 D=[${D.join(',')}] 与声明 diverges=[${declared.join(',')}] 不相等：必须**恰好等于**（缺的补上、多的删掉，照抄本行的 D 即可）。未声明的差异 = 作者不承认自己造了什么差异，证据无法归因`,
          code: 'fixture.pair-undeclared',
        })
        continue
      }
      // A13.6 强度：至少一个结构判别器（只有 outputChars = 多一个字符就算抖动）。
      if (!declared.some((id) => STRUCTURAL_DISCRIMINATORS.has(id))) {
        v.push({
          file: mapPath,
          line: 1,
          field: `${f}.diverges`,
          message: `声明的判别器里没有结构判别器（D=[${D.join(',')}]）：只有 outputChars 等于「多一个字符就算抖动」。把差异落到 terminatedBy / event-count:<结构事件> / guard.block.rule 上`,
          code: 'fixture.pair-weak',
        })
      }
    }
  }
  return v
}

/**
 * ④ 证据：跑出来的事件流里逐条找。报错带上条目 why，看的人不用回表里翻。
 * A11：trace 按 (pageId, fixture) 取 —— 每个标签只看**自己绑的那一档**的 trace。
 * 取不到（该档没被跑）即 fixture.no-evidence：同页多档页里，拿别的档的 trace 顶替等于伪造证据。
 * runPages 只传本次真的进了门的页（--file 缩范围时别拿没跑的页去报红）；
 * skipped 是跑不动的 `pageId::fixture`（已由 fixture.run-failed 报，不重复报）。
 *
 * H3（规格，不是缺陷）：同绑一个 fixture 的多个标签**共享同一条 trace**，它们的证据必须被
 * 同一条 trace 同时满足。撞上时正确的处置是改标签或拆 fixture，不是放宽门。
 */
export function checkEvidence(map, traces, mapPath = 'src/registry/fail-fixtures.json', { runPages = null, skipped = new Set() } = {}) {
  const v = []
  const pages = runPages ?? Object.keys(traces ?? {}).map((pageId) => ({ pageId }))
  for (const pg of pages) {
    const page = map?.pages?.[pg.pageId]
    if (!isObj(page) || !isObj(page.tags)) continue
    // doc 侧的标签是权威集合（哪些标签该有证据）；表里缺条目的由 checkCoverage 报，这里不重复。
    const docTags = Array.isArray(pg.tags) && pg.tags.length > 0
      ? pg.tags.map((t) => (typeof t === 'string' ? { tag: t, line: 1 } : t))
      : Object.keys(page.tags).map((tag) => ({ tag, line: 1 }))
    for (const { tag } of docTags) {
      const entry = page.tags[tag]
      if (!isObj(entry)) continue
      const tone = entry.fixture
      const trace = traces?.[pg.pageId]?.[tone]
      const key = `${pg.pageId}::${tone}`
      if (!isObj(trace)) {
        if (skipped.has(key)) continue
        v.push({
          file: mapPath,
          line: 1,
          field: `pages.${pg.pageId}.tags.${tag}.fixture`,
          message: `标签 ${tag} 绑的 ${JSON.stringify(tone)} 档 trace 不存在：这一档没被跑过（跑不起来会报 fixture.run-failed），没有 trace 就没有证据`,
          code: 'fixture.no-evidence',
        })
        continue
      }
      const types = [...new Set((trace.events ?? []).map((e) => e.type))].join(',')
      for (const [i, ev] of (entry.evidence ?? []).entries()) {
        if (evidenceHolds(ev, trace)) continue
        const why = isStr(entry.why) ? `；条目 why：${entry.why}` : ''
        v.push({
          file: mapPath,
          line: 1,
          field: `pages.${pg.pageId}.tags.${tag}.evidence[${i}]`,
          message: `标签 ${tag} 的 ${tone} 档 fixture 跑完了，但事件流里没有 ${describeEvidence(ev)}（实际 terminatedBy=${trace.terminatedBy}，事件类型=[${types}]）${why}`,
          code: 'fixture.no-evidence',
        })
      }
    }
  }
  return v
}

/**
 * ⑤ 入口自检（A8）：--fail-map 只是测试注入面，不是生产旁路。
 * 「交一份手写的好表就能骗绿」只能由入口自己挡：gate:docs / verify 里出现 --fail-map 即红。
 */
export function checkEntrypoints(pkg, pkgPath = 'package.json') {
  const v = []
  const at = (field, message) => v.push({ file: pkgPath, line: 1, field, message, code: 'fixture.map-override' })
  const scripts = isObj(pkg?.scripts) ? pkg.scripts : {}
  const gate = scripts['gate:docs']
  const verify = scripts.verify
  if (!isStr(gate)) at('scripts.gate:docs', '缺少 gate:docs 入口：fail fixture 档没有可阻塞的入口（没有入口的门 = 没有门）')
  else if (gate.includes('--fail-map')) at('scripts.gate:docs', `gate:docs 不得带 --fail-map（收到 ${JSON.stringify(gate)}）：那是测试注入面，生产入口固定读 src/registry/fail-fixtures.json`)
  if (!isStr(verify)) at('scripts.verify', '缺少 verify 入口')
  else {
    if (verify.includes('--fail-map')) at('scripts.verify', `verify 不得带 --fail-map（收到 ${JSON.stringify(verify)}）`)
    if (!verify.includes('gate:docs')) at('scripts.verify', `verify 必须串 gate:docs（收到 ${JSON.stringify(verify)}）：绕过门的 verify 等于没有这道门`)
  }
  return v
}

const sumTags = (pages) => pages.reduce((n, p) => n + p.tags.length, 0)
const sumUnbound = (unbound) => unbound.reduce((n, x) => n + x.tags, 0)

/**
 * 全流程。runPage(pageId, fixtureKey, runtime) 负责跑真页面，失败要抛出（这里转成违规）。
 * shape 有错就不跑代码：表都写坏了，跑出来的红没有信息量。
 * counts 是 A7 的计数守恒底料：ran/expected 不等 = 「声明了但没跑」= 假绿，必须红。
 */
export async function verifyFailFixtures({ map, pages, repoPages = null, mapPath, runPage, unbound = [] }) {
  const shape = checkMapShape(map, mapPath)
  const coverage = checkCoverage(map, pages, mapPath, repoPages)
  const kinds = checkKinds(map, pages, mapPath)
  const violations = [...shape, ...coverage, ...kinds]
  const notices = []
  const expected = sumTags(pages) + sumUnbound(unbound)
  if (shape.length > 0) {
    notices.push({ file: mapPath, field: 'pages', message: '映射表形状有错，跳过 fail fixture 实跑（先修表）' })
    return { violations, notices, traces: {}, counts: { ran: 0, expected, unbound: sumUnbound(unbound) } }
  }

  // A11：traces 按 (pageId, fixture) 两级建键 —— 同页多档各跑各的，后跑的档不再盖掉前一个。
  const traces = {}
  const skipped = new Set()
  const runnable = pages.filter((pg) => isObj(map.pages[pg.pageId]) && pg.tags.length > 0)
  for (const pg of runnable) {
    const page = map.pages[pg.pageId]
    traces[pg.pageId] = {}
    // A13：要跑的档集合 = 标签绑定的主档 ∪ 对照档 `also`。
    // **只扩集合，不扩键** —— trace 键仍是 (pageId, fixture)，A7/A7.1 的计数仍按标签计。
    const tones = [
      ...new Set(
        pg.tags
          .flatMap((t) => {
            const entry = page.tags[t.tag]
            return isObj(entry) ? [entry.fixture, entry.also] : []
          })
          .filter(isStr),
      ),
    ]
    for (const tone of tones) {
      try {
        traces[pg.pageId][tone] = await runPage(pg.pageId, tone, page.runtime)
      } catch (err) {
        skipped.add(`${pg.pageId}::${tone}`)
        // 缺陷在「页面没有这个档的导出」，不在 doc.md —— 定位必须指到 fixtures.ts 的那一行（JSON 无行号，用导出名）。
        violations.push({
          file: pg.fixturesFile ?? pg.file,
          line: 1,
          field: `export:${tone}`,
          message: `页 ${pg.pageId} 的 ${tone} fixture 跑不起来：${(err && err.message) || err}（表里说这页有可触发的 fail fixture，实际跑不动）`,
          code: 'fixture.run-failed',
        })
      }
    }
  }
  // A7.1 计数守恒：M = 声明标签数，N = **有 trace 的标签数**（不是 fixture 数、不是页数）。
  // 守恒不写成「N≠M 即红」（run-failed 的标签会双报同一根因），写成**归因穷尽**：
  // 每条没取到 trace 的标签都要能归到 page-missing / tag-missing / run-failed 三条码之一；
  // 归不上的才开火（fixture.coverage-mismatch）—— 那才是无法解释的 N<M。
  let ran = 0
  const unattributed = []
  for (const pg of pages) {
    const page = isObj(map.pages[pg.pageId]) ? map.pages[pg.pageId] : null
    for (const { tag } of pg.tags) {
      const entry = isObj(page?.tags) ? page.tags[tag] : null
      if (!isObj(entry)) continue // 归因：checkCoverage 的 fixture.page-missing / fixture.tag-missing
      const tone = entry.fixture
      if (isStr(tone) && isObj(traces[pg.pageId]?.[tone])) {
        ran += 1
        continue
      }
      if (isStr(tone) && skipped.has(`${pg.pageId}::${tone}`)) continue // 归因：fixture.run-failed
      // 有表条目、这一档既没跑成也没报 run-failed —— 说不清，不许静默通过。
      unattributed.push({ pageId: pg.pageId, tag, tone })
    }
  }
  if (unattributed.length > 0) {
    const list = unattributed.map((u) => `${u.pageId}/${u.tag}(${JSON.stringify(u.tone)})`).join(', ')
    violations.push({
      file: mapPath,
      line: 1,
      field: 'counts',
      message: `声明了 ${expected} 个标签，只有 ${ran} 个取到了 trace，其中 ${unattributed.length} 个既不能归到 tag-missing / run-failed、也没有 trace：${list}（fixtures=${ran}/${expected}；无法归因的 N<M 一律算假绿）`,
      code: 'fixture.coverage-mismatch',
    })
  }
  violations.push(...checkEvidence(map, traces, mapPath, { runPages: runnable, skipped }))
  // A13：对照证据（两条 trace 之间的关系）。放在取证之后 —— 单档证据先各自成立，再谈两档之间差在哪。
  violations.push(...checkFlakePairs(map, runnable, traces, mapPath, { skipped }))

  // A7：声明了标签却没被绑到页上 —— 这份 doc 的 fixture 档无从验证，不许当绿放过去。
  for (const u of unbound) {
    if (u.tags === 0) continue
    violations.push({
      file: u.file,
      line: u.line,
      field: 'fails_when',
      message: `声明了 ${u.tags} 个标签，但这份 doc 没被绑到任何页上：fail fixture 档无从验证（fixtures=${ran}/${expected}）；仓外 doc 用 --page <页id> 声明它属于哪一页`,
      code: 'fixture.coverage-mismatch',
    })
  }
  return { violations, notices, traces, counts: { ran, expected, unbound: sumUnbound(unbound) } }
}