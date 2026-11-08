// 门 6 · fail fixture 档：把 catalog §3 的硬约束接上机器。
// 「每个标签必须在**该页 fixture 表**里有至少一个可触发的 fail fixture，其事件流出现与标签对应的证据」
//
// 三件事分开做，出问题时能指到具体是哪一件：
//   1. 表形状      —— 映射表自身合法（纯数据校验，不跑代码）
//   2. 覆盖        —— doc.md 的标签 ↔ 映射表条目，双向不多不少（纯数据校验）
//   3. 证据        —— 真的把 fail fixture 跑起来，在事件流里找证据（要跑页面的真实代码）
//
// 证据只认事件（terminatedBy / guard.block / note）。fixture 里的 `expect` 字段一律不采信：
// 那是「声明」，不是「演示」—— 只声明知道它会坏、没演示它会坏，正是这条硬约束要消灭的形态。
export const FAIL_FIXTURE_KINDS = ['terminatedBy', 'guard.block', 'note']
// 只认 fail 档：ok 档跑通证明不了「它会坏」。
const FIXTURE_TONES = ['fail']
const PAGE_RUNTIMES = ['hand-written', 'framework']

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string' && v.trim() !== ''
const norm = (p) => String(p).replace(/\\/g, '/')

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
    return events.some((e) => e.type === 'guard.block' && (!ev.rule || e.rule === ev.rule))
  }
  if (ev.kind === 'note') {
    return events.some((e) => e.type === 'note' && String(e.text).includes(ev.contains))
  }
  return false
}

/** ① 表形状。后者 JSON 没有行号，所以定位信息全在 field（JSON 路径）里。 */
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
        at(t, '标签条目必须是对象 { fixture, evidence, why? }', 'fixture.map')
        continue
      }
      if (!FIXTURE_TONES.includes(entry.fixture)) {
        at(`${t}.fixture`, `fixture 只能是 ${FIXTURE_TONES.join(' / ')}（收到 ${JSON.stringify(entry.fixture)}）：ok 档跑通证明不了它会坏`, 'fixture.tone')
      }
      if ('why' in entry && !isStr(entry.why)) at(`${t}.why`, 'why 若要写必须是非空字符串（写清这个标签在这页怎么被触发）', 'fixture.map')
      if (!Array.isArray(entry.evidence) || entry.evidence.length === 0 || entry.evidence.length > 3) {
        at(`${t}.evidence`, 'evidence 必须是 1–3 条证据（证据是事件，不是断言字段名）', 'fixture.evidence')
        continue
      }
      entry.evidence.forEach((ev, i) => {
        const f = `${t}.evidence[${i}]`
        if (!isObj(ev)) return at(f, '证据条目必须是对象', 'fixture.evidence')
        if (!FAIL_FIXTURE_KINDS.includes(ev.kind)) {
          return at(`${f}.kind`, `kind 只能是 ${FAIL_FIXTURE_KINDS.join(' / ')}，收到 ${JSON.stringify(ev.kind)}`, 'fixture.evidence-kind')
        }
        if (ev.kind === 'terminatedBy') {
          const keys = ['notEquals', 'equals'].filter((k) => k in ev)
          if (keys.length !== 1) return at(f, 'terminatedBy 证据必须且只能给 notEquals 或 equals 之一', 'fixture.evidence')
          if ('notEquals' in ev && ev.notEquals !== 'completed') {
            return at(`${f}.notEquals`, `notEquals 只准写 completed（收到 ${JSON.stringify(ev.notEquals)}）：这是「它真的没跑完」的规范形态`, 'fixture.evidence-weak')
          }
          if ('equals' in ev && ev.equals === 'completed') {
            return at(`${f}.equals`, 'terminatedBy = completed 证明的是「跑通了」，不能当失败证据', 'fixture.evidence-weak')
          }
        }
        if (ev.kind === 'guard.block' && !isStr(ev.rule)) at(`${f}.rule`, 'guard.block 证据必须写明 rule（否则等于「有一种 guard 拦过」）', 'fixture.evidence')
        if (ev.kind === 'note' && !isStr(ev.contains)) at(`${f}.contains`, 'note 证据必须写明 contains（该页专属文本，不接受任意 note）', 'fixture.evidence')
      })
      const hasTerminatedBy = entry.evidence.some((ev) => isObj(ev) && ev.kind === 'terminatedBy' && ev.notEquals === 'completed')
      if (!hasTerminatedBy) {
        at(`${t}.evidence`, '每条标签至少要有 terminatedBy ≠ completed 这一条：它是「这次真的坏了」的规范证据，其余证据只做补充', 'fixture.evidence-weak')
      }
    }
  }
  return v
}

