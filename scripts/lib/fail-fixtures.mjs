// 门 6 · fail fixture 档：把 catalog §3 / §9.1 的硬约束接上机器。
// 「每个标签必须在**该页 fixture 表**里有至少一个可触发的 fail fixture，其事件流出现与标签对应的证据」
//
// 四件事分开做，出问题时能指到具体是哪一件：
//   1. 表形状      —— 映射表自身合法（纯数据校验，不跑代码）
//   2. 覆盖        —— doc.md 的标签 ↔ 映射表条目，双向不多不少（纯数据校验）
//   3. 分档        —— 条目按 fail_kind 分支：silent 走「跑通但被质量门拦下」，其余走「没跑完」
//   4. 证据        —— 真的把 fail fixture 跑起来，在事件流里找证据（要跑页面的真实代码）
//
// 证据只认事件（terminatedBy / guard.block / note）。fixture 里的 `expect` 字段一律不采信：
// 那是「声明」，不是「演示」—— 只声明知道它会坏、没演示它会坏，正是这条硬约束要消灭的形态。
export const FAIL_FIXTURE_KINDS = ['terminatedBy', 'guard.block', 'note']
// 只认 fail 档：ok 档跑通证明不了「它会坏」。
const FIXTURE_TONES = ['fail']
const PAGE_RUNTIMES = ['hand-written', 'framework']
// 与 doc.md 的 fail_kind 同一套值（catalog §9）。
const FAIL_KINDS = ['mechanism', 'model-flake', 'silent']
// silent 形态的质量门前缀（catalog §9.1：guard.block{quality-gate:*}）。
const SILENT_RULE_PREFIX = 'quality-gate:'

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string' && v.trim() !== ''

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
    return events.some((e) => e.type === 'guard.block' && (!ev.rule || e.rule === ev.rule))
  }
  if (ev.kind === 'note') {
    return events.some((e) => e.type === 'note' && String(e.text).includes(ev.contains))
  }
  return false
}

const hasTerminatedBy = (entry, pred) => (entry.evidence ?? []).some((ev) => isObj(ev) && ev.kind === 'terminatedBy' && pred(ev))
const hasSilentGate = (entry) =>
  (entry.evidence ?? []).some((ev) => isObj(ev) && ev.kind === 'guard.block' && isStr(ev.rule) && ev.rule.startsWith(SILENT_RULE_PREFIX))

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
      if (!FIXTURE_TONES.includes(entry.fixture)) {
        at(`${t}.fixture`, `fixture 只能是 ${FIXTURE_TONES.join(' / ')}（收到 ${JSON.stringify(entry.fixture)}）：ok 档跑通证明不了它会坏`, 'fixture.tone')
      }
      if ('why' in entry && !isStr(entry.why)) at(`${t}.why`, 'why 若要写必须是非空字符串（写清这个标签在这页怎么被触发）', 'fixture.map')
      if ('fail_kind' in entry) {
        const ks = Array.isArray(entry.fail_kind) ? entry.fail_kind : [entry.fail_kind]
        if (ks.length === 0 || ks.some((k) => !FAIL_KINDS.includes(k))) {
          at(`${t}.fail_kind`, `fail_kind 只能取 ${FAIL_KINDS.join(' / ')}（可数组），收到 ${JSON.stringify(entry.fail_kind)}`, 'fixture.evidence-kind')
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
 * ③ 分档（A6）：catalog §9 / §9.1 —— 证据形态由 fail_kind 决定，不许一律 notEquals。
 *    mechanism / model-flake ：terminatedBy ≠ completed（没跑完）
 *    silent                  ：terminatedBy = completed + guard.block{quality-gate:*}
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
    let silentEntries = 0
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
      if (isSilent) {
        silentEntries += 1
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
      }
    }
    if (pageKinds.includes('silent') && silentEntries === 0) {
      v.push({
        file: mapPath,
        line: 1,
        field: `pages.${pg.pageId}.tags`,
        message: `页 doc fail_kind 含 silent，但表里没有一条 silent 形态条目（terminatedBy=completed + guard.block{${SILENT_RULE_PREFIX}*}）：§9.1 的 quality-gate fixture 无处落地`,
        code: 'fixture.evidence-kind',
      })
    }
  }
  return v
}

/** ④ 证据：跑出来的事件流里逐条找。报错带上条目 why，看的人不用回表里翻。 */
export function checkEvidence(map, traces, mapPath = 'src/registry/fail-fixtures.json') {
  const v = []
  for (const [pageId, trace] of Object.entries(traces)) {
    const page = map.pages?.[pageId]
    if (!isObj(page) || !isObj(page.tags)) continue
    const types = [...new Set((trace.events ?? []).map((e) => e.type))].join(',')
    for (const [tag, entry] of Object.entries(page.tags)) {
      for (const [i, ev] of (entry.evidence ?? []).entries()) {
        if (evidenceHolds(ev, trace)) continue
        const why = isStr(entry.why) ? `；条目 why：${entry.why}` : ''
        v.push({
          file: mapPath,
          line: 1,
          field: `pages.${pageId}.tags.${tag}.evidence[${i}]`,
          message: `标签 ${tag} 的 fail fixture 跑完了，但事件流里没有 ${describeEvidence(ev)}（实际 terminatedBy=${trace.terminatedBy}，事件类型=[${types}]）${why}`,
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

  const traces = {}
  let ran = 0
  const runnable = pages.filter((pg) => isObj(map.pages[pg.pageId]) && pg.tags.length > 0)
  for (const pg of runnable) {
    const page = map.pages[pg.pageId]
    const tones = [...new Set(pg.tags.map((t) => page.tags[t.tag]?.fixture).filter(Boolean))]
    let failed = false
    for (const tone of tones) {
      try {
        traces[pg.pageId] = await runPage(pg.pageId, tone, page.runtime)
      } catch (err) {
        failed = true
        violations.push({
          file: pg.file,
          line: 1,
          field: 'fixtures',
          message: `页 ${pg.pageId} 的 ${tone} fixture 跑不起来：${(err && err.message) || err}（表里说这页有可触发的 fail fixture，实际跑不动）`,
          code: 'fixture.run-failed',
        })
      }
    }
    // 跑失败那页的标签不计入 ran：它已由 fixture.run-failed 报，不拿计数守恒再报一遍。
    if (!failed) ran += pg.tags.length
  }
  violations.push(...checkEvidence(map, traces, mapPath))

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