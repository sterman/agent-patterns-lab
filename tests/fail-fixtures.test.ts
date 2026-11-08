// 门 6 · fail fixture 档的两条底线：
//   1) 门自己跑出的 trace 必须与 vitest 侧（tests/helpers.ts → 真 core）逐字段相等 ——
//      否则门跑的是「另一个执行核心」，它证明的不是页面会坏，而是副本会坏。
//   2) 映射表 ↔ 场景目录 ↔ doc.md 的页与标签必须同集 —— 任一处漂移都要在测试里红，
//      而不是等读者发现「表里写了 fixture、页面上根本没有」。
//      UI registry 的页集合也必须与表同集：接线（D3）之后再允许子集，等于允许「表长出来了但页面上看不见」。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FIXTURE_TONE_RE, checkKinds, evidenceHolds, normalizeKinds } from '../scripts/lib/fail-fixtures.mjs'
import { runPageFixture } from '../scripts/verify-docs.mjs'
import { scenarios } from '../src/registry'
import { validate } from '../src/runtime/schema'
import { runScenario } from './helpers'

const REPO = join(import.meta.dirname, '..')
const MAP_PATH = join(REPO, 'src/registry/fail-fixtures.json')
const failMap = JSON.parse(readFileSync(MAP_PATH, 'utf8')) as {
  pages: Record<
    string,
    { runtime: string; tags: Record<string, { fixture: string; also?: string; fail_kind?: string; evidence: { kind: string }[] }> }
  >
}

/** 扫 src/scenarios/<section>/<pageId>/doc.md —— 页 id = 场景目录名（与门 6 同一口径）。 */
const PAGES = readdirSync(join(REPO, 'src/scenarios'), { recursive: true })
  .map(String)
  .filter((f) => f.endsWith('doc.md'))
  .map((f) => {
    const dir = f.slice(0, -'/doc.md'.length)
    return { pageId: dir.split('/').pop() as string, dir }
  })
  .sort((a, b) => a.pageId.localeCompare(b.pageId))

const docTags = (dir: string) => {
  const text = readFileSync(join(REPO, `src/scenarios/${dir}/doc.md`), 'utf8')
  const block = text.split('---')[1] ?? ''
  const line = block.split('\n').find((l) => l.trimStart().startsWith('fails_when:')) ?? ''
  const inner = line.slice(line.indexOf('[') + 1, line.lastIndexOf(']'))
  return inner.split(',').map((s) => s.trim()).filter(Boolean)
}