/**
 * ② 覆盖：doc.md 的标签 ↔ 表条目，双向都查（表里多出来的是死条目）。
 * pages = 本次要检的页（--file 模式是子集）；repoPages = 仓库里全部页的 id，
 * 孤儿页与重名必须按全量判 —— 否则 `--file` 只给一页时，别的页全成「孤儿」。
 */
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

/** ③ 证据：跑出来的事件流里逐条找。 */
export function checkEvidence(map, traces, mapPath = 'src/registry/fail-fixtures.json') {
  const v = []
  for (const [pageId, trace] of Object.entries(traces)) {
    const page = map.pages?.[pageId]
    if (!isObj(page) || !isObj(page.tags)) continue
    const types = [...new Set((trace.events ?? []).map((e) => e.type))].join(',')
    for (const [tag, entry] of Object.entries(page.tags)) {
      for (const [i, ev] of (entry.evidence ?? []).entries()) {
        if (evidenceHolds(ev, trace)) continue
        v.push({
          file: mapPath,
          line: 1,
          field: `pages.${pageId}.tags.${tag}.evidence[${i}]`,
          message: `标签 ${tag} 的 fail fixture 跑完了，但事件流里没有 ${describeEvidence(ev)}（实际 terminatedBy=${trace.terminatedBy}，事件类型=[${types}]）`,
          code: 'fixture.no-evidence',
        })
      }
    }
  }
  return v
}

/**
 * 三件事串起来。runPage(pageId, fixtureKey) 负责跑真页面，失败要抛出（由这里转成违规）。
 * shape 有错就不跑代码：表都写坏了，跑出来的红没有信息量。
 */
export async function verifyFailFixtures({ map, pages, repoPages = null, mapPath, runPage }) {
  const shape = checkMapShape(map, mapPath)
  const coverage = checkCoverage(map, pages, mapPath, repoPages)
  const violations = [...shape, ...coverage]
  const notices = []
  if (shape.length > 0) {
    notices.push({ file: mapPath, field: 'pages', message: '映射表形状有错，跳过 fail fixture 实跑（先修表）' })
    return { violations, notices, traces: {} }
  }

  const traces = {}
  const runnable = pages.filter((pg) => isObj(map.pages[pg.pageId]) && pg.tags.length > 0)
  for (const pg of runnable) {
    const entry = map.pages[pg.pageId]
    const tones = [...new Set(pg.tags.map((t) => map.pages[pg.pageId].tags[t.tag]?.fixture).filter(Boolean))]
    for (const tone of tones) {
      try {
        traces[pg.pageId] = await runPage(pg.pageId, tone, entry.runtime)
      } catch (err) {
        violations.push({
          file: pg.file,
          line: 1,
          field: 'fixtures',
          message: `页 ${pg.pageId} 的 ${tone} fixture 跑不起来：${(err && err.message) || err}（表里说这页有可触发的 fail fixture，实际跑不动）`,
          code: 'fixture.run-failed',
        })
      }
    }
  }
  violations.push(...checkEvidence(map, traces, mapPath))
  return { violations, notices, traces }
}