/** doc.md 的 fail_kind（单值或行内数组）—— 与门解析的是同一行。 */
const docKinds = (dir: string) => {
  const text = readFileSync(join(REPO, `src/scenarios/${dir}/doc.md`), 'utf8')
  const line = (text.split('---')[1] ?? '').split('\n').find((l) => l.trimStart().startsWith('fail_kind:')) ?? ''
  return normalizeKinds(line.replace('fail_kind:', '').split('#')[0].trim().replace(/^\[(.*)\]$/, '$1').split(',').map((k) => k.trim().replace(/['"]/g, '')).filter(Boolean))
}

const scenarioDir = (pageId: string) => {
  const p = PAGES.find((x) => x.pageId === pageId)
  if (!p) throw new Error(`src/scenarios 下没有 ${pageId}`)
  return p.dir
}

/**
 * 页面在 UI「跑失效态」按钮上对应的**档名**：普通页是 `fail`；
 * 只演示 silent 失效的页（routing）没有 `fail` 导出，它绑的是专项档（failSilent）。
 * 档名从真表里读，不在这里写第二份 —— 写死 `fail` 会让这类页在两侧相等比对里被跳过。
 */
const uiFailTone = (pageId: string) => {
  const tones = new Set(Object.values(failMap.pages[pageId].tags).map((t) => t.fixture))
  return tones.has('fail') ? 'fail' : ([...tones][0] as string)
}

describe('门 6 · fail fixture：门跑的是真核心（不是副本）', () => {
  for (const s of scenarios) {
    for (const tone of ['ok', uiFailTone(s.id)] as string[]) {
      it(`${s.id} · ${tone}：门侧 trace 与 vitest 侧 trace 完全相等`, async () => {
        const viaGate = await runPageFixture({ scenarioDir: join(REPO, 'src/scenarios', scenarioDir(s.id)), tone, runtime: s.runtime })
        // vitest 侧只有两个槽位（ok / fail）；registry 的 fail 槽就是 UI 失效按钮跑的那条档。
        const viaTest = await runScenario(s, tone === 'ok' ? 'ok' : 'fail')
        // runId 由调用方序号决定，两侧都是 1；其余逐字段比
        expect(viaGate.events).toEqual(viaTest.events)
        expect(viaGate.terminatedBy).toBe(viaTest.terminatedBy)
        expect(viaGate.limit).toBe(viaTest.limit)
        expect(validate(viaGate, viaGate.declared)).toEqual([]) // fail 态也得坏得合法
      })
    }
  }
})

describe('门 6 · fail fixture：映射表 ↔ 场景目录 ↔ doc.md 同集', () => {
  it('页集合一致（场景目录 / 表）', () => {
    // 真不变量：表里的页 == src/scenarios 下扫得到的页（孤儿页与漏登记都在这条上红）
    expect(Object.keys(failMap.pages).sort()).toEqual(PAGES.map((p) => p.pageId).sort())
  })

  it('registry 的页与表页集合相等（接线后不再允许「表里有、页面看不见的页」）', () => {
    // 三处同集：场景目录 / 映射表 / UI registry。routing / parallelization / evaluator-optimizer
    // 已接进 registry.ts（D3），所以这里从 ⊇ 收紧成相等 —— 子集会让新增页静默消失在 UI 里。
    const mapIds = new Set(Object.keys(failMap.pages))
    expect(scenarios.map((s) => s.id).sort()).toEqual([...mapIds].sort())
    for (const s of scenarios) expect(mapIds.has(s.id), `${s.id} 不在表里`).toBe(true)
  })

  it('每页的 runtime 与 registry 一致（否则框架页会被当手写页跑，langgraph 注入不上）', () => {
    for (const s of scenarios) {
      expect(failMap.pages[s.id].runtime, `${s.id} runtime`).toBe(s.runtime)
    }
  })

  it('每页的标签集合与 doc.md 的 fails_when 一致（双向，不许有死条目）', () => {
    // 遍历扫盘得到的**所有**页，不只 registry 的 2 页：多档页的标签契约才是本次的真实形状
    for (const { pageId, dir } of PAGES) {
      expect(Object.keys(failMap.pages[pageId].tags).sort(), `${pageId} tags`).toEqual(docTags(dir).sort())
    }
  })

  it('真表按 fail_kind 分档无违例（A6：mechanism 页走 notEquals，silent 页走 completed + quality-gate）', () => {
    for (const { pageId, dir } of PAGES) {
      const page = { pageId, file: `src/scenarios/${dir}/doc.md`, tags: docTags(dir).map((tag) => ({ tag, line: 1 })), kinds: docKinds(dir) }
      expect(checkKinds(failMap as any, [page]), `${pageId} 分档`).toEqual([])
    }
  })

  it('每条标签的 fixture 都是 fail* 形态（A11：不再只认 "fail" 一个档名），且有 terminatedBy 证据', () => {
    for (const [pageId, page] of Object.entries(failMap.pages)) {
      for (const [tag, entry] of Object.entries(page.tags)) {
        expect(entry.fixture, `${pageId}/${tag} fixture`).toMatch(FIXTURE_TONE_RE)
        expect(entry.evidence.some((e) => e.kind === 'terminatedBy'), `${pageId}/${tag} 缺 terminatedBy`).toBe(true)
      }
    }
  })

  it('真表里 silent 条目绑的是专项档（A11：同页两档各跑各的 trace）', () => {
    for (const [pageId, page] of Object.entries(failMap.pages)) {
      for (const [tag, entry] of Object.entries(page.tags)) {
        if (entry.fail_kind !== 'silent') continue
        expect(entry.fixture, `${pageId}/${tag} 是 silent 条目，必须绑非 "fail" 的专项档`).not.toBe('fail')
      }
    }
  })
})

describe('§1.1 schema:budget-exhaustion-typed：撞预算的 trace 必须带类型化证据', () => {
  // 档集合从真表推导（每页标签绑的档 ∪ 对照档 also）：新增页/新增档自动纳入，不写第二份清单。
  // 判据是**数据驱动**的：不看页名，只看「这条 trace 是不是真的撞了预算」——
  // 任何因步数上限终止的 trace 都必须有 guard.block{rule:'steps-over-max'}（§1.1 原文）。
  const targets = Object.entries(failMap.pages).flatMap(([pageId, page]) => {
    const tones = [...new Set(Object.values(page.tags).flatMap((t) => [t.fixture, t.also]).filter(Boolean) as string[])]
    return tones.map((tone) => ({ pageId, tone, runtime: page.runtime }))
  })

  for (const { pageId, tone, runtime } of targets) {
    it(`${pageId} · ${tone}：撞预算 ⇒ 恰好一条 guard.block{steps-over-max}`, async () => {
      const trace = await runPageFixture({ scenarioDir: join(REPO, 'src/scenarios', scenarioDir(pageId)), tone, runtime })
      const exhausted = trace.events.some((e) => e.type === 'note' && String(e.text).includes('steps-over-max'))
      if (!exhausted) return // 这一档没撞预算：由它自己的证据形态负责（mechanism/silent 各有判据）
      const blocks = trace.events.filter((e) => e.type === 'guard.block' && e.rule === 'steps-over-max')
      expect(blocks, `${pageId}/${tone} 撞了预算却没有 guard.block{rule:'steps-over-max'}：终止原因在事件层又变回不可区分`).toHaveLength(1)
      // 先记账再收尾：证据必须紧贴 runtime 的 error note 之前（重复 emit 也算记账错）
      const at = trace.events.findIndex((e) => e.type === 'guard.block' && e.rule === 'steps-over-max')
      expect(trace.events[at + 1]?.type).toBe('note')
      // 门 1 契约不因这条证据而破：预算耗尽的 trace 仍是合法 trace（steps-under-max 不把它们算进用户步数）
      expect(validate(trace, trace.declared)).toEqual([])
    })
  }
})

describe('门 6 · fail fixture：证据只认事件，不认断言字段', () => {
  const trace = {
    terminatedBy: 'error',
    events: [
      { type: 'guard.block', rule: 'checkpoint-failed' },
      { type: 'note', text: 'error: steps-over-max:40' },
      { type: 'note', text: 'marker:终稿 turns=2' },
    ],
  }

  it('terminatedBy 用 notEquals 判「没跑完」', () => {
    expect(evidenceHolds({ kind: 'terminatedBy', notEquals: 'completed' }, trace)).toBe(true)
    expect(evidenceHolds({ kind: 'terminatedBy', notEquals: 'completed' }, { ...trace, terminatedBy: 'completed' })).toBe(false)
  })

  it('guard.block 按 rule 精确匹配（不匹配 = 没有这条证据）', () => {
    expect(evidenceHolds({ kind: 'guard.block', rule: 'checkpoint-failed' }, trace)).toBe(true)
    expect(evidenceHolds({ kind: 'guard.block', rule: 'other-rule' }, trace)).toBe(false)
  })

  it('note 按文本子串匹配，且只认事件流里的 note', () => {
    expect(evidenceHolds({ kind: 'note', contains: 'steps-over-max' }, trace)).toBe(true)
    expect(evidenceHolds({ kind: 'note', contains: 'marker:终稿' }, trace)).toBe(true)
    expect(evidenceHolds({ kind: 'note', contains: 'steps-over-max' }, { ...trace, events: [] })).toBe(false)
  })

  it('实现里不读 fixture 的 expect 字段（只声明、不演示的形态从机制上被排除）', () => {
    const lib = readFileSync(join(REPO, 'scripts/lib/fail-fixtures.mjs'), 'utf8')
    expect(lib).not.toMatch(/\.expect\b/)
    expect(lib).not.toMatch(/expect\.(marker|terminatedBy)/)
  })
})