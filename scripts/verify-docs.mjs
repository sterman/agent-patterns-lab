#!/usr/bin/env node
// 门 6（离线档）：两件事都在这一个入口里。
//   A. doc.md front-matter 校验（字段 / 词表 / cost / 时钟）
//   B. fail fixture 档：catalog §3 硬约束 —— 每个标签在该页有可触发的 fail fixture，
//      且**真的把它跑起来**，在事件流里找证据（terminatedBy≠completed / guard.block / 该页 note）。
//      B 会执行页面的真实代码（scripts/lib/ts-runtime.mjs 加载真 core），不复制执行核心。
// 契约见 docs/acceptance-gates.md §6 / §6.0；映射表在 src/registry/fail-fixtures.json。
//
// 用法：
//   node scripts/verify-docs.mjs                       # 扫 src/scenarios/**/doc.md（离线档）
//   node scripts/verify-docs.mjs --file <doc.md> ...   # 只校验指定文件（路径触发档：只跑这些文件的源）
//   node scripts/verify-docs.mjs --now 2026-11-08      # 注入时钟，用于 verified ≤90 天判定
//   node scripts/verify-docs.mjs --now-today           # 脚本自己解析本地当天日期，并把它打进输出
//   node scripts/verify-docs.mjs --file <doc.md> --page <页id>   # 把仓外 doc 绑到一页（否则它的标签无从验证）
//   node scripts/verify-docs.mjs --fail-map <json>     # 换映射表（只给测试注入坏表用；入口自检禁止它出现在 gate:docs 里）
//   node scripts/verify-docs.mjs --online              # 在线全量档（nightly）：逐条 HTTP 取源、记状态
//   node scripts/verify-docs.mjs --online --dry-run    # 在线档的判定路径，但一次网络都不打（可离线复跑）
//
// 另有一条**全量都做**的静态检查（不看 front-matter，只看正文）：
//   `doc.md` 正文里的 markdown 相对链接 `](target)` 必须能按该文件所在目录 resolve 到真实文件 ——
//   页 12 ↔ 页 5 两条互链各少一级 `../`、双向 404，连续三张卡都没发现，就是因为这条从来没人解析。
//
// 另两条**全量都做**的静态检查（只看源码与正文，与 fixtures 无关）：
//   U15 `prose.measured-claim`：`cost.source: mock-fixtures` 的页，正文出现「实测」且前一字符不是「未」→ 红
//       （front-matter 的 cost 注释不算正文；`未实测` / `mock 实跑` 是允许的写法）—— scripts/lib/mock-prose.mjs
//   U16 `framework:no_retry_no_jitter`：registry 里 `runtime: 'framework'` 的页，不许出现 retryPolicy /
//       maxAttempts / jitter 一类配置（重试次数必须 = 1），也不许 import 真实 provider SDK / 网络出口
//       （provider 必须 = mock，只走注入的 ctx.llm）—— scripts/lib/framework-determinism.mjs
//       扫描集合从 registry 推出，不手抄文件名；汇总行的 `framework=已扫/分母（langgraph 版本）` 是判读点。
//
// 另两条 page-context 对账（只有绑得到页才做；跳过会打 notice，不静默放行）：
//   U5 `injected_globals` 必须等于页面源码实际引用的注入源（Date / Math / performance）—— scripts/lib/injected-globals.mjs
//   U3 `cost.oneshot` 必须等于 fixtures.ts 声明的同任务单次直调基线（有基线才准报倍数）—— scripts/lib/cost-baseline.mjs
//
// 三档（§6 表）在本脚本里的落点：
//   离线           —— 无 flag：front-matter / 词表 / fixtures / 源的结构校验，不取网。
//   路径触发       —— `--file`：页面范围 = 给定文件，**源范围也缩到这些文件**（summary 的 `sources=k/m`
//                     是这条的机器判读点：全量 16/16 vs 单文件 1/1）。每页源上限 4（§6 原文）。
//   在线全量       —— `--online`：全部页的全部源逐条取网；失败 = 违规 + `issue …` 行 + `stale …` 行。
//                     网络只走注入的 `fetcher`（默认 globalThis.fetch），只在 `--online` 分支里出现。
//
// 时钟口径：脚本从不隐式读真实时钟。
//   --now <ISO>  完全由调用方注入，可复现。
//   --now-today  脚本解析本地当天日期（唯一一处主动取时间的入口，因为 gate:docs 需要一个「今天」），
//                解析结果固定打进输出 `now=YYYY-MM-DD`，所以红的时候照着那个日期用 --now 重跑必得同一结论。
//   两者都不给   跳过过期检查并打印 notice —— 结果不随墙上时钟漂移。
//   两个同时给   用法错误（谁说了算不明确就不猜）。
//
// 页 id = 场景目录名（src/scenarios/<section>/<pageId>/doc.md）。仓外文件（测试临时 doc）只跑 front-matter，
// 不参与 fail fixture 档，并在输出里打 notice —— 跳过要说出来，不静默放行。
//
// 词表口径：fails_when 的受控词表从 docs/pattern-catalog.md §3 解析，不在本文件留副本。
// 反向门：catalog §1/§2 表格里出现的标签若不在 §3 词表里，本脚本也红 —— 文档两处真源分家同样是漂移。
//
// 退出码：0 = 全绿；1 = 有违规；2 = 用法错误（参数缺失/文件读不到）。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve, relative } from 'node:path'
import { checkEntrypoints, normalizeKinds, verifyFailFixtures } from './lib/fail-fixtures.mjs'
import { checkSources, SOURCES_PER_PAGE_MAX } from './lib/doc-sources.mjs'
import { checkInjectedGlobals } from './lib/injected-globals.mjs'
import { COST_KEYS, checkCostBaseline, readFixtureOneshots } from './lib/cost-baseline.mjs'
import { checkMockProse } from './lib/mock-prose.mjs'
import { checkFrameworkDeterminism } from './lib/framework-determinism.mjs'
import { createTsLoader, loadRuntime } from './lib/ts-runtime.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '..')
const CATALOG = join(REPO_ROOT, 'docs/pattern-catalog.md')
const FAIL_MAP = join(REPO_ROOT, 'src/registry/fail-fixtures.json')
const SCENARIOS_ROOT = join(REPO_ROOT, 'src/scenarios')
const FAIL_KINDS = ['mechanism', 'model-flake', 'silent']
const TOP_KEYS = [
  'title',
  'verified',
  'fails_when',
  'fail_kind',
  'injected_globals',
  'cost',
  'sources',
  'tools',
  'stale',
  'task_id',
  // 双栈（K1）：doc 是**页级**资产，stacks 只声明本页可切换的两栈，正文不按栈复制。
  // 值形态是行内数组 `[langgraph, ai-sdk]`，语义校验在 registry/tests，本脚本只认它是合法顶层字段。
  'stacks',
]
const VERIFIED_MAX_AGE_DAYS = 90
const DAY_MS = 86_400_000

// ── front-matter 解析（YAML 子集，带行号）────────────────────────────────────
// 只需要覆盖 doc.md 实际用到的形状：标量、行内数组 [a, b]、块序列、序列里的映射、
// 一层嵌套映射。不支持锚点/多行折叠——用到时报「不支持的语法」比猜一个值好。

const stripComment = (s) => {
  let out = ''
  let quote = null
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quote) {
      if (ch === quote) quote = null
      out += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      out += ch
      continue
    }
    if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) break
    out += ch
  }
  return out
}

const parseScalar = (raw) => {
  const t = raw.trim()
  if (t === '') return null
  if (t === 'null' || t === '~') return null
  if (t === 'true') return true
  if (t === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t)
  if (t.startsWith('[') && t.endsWith(']')) {
    const body = t.slice(1, -1).trim()
    return body === '' ? [] : body.split(',').map((part) => parseScalar(part)).filter((v) => v !== null)
  }
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1)
  return t
}

const KEY_LINE = /^([^:#]+):(\s+(.*))?$/

function parseMap(arr, i, indent, path, lines) {
  const obj = {}
  while (i < arr.length && arr[i].indent === indent && !arr[i].raw.startsWith('-')) {
    const line = arr[i]
    const m = line.raw.match(KEY_LINE)
    if (!m) {
      i++
      continue
    }
    const key = m[1].trim()
    const rest = m[2] === undefined ? '' : m[3] ?? ''
    const p = path ? `${path}.${key}` : key
    lines[p] = line.no
    i++
    if (rest.trim() === '') {
      if (i < arr.length && arr[i].indent > indent) {
        const r = parseNode(arr, i, arr[i].indent, p, lines)
        obj[key] = r.value
        i = r.next
      } else {
        obj[key] = null
      }
    } else {
      obj[key] = parseScalar(rest)
    }
  }
  return { value: obj, next: i }
}

function parseSeq(arr, i, indent, path, lines) {
  const out = []
  while (i < arr.length && arr[i].indent === indent && (arr[i].raw === '-' || arr[i].raw.startsWith('- '))) {
    const line = arr[i]
    const content = line.raw === '-' ? '' : line.raw.slice(2).trim()
    const p = `${path}[${out.length}]`
    lines[p] = line.no
    if (content === '') {
      i++
      if (i < arr.length && arr[i].indent > indent) {
        const r = parseNode(arr, i, arr[i].indent, p, lines)
        out.push(r.value)
        i = r.next
      } else {
        out.push(null)
      }
      continue
    }
    if (KEY_LINE.test(content) && !content.startsWith('[')) {
      // "- key: value" —— 把这一行改写成映射的首行，后续同缩进的键归同一项。
      arr[i] = { raw: content, indent: indent + 2, no: line.no }
      const r = parseMap(arr, i, indent + 2, p, lines)
      out.push(r.value)
      i = r.next
      continue
    }
    out.push(parseScalar(content))
    i++
  }
  return { value: out, next: i }
}

function parseNode(arr, i, indent, path, lines) {
  if (arr[i].raw === '-' || arr[i].raw.startsWith('- ')) return parseSeq(arr, i, indent, path, lines)
  return parseMap(arr, i, indent, path, lines)
}

/** 解析 front-matter。返回 { data, lines, error }，error 是 { line, field, message }。 */
export function parseFrontMatter(text) {
  const raw = text.split(/\r?\n/)
  if (raw[0]?.trim() !== '---') {
    return { data: null, lines: {}, error: { line: 1, field: 'frontmatter', message: '文件第 1 行不是 ---，缺 front-matter' } }
  }
  const end = raw.findIndex((l, idx) => idx > 0 && l.trim() === '---')
  if (end < 0) return { data: null, lines: {}, error: { line: 1, field: 'frontmatter', message: 'front-matter 没有闭合的 ---' } }

  const arr = []
  for (let idx = 1; idx < end; idx++) {
    const text = stripComment(raw[idx]).replace(/\s+$/, '')
    if (text.trim() === '') continue
    const indent = text.length - text.trimStart().length
    if (text.trimStart().startsWith('\t')) {
      return { data: null, lines: {}, error: { line: idx + 1, field: 'frontmatter', message: 'front-matter 里禁止 tab 缩进' } }
    }
    arr.push({ raw: text.trimStart(), indent, no: idx + 1 })
  }
  if (arr.length === 0) return { data: {}, lines: {}, error: null }
  const lines = {}
  const { value } = parseNode(arr, 0, arr[0].indent, '', lines)
  return { data: value ?? {}, lines, error: null }
}

// ── catalog 解析：§3 词表 + §1/§2 表格标签（反向门）──────────────────────────

const sectionBody = (text, heading) => {
  const rows = text.split(/\r?\n/)
  const start = rows.findIndex((l) => l.startsWith(heading))
  if (start < 0) return null
  const body = []
  for (let i = start + 1; i < rows.length; i++) {
    if (/^##\s/.test(rows[i])) break
    body.push({ text: rows[i], no: i + 1 })
  }
  return body
}

/** 从 catalog §3 解析受控词表（只取正文列表，不取变更记录里的历史标签）。 */
export function parseVocab(catalogText) {
  const body = sectionBody(catalogText, '## 3.')
  if (!body) return { vocab: [], line: 1, error: '找不到 §3 fails_when 受控词表' }
  const tags = []
  for (const row of body) {
    if (/^\s*\*\*(变更记录|硬约束)\*\*/.test(row.text)) break
    if (row.text.startsWith('|') || row.text.trim().startsWith('#')) continue
    for (const m of row.text.matchAll(/`([^`]+)`/g)) tags.push(m[1].trim())
  }
  const bad = tags.filter((t) => !/^[a-z][a-z0-9_]*$/.test(t))
  const dup = tags.filter((t, i) => tags.indexOf(t) !== i)
  let error = null
  if (tags.length === 0) error = '§3 没有解析到任何标签（词表不能为空）'
  else if (bad.length) error = `§3 词表含非法形状的标签：${bad.join(', ')}（只允许 a-z0-9_）`
  else if (dup.length) error = `§3 词表有重复标签：${[...new Set(dup)].join(', ')}`
  return { vocab: [...new Set(tags)], line: body[0]?.no ?? 1, error }
}

/** §1/§2 表格最后一列的标签 —— 反向门：这些标签必须都在 §3 里。 */
export function parseTableTags(catalogText) {
  const out = []
  for (const heading of ['## 1.', '## 2.']) {
    for (const row of sectionBody(catalogText, heading) ?? []) {
      if (!row.text.startsWith('|')) continue
      const cells = row.text.split('|').slice(1, -1)
      if (cells.length === 0) continue
      const last = cells[cells.length - 1]
      for (const m of last.matchAll(/`([^`]+)`/g)) {
        const tag = m[1].trim()
        if (/^[a-z][a-z0-9_]*$/.test(tag)) out.push({ tag, line: row.no })
      }
    }
  }
  return out
}

// ── 校验 ─────────────────────────────────────────────────────────────────────

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const isStr = (v) => typeof v === 'string' && v.trim() !== ''

/**
 * 校验一份 doc.md。
 * @returns {{ violations: Array, notices: Array }} violation 里每条都带 file/line/field/message
 */
export function verifyDoc({ text, file = 'doc.md', vocab, catalogTags = [], now = null }) {
  const violations = []
  const notices = []
  const { data, lines, error } = parseFrontMatter(text)
  const at = (field, fallback = 1) => lines[field] ?? fallback
  const add = (field, message, code = 'invalid') => violations.push({ file, line: at(field), field, message, code })

  if (error) {
    violations.push({ file, line: error.line, field: error.field, message: error.message, code: 'frontmatter' })
    return { violations, notices }
  }

  for (const key of Object.keys(data)) {
    if (!TOP_KEYS.includes(key)) add(key, `未知字段（schema 见 acceptance-gates §6；新增字段要先改契约）`, 'schema.unknown')
  }

  if (!isStr(data.title)) add('title', 'title 必须是非空字符串', 'schema.missing')

  // verified：null（未验证）或 ISO 日期且不超过 90 天
  if (!('verified' in data)) {
    add('verified', '缺 verified 字段（未验证请显式写 null）', 'schema.missing')
  } else if (data.verified !== null) {
    const v = data.verified
    if (!isStr(v) || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      add('verified', `verified 只接受 null 或 YYYY-MM-DD，收到 ${JSON.stringify(v)}`, 'schema.invalid')
    } else {
      const t = Date.parse(`${v}T00:00:00Z`)
      if (Number.isNaN(t)) {
        add('verified', `verified 不是合法日期：${v}`, 'schema.invalid')
      } else if (now === null) {
        notices.push({ file, field: 'verified', message: `verified=${v} 未校验有效期（没注入 --now）` })
      } else {
        const nowMs = now instanceof Date ? now.getTime() : Date.parse(now)
        if (Number.isNaN(nowMs)) add('verified', `--now 不是合法日期：${String(now)}`, 'usage')
        else {
          const ageDays = Math.floor((nowMs - t) / DAY_MS)
          if (ageDays < 0) add('verified', `verified=${v} 在未来（now=${new Date(nowMs).toISOString().slice(0, 10)}）—— 未发生的验证不算验证`, 'verified.future')
          else if (ageDays > VERIFIED_MAX_AGE_DAYS) add('verified', `verified=${v} 已 ${ageDays} 天未复核（上限 ${VERIFIED_MAX_AGE_DAYS} 天）`, 'verified.stale')
          else notices.push({ file, field: 'verified', message: `verified=${v}，${ageDays} 天前复核` })
        }
      }
    }
  }

  // fails_when：1–3 个标签，且必须在 §3 词表里
  if (!('fails_when' in data)) {
    add('fails_when', '缺 fails_when（1–3 个 §3 受控标签）', 'schema.missing')
  } else {
    const v = data.fails_when
    if (!Array.isArray(v)) add('fails_when', 'fails_when 必须是数组（1–3 个标签）', 'schema.invalid')
    else if (v.length < 1 || v.length > 3) add('fails_when', `fails_when 必须 1–3 个标签，收到 ${v.length} 个`, 'schema.invalid')
    else {
      const seen = new Set()
      for (const tag of v) {
        if (!isStr(tag)) {
          add('fails_when', `标签必须是非空字符串，收到 ${JSON.stringify(tag)}`, 'schema.invalid')
          continue
        }
        if (seen.has(tag)) add('fails_when', `重复标签 ${tag}`, 'schema.invalid')
        seen.add(tag)
        if (!vocab.includes(tag)) {
          const hint = catalogTags.find((t) => t.tag === tag.replace(/-/g, '_'))
          add('fails_when', `标签 ${tag} 不在 catalog §3 词表里${hint ? `（§1/§2 表格里写的是 ${hint.tag}，两处已分家）` : ''}`, 'vocab.unknown')
        }
      }
    }
  }

  // fail_kind：mechanism / model-flake / silent，可多值（catalog §9）
  if (!('fail_kind' in data)) {
    add('fail_kind', '缺 fail_kind（mechanism / model-flake / silent）', 'schema.missing')
  } else {
    const v = data.fail_kind
    const list = Array.isArray(v) ? v : [v]
    if (Array.isArray(v) && (v.length < 1 || v.length > 3)) add('fail_kind', `fail_kind 数组必须 1–3 个值，收到 ${v.length} 个`, 'schema.invalid')
    for (const kind of list) {
      if (!FAIL_KINDS.includes(kind)) add('fail_kind', `fail_kind ${JSON.stringify(kind)} 不在 ${FAIL_KINDS.join(' / ')} 之内`, 'value.invalid')
    }
  }

  // injected_globals：必须写明（空数组也算写明）
  if (!('injected_globals' in data)) {
    add('injected_globals', '缺 injected_globals（不注入就显式写 []）', 'schema.missing')
  } else {
    const v = data.injected_globals
    if (!Array.isArray(v)) add('injected_globals', 'injected_globals 必须是数组（不注入写 []）', 'schema.invalid')
    else if (v.some((g) => !isStr(g))) add('injected_globals', 'injected_globals 每项必须是非空字符串', 'value.invalid')
  }

  // cost：见 acceptance-gates §6.1
  if (!('cost' in data)) {
    add('cost', '缺 cost 块（unit/measured/range|value/source）', 'schema.missing')
  } else if (data.cost === null || typeof data.cost !== 'object' || Array.isArray(data.cost)) {
    add('cost', 'cost 必须是映射（unit/measured/range|value/source）', 'schema.invalid')
  } else {
    const c = data.cost
    // cost 的键是闭集：新增键先改 §6.1。拼错（oneShot / one_shot）不许静默通过 —— 那正是
    // 「字段写了但没人读」的形态，U3 的原始缺陷就是这么活下来的。
    for (const key of Object.keys(c)) {
      if (!COST_KEYS.includes(key)) {
        add(`cost.${key}`, `未知 cost 字段 ${key}：§6.1 只定义 ${COST_KEYS.join(' / ')}（新增字段要先改契约）`, 'schema.unknown')
      }
    }
    if (!['char-ratio', 'token-ratio'].includes(c.unit)) add('cost.unit', `cost.unit 只能是 char-ratio / token-ratio，收到 ${JSON.stringify(c.unit)}`, 'value.invalid')
    if (typeof c.measured !== 'boolean') add('cost.measured', 'cost.measured 必须是布尔值', 'schema.invalid')

    // cost.source：闭集（§6.1 第 7 条）。三态：三个字面量 / http(s) URL / 其余一律红。
    // 文案与实现必须同源 —— 报错里列的枚举就是下面这条判据用的枚举，不许各写一份。
    const SOURCE_LITERALS = ['catalog-v1', 'author-estimate', 'mock-fixtures']
    const SOURCE_ENUM_TEXT = 'catalog-v1 / http(s)://… / author-estimate / mock-fixtures'
    const isSourceUrl = (v) => /^https?:\/\/\S+$/.test(v)
    if (!isStr(c.source)) {
      add('cost.source', `cost.source 必填，闭集：${SOURCE_ENUM_TEXT}`, 'schema.missing')
    } else if (!SOURCE_LITERALS.includes(c.source) && !isSourceUrl(c.source)) {
      add('cost.source', `cost.source ${JSON.stringify(c.source)} 不在闭集内：${SOURCE_ENUM_TEXT}（§6.1 第 7 条；自造来源名等于绕过来源可追）`, 'value.invalid')
    } else if (c.source === 'author-estimate') {
      // 文案逐字引用 §6.1（「作者估计，未经实测」，真源 src/render/banners.ts 的 AUTHOR_ESTIMATE_BANNER_TEXT）。
      // notice 不进退出码，但它是人审的唯一指路牌 —— 写错字等于把人指向另一句文案，故与契约逐字对齐。
      notices.push({ file, field: 'cost.source', message: '⚠️ source=author-estimate：页面须显示「作者估计，未经实测」横幅（§6.1 逐字文案，一字不改；渲染侧无门，人审）' })
    }

    // mock-fixtures 配对（§6.1 第 7 条）：fixture 实测不等于真模型实测，只能配 measured: false + 区间。
    if (c.source === 'mock-fixtures' && typeof c.measured === 'boolean' && c.measured !== false) {
      add('cost.source', "source: mock-fixtures 只能配 measured: false 并给 range（fixture 实测不是真模型实测；要写单值得换 catalog-v1 / URL 这类真实测来源）", 'value.invalid')
    }
    if (c.measured === false) {
      if (!Array.isArray(c.range) || c.range.length !== 2 || !c.range.every(isNum)) {
        add('cost.range', 'measured: false 时只准写区间 range: [min, max]（两个数字）', 'schema.missing')
      } else if (c.range[0] > c.range[1]) {
        add('cost.range', `range 下界 ${c.range[0]} 大于上界 ${c.range[1]}`, 'value.invalid')
      } else if (c.range[0] === c.range[1]) {
        add('cost.range', 'measured: false 时区间上下界不得相等（单值等于宣称实测）', 'value.invalid')
      }
      if ('value' in c) add('cost.value', 'measured: false 时禁止写单值 value（§6.1）', 'value.invalid')
    } else if (c.measured === true) {
      if (!isNum(c.value)) add('cost.value', 'measured: true 时必须写实测单值 value', 'schema.missing')
      if ('range' in c) add('cost.range', 'measured: true 时用 value，不写 range', 'value.invalid')
    }
    if (c.unit === 'token-ratio' && c.measured !== true) add('cost.unit', 'token-ratio 只在接真模型 usage（measured: true）后可用；mock 阶段只能 char-ratio', 'value.invalid')
  }

  // sources：至少一条可追来源，上限见 §6 路径触发档（≤4 URL/页）
  if (!('sources' in data)) {
    add('sources', '缺 sources（至少一条官方/权威来源）', 'schema.missing')
  } else if (!Array.isArray(data.sources) || data.sources.length === 0) {
    add('sources', 'sources 必须是至少一项的数组', 'schema.invalid')
  } else {
    data.sources.forEach((s, i) => {
      if (!s || typeof s !== 'object' || Array.isArray(s)) return add('sources', `sources[${i}] 必须是 {url, kind, assert}`, 'schema.invalid')
      if (!isStr(s.url) || !/^https?:\/\/\S+$/.test(s.url)) add(`sources[${i}].url`, 'sources[].url 必须是 http(s) URL', 'value.invalid')
      if (!isStr(s.kind)) add(`sources[${i}].kind`, 'sources[].kind 必填', 'schema.missing')
      if (!Array.isArray(s.assert) || s.assert.length === 0 || s.assert.some((a) => !isStr(a))) add(`sources[${i}].assert`, 'sources[].assert 必须是非空的字符串数组（来源里断言了什么）', 'schema.invalid')
    })
    // §6 路径触发档：「只跑改动文件里的源（≤4 URL）」。上限不达标就没法只跑改动页 —— 不是性能问题，是范围契约。
    if (data.sources.length > SOURCES_PER_PAGE_MAX) {
      add('sources', `sources 最多 ${SOURCES_PER_PAGE_MAX} 条（§6 路径触发档只跑改动页的源，≤4 URL），收到 ${data.sources.length} 条 —— 超了要拆页，不是把门跑慢`, 'sources.limit')
    }
  }

  // tools：license 机器来源（§6 离线档）
  if ('tools' in data && data.tools !== null) {
    if (!Array.isArray(data.tools)) add('tools', 'tools 必须是数组（无工具写 []）', 'schema.invalid')
    else
      data.tools.forEach((t, i) => {
        if (!t || typeof t !== 'object' || Array.isArray(t)) return add('tools', `tools[${i}] 必须是映射`, 'schema.invalid')
        if (!isStr(t.name)) add(`tools[${i}].name`, 'tools[].name 必填', 'schema.missing')
        if (!isStr(t.license)) add(`tools[${i}].license`, 'tools[].license 必填（未知写 unknown）', 'schema.missing')
        else if (t.license === 'unknown') {
          if (t.license_source !== 'none-found') add(`tools[${i}].license_source`, 'license: unknown 必须配 license_source: none-found', 'schema.invalid')
          else notices.push({ file, field: `tools[${i}].license`, message: `⚠️ ${t.name} 许可未核实（license: unknown / none-found），页面须显示 ⚠️` })
        } else if (!isStr(t.license_source)) {
          add(`tools[${i}].license_source`, 'license 非 unknown 时必须写明来源（package.json / URL）', 'schema.missing')
        }
      })
  }

  if ('stale' in data && data.stale !== null && data.stale !== false) {
    notices.push({ file, field: 'stale', message: `页面标了 stale（${String(data.stale)}），必须渲染横幅` })
  }

  return { violations, notices }
}

/** catalog 自身的反向门：§1/§2 表格标签必须都在 §3 词表里。 */
export function verifyCatalog(catalogText) {
  const violations = []
  const { vocab, line, error } = parseVocab(catalogText)
  if (error) violations.push({ file: 'docs/pattern-catalog.md', line, field: '§3', message: error, code: 'catalog.vocab' })
  if (vocab.length > 0) {
    for (const { tag, line: tagLine } of parseTableTags(catalogText)) {
      if (!vocab.includes(tag)) {
        violations.push({ file: 'docs/pattern-catalog.md', line: tagLine, field: '§2', message: `表格里的标签 ${tag} 不在 §3 词表里（两处真源已分家）`, code: 'catalog.drift' })
      }
    }
  }
  return { violations, vocab }
}

// ── doc.md 正文相对链接（门 6 离线档静态检查）────────────────────────────────
// 治的病：页 12 `advanced/reflection/doc.md` ↔ 页 5 `base/evaluator-optimizer/doc.md` 两条互链
// 各少一级 `../`，双向 404，连续三张卡（写 / QA / 文档）都没发现 —— 页面、标签、fixtures 都有人管，
// 唯独正文里的 `](...)` 从没被解析过。这条检查只回答一个问题：按本文件目录 resolve，目标文件在不在。
//
// 跳过的四类都不是「相对路径解析失败」语义：http(s):// 等带 scheme 的、协议相对的 `//`、页内锚点 `#`、
// 以及剥掉 `#fragment` / `?query` 后为空的目标。front-matter 不是正文，整段跳过（YAML 里的 URL 不是链接）。
//
// 分母护栏：全量档下，**扫到的页必须覆盖 src/registry.ts 的每一页**（分母取 registry，不取扫描器）——
// 扫描器少扫一页就是假绿，所以少一页必红。扫描结果里多出来的页（测试副本、未接线草稿）只打 notice
// 不进分母：把它算成违约会让「副本里加一页」变成假红，而副本正是现有测试的主场景。
const LINK_TOKEN = /\]\(([^)]*)\)/g
const LINK_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/** 抽出一份 doc.md 正文里的 markdown 链接目标（带行号；正文从 front-matter 之后算起）。 */
export function extractDocLinks(text) {
  const rows = text.split(/\r?\n/)
  let bodyStart = 0
  if (rows[0]?.trim() === '---') {
    const close = rows.findIndex((l, i) => i > 0 && l.trim() === '---')
    if (close > 0) bodyStart = close + 1
  }
  const out = []
  for (let i = bodyStart; i < rows.length; i++) {
    for (const m of rows[i].matchAll(LINK_TOKEN)) {
      const raw = m[1].trim()
      if (raw === '') continue
      // `[x](a.md "title")`：只取路径那一截（路径本身带空格的情况不支持 —— 需要时改用 <> 包裹形式）
      const target = raw.split(/\s+/)[0]
      if (LINK_SCHEME.test(target) || target.startsWith('//')) continue // http(s):// · mailto: · 其它 scheme
      if (target.startsWith('#')) continue // 页内锚点
      const pathPart = target.split('#')[0].split('?')[0]
      if (pathPart === '') continue // 纯锚点 / 纯查询
      out.push({ line: i + 1, target, pathPart })
    }
  }
  return out
}

/** registry 的页集合（分母真源：src/registry.ts 的 scenarios 数组，id = 场景目录名）。 */
export function readRegistryPageIds(root = REPO_ROOT) {
  return readRegistryScenarios(root).map((p) => p.id)
}

/**
 * registry 的页集合 + 每页的 runtime 标记 —— 两条分母共用的真源：
 *   · 正文相对链接的 `docs=k/n`（只要 id）
 *   · 框架页确定性的 `framework=k/n`（只要 `runtime === 'framework'` 的页）
 * 合成一处读，是为了让「盘上多一页 / 少一页 / 改了 runtime」在两处同时生效，不出现两个读者各自漂移。
 *
 * @param {string} root
 * @returns {Array<{ id: string, runtime: string | null }>}
 */
export function readRegistryScenarios(root = REPO_ROOT) {
  const text = readFileSync(join(root, 'src/registry.ts'), 'utf8')
  const start = text.indexOf('export const scenarios')
  if (start < 0) return []
  const out = []
  for (const chunk of text.slice(start).split(/\n {2}\{\n/).slice(1)) {
    const id = chunk.match(/^\s*id: '([^']+)',\s*$/m)?.[1]
    if (!id) continue
    const runtime = chunk.match(/^\s*runtime: '([^']+)',\s*$/m)?.[1] ?? null
    out.push({ id, runtime })
  }
  return out
}

/**
 * 相对链接检查 + registry 分母护栏。
 * @param docs [{ abs, file, text }] —— abs 用于 resolve，file 用于报错显示
 * @param registryIds readRegistryPageIds() 的结果
 * @param fullScan 是否全量档（--file 路径触发档下不提分母）
 */
export function checkDocLinks({ docs, registryIds = [], fullScan = true }) {
  const violations = []
  const notices = []
  const scanned = new Set()
  let total = 0
  let broken = 0
  for (const doc of docs) {
    scanned.add(basename(dirname(doc.abs)))
    for (const { line, target, pathPart } of extractDocLinks(doc.text)) {
      total += 1
      const resolvedPath = resolve(dirname(doc.abs), pathPart)
      if (!existsSync(resolvedPath)) {
        broken += 1
        violations.push({
          file: doc.file,
          line,
          field: 'link',
          message: `相对链接 ${target} 解析不到 → ${display(resolvedPath)}（按本文件所在目录 resolve，这个路径不存在）`,
          code: 'link.unresolved',
        })
      }
    }
  }

  let coverage
  if (!fullScan) {
    coverage = `docs=${scanned.size} 页（路径触发·不提 registry 分母）`
  } else if (registryIds.length === 0) {
    // 解析不出分母就不许判绿：分母为 0 时任何扫描结果都能「通过」。
    violations.push({
      file: 'src/registry.ts',
      line: 1,
      field: 'registry',
      message: '解析不到 registry 的页集合（分母为空 → 扫描结果再漂亮也不算通过）',
      code: 'links.registry',
    })
    coverage = 'docs=0/0'
  } else {
    const found = registryIds.filter((id) => scanned.has(id))
    for (const id of registryIds) {
      if (scanned.has(id)) continue
      violations.push({
        file: 'src/scenarios',
        line: 1,
        field: 'glob',
        message: `registry 里有页 ${id}，本次扫描没扫到它的 doc.md（分母取 registry：少扫一页不算通过）`,
        code: 'links.page-missing',
      })
    }
    // 分母双向闭合：found ⊆ registry（盘上多出来的页 = 未注册 = 不在分母里 = 没人验 → 红）
    //                found ⊇ registry（registry 有页但没扫到 → 上面的 links.page-missing）
    // 两个方向都守住，分母才不会单边缩水还把汇总行照得绿油油。
    // extra 按 id 字典序输出，保证同一份输入每次报同一批行（可 diff）。
    const extra = [...scanned].filter((id) => !registryIds.includes(id)).sort()
    for (const id of extra) {
      violations.push({
        file: 'src/scenarios',
        line: 1,
        field: 'registry',
        message: `src/scenarios 下有页 ${id} 的 doc.md，但 src/registry.ts 里没有这一页（未注册 = 不在分母里 = 没人验；补注册或删页）`,
        code: 'page.unregistered',
      })
    }
    // 没有 extra 时格式保持原样（既有集成用例断言 docs=16/16 逐字节相等）；
    // 有 extra 时把扫描数与未注册数追加在分母段后面 —— 分母缩水要在汇总行肉眼可见。
    coverage =
      extra.length === 0
        ? `docs=${found.length}/${registryIds.length}`
        : `docs=${found.length}/${registryIds.length}（scanned=${scanned.size}，未注册 ${extra.length}）`
  }

  // 0 条也要说出来：静默绿会让「扫描器少扫一页 / 正则写坏了」看起来和「全都对」一模一样。
  if (total === 0) {
    notices.push({
      file: 'src/scenarios',
      field: 'link',
      message: `相对链接 0 条：扫了 ${scanned.size} 个 doc.md，正文里一条 ](...) 都没有（分母 ${fullScan ? `${registryIds.length} 页` : '路径触发'}仍在）—— 不是跳过，是这次真没链接可查`,
    })
  }
  return { violations, notices, total, broken, coverage, scanned: [...scanned] }
}

// ── CLI ──────────────────────────────────────────────────────────────────────

const findDocs = (dir) =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('doc.md'))
    .map((f) => join(dir, f))
    .sort()

/** 显示用路径：仓内用相对路径，仓外（测试临时文件）保留绝对路径。 */
const display = (file) => {
  const r = relative(REPO_ROOT, file)
  return r.startsWith('..') ? file : r
}

const parseArgs = (argv) => {
  const opts = { files: [], filePages: [], now: null, nowToday: false, failMap: null, online: false, dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--file') {
      const v = argv[++i]
      if (!v) throw new Error('--file 需要一个路径')
      opts.files.push(resolve(REPO_ROOT, v))
      opts.filePages.push(null) // 槽位：紧接着的 --page 填这里
    } else if (a === '--now') {
      const v = argv[++i]
      if (!v || !/^\d{4}-\d{2}-\d{2}/.test(v)) throw new Error('--now 需要 ISO 日期（YYYY-MM-DD）')
      opts.now = v
    } else if (a === '--now-today') {
      opts.nowToday = true
    } else if (a === '--page') {
      const v = argv[++i]
      if (!v) throw new Error('--page 需要一个页 id')
      if (opts.files.length === 0) throw new Error('--page 必须跟在某个 --file 之后（它给那一份 doc 绑页）')
      if (opts.filePages.at(-1) !== null) throw new Error('同一个 --file 只能绑一个 --page')
      opts.filePages[opts.filePages.length - 1] = v
    } else if (a === '--fail-map') {
      const v = argv[++i]
      if (!v) throw new Error('--fail-map 需要一个 JSON 路径')
      opts.failMap = resolve(REPO_ROOT, v)
    } else if (a === '--online') {
      opts.online = true
    } else if (a === '--dry-run') {
      opts.dryRun = true
    } else if (a === '--help' || a === '-h') opts.help = true
    else throw new Error(`未知参数：${a}`)
  }
  if (opts.nowToday && opts.now !== null) throw new Error('--now 与 --now-today 只能给一个（谁说了算不猜）')
  // --dry-run 是「在线档的判定路径但不取网」；单独的 --dry-run 没有语义（离线档本来就不取网）——
  // 当成用法错误而不是静默忽略：静默忽略会让人以为「跑了在线档」。
  if (opts.dryRun && !opts.online) throw new Error('--dry-run 只能与 --online 一起用（离线档本来就不取网）')
  return opts
}

/** 本地当天日期 YYYY-MM-DD。只用本地时区，跟人说的「今天」一致（不用 toISOString 的 UTC）。 */
export function localToday(clock = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${clock.getFullYear()}-${p(clock.getMonth() + 1)}-${p(clock.getDate())}`
}

const USAGE = `用法: node scripts/verify-docs.mjs [--file <doc.md> [--page <页id>]]... [--now <YYYY-MM-DD> | --now-today] [--fail-map <json>] [--online [--dry-run]]`

/**
 * 跑一页的某个 fixture 档，返回真实事件流。
 * code 从 scenario.ts 读盘 —— 与 registry.ts 里的 `?raw` 是同一份文本；
 * fixtures 走 TS 加载器，跑的是页面自己的 fixture 函数，不是复制品。
 */
export async function runPageFixture({ scenarioDir, tone, runtime }) {
  const loader = createTsLoader()
  const rt = loadRuntime(loader, REPO_ROOT)
  const fixtures = loader(join(scenarioDir, 'fixtures.ts'))
  const fixture = fixtures[tone]
  if (!fixture) throw new Error(`fixtures.ts 里没有导出 ${JSON.stringify(tone)} —— 页面上不存在这一档 fixture`)
  const code = readFileSync(join(scenarioDir, 'scenario.ts'), 'utf8')
  const modules = runtime === 'framework' ? { '@langchain/langgraph': await import('@langchain/langgraph') } : {}
  const create = runtime === 'framework' ? rt.createFrameworkContext : rt.createMockContext
  return rt.execute({ code, createContext: (emit) => create(emit, fixture), modules })
}

export async function main(argv = process.argv.slice(2), { log = console.log, error = console.error, fetcher = null } = {}) {
  let opts
  try {
    opts = parseArgs(argv)
  } catch (e) {
    error(`${e.message}\n${USAGE}`)
    return 2
  }
  if (opts.help) {
    log(USAGE)
    return 0
  }

  if (opts.nowToday) {
    opts.now = localToday()
    log(`note clock --now-today → ${opts.now}（本地时区；复现用 --now ${opts.now}）`)
  }

  let catalogText
  try {
    catalogText = readFileSync(CATALOG, 'utf8')
  } catch (e) {
    error(`读不到词表真源 ${relative(REPO_ROOT, CATALOG)}: ${e.message}`)
    return 2
  }

  const { violations: catalogViolations, vocab } = verifyCatalog(catalogText)
  const violations = [...catalogViolations]

  let files = opts.files
  if (files.length === 0) {
    try {
      files = findDocs(SCENARIOS_ROOT)
    } catch {
      files = []
    }
    if (files.length === 0) {
      violations.push({ file: 'src/scenarios', line: 1, field: 'glob', message: '没找到任何 src/scenarios/**/doc.md —— 门扫不到东西不算通过', code: 'gate.empty' })
    }
  }

  const notices = []
  const tags = parseTableTags(catalogText)
  // 仓库里全部页（只取 id 与路径）：孤儿页、重名要按全量判
  let repoPages = []
  try {
    repoPages = findDocs(SCENARIOS_ROOT).map((f) => ({ pageId: basename(dirname(f)), file: display(f) }))
  } catch {
    /* 扫不到就退化成只按本次页判 */
  }
  const repoDirs = new Map()
  try {
    for (const f of findDocs(SCENARIOS_ROOT)) repoDirs.set(basename(dirname(f)), dirname(f))
  } catch {
    /* 同上 */
  }

  const pages = []
  const unbound = []
  // registry 是两处分母的共同真源：正文相对链接（docs=k/n）与框架页确定性（framework=k/n）。
  // 一次读出来、两处共用 —— 各自再读一遍就会出现「同一个 registry 被两个读者读成两个集合」。
  let registryScenarios = []
  let registryError = null
  try {
    registryScenarios = readRegistryScenarios()
  } catch (e) {
    registryError = e.message
  }
  const registryIds = registryScenarios.map((p) => p.id)
  // U15 汇总口径：扫了几页 cost.source = mock-fixtures 的页 / 正文命中几处「实测」（分母为 0 也要说出来）
  let prosePages = 0
  let proseHits = 0
  // 正文相对链接检查的输入（文件已在下面逐个读盘，同一份 text 复用，不二次读）
  const linkDocs = []
  // 读 fixtures.ts 的加载器（U3 要拿 fixtures 声明的 oneshot 基线）。一次建好、全页复用。
  const fixtureLoader = createTsLoader()
  // 源级校验的范围（§6 路径触发档）：**按文件**收集，不要求绑到页 ——
  // 仓外 temp doc 的源一样要按同一口径数（它有 sources 就该被数，没有就 0 条）。
  const sourcePages = []
  for (const [idx, file] of files.entries()) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch (e) {
      error(`${display(file)}:1:file —— 读不到：${e.message}`)
      return 2
    }
    const r = verifyDoc({ text, file: display(file), vocab, catalogTags: tags, now: opts.now })
    violations.push(...r.violations)
    notices.push(...r.notices)
    linkDocs.push({ abs: file, file: display(file), text })

    // 页 id：--page 显式绑定 > 场景目录名（路径判定，不按推导失败降级）。
    const dirAbs = dirname(file)
    const insideScenarios = !relative(SCENARIOS_ROOT, dirAbs).startsWith('..')
    const bound = opts.filePages[idx] ?? null
    const pageId = bound ?? (insideScenarios ? basename(dirAbs) : null)
    const { data, lines } = parseFrontMatter(text)
    sourcePages.push({ pageId: pageId ?? basename(dirAbs), file: display(file), sources: data?.sources })
    // U15（§6.1 第 7 条末句）：cost.source = mock-fixtures 的页，正文不许出现「实测」（未实测 / mock 实跑可以）。
    // 只扫 front-matter 之后的正文；YAML 的 cost 注释里写「mock 实测」是合法的来源说明。
    const prose = checkMockProse({ text, file: display(file), pageId: pageId ?? basename(dirAbs), cost: data?.cost })
    violations.push(...prose.violations)
    if (prose.eligible) prosePages += 1
    proseHits += prose.hits.length
    const pageTags = Array.isArray(data?.fails_when)
      ? data.fails_when.filter((t) => typeof t === 'string' && t.trim() !== '').map((t) => ({ tag: t, line: lines.fails_when ?? 1 }))
      : []
    if (pageId === null) {
      // 绑不到页 = 这份 doc 的标签无从验证。不豁免、不打绿：交给 A7 的计数守恒报红。
      unbound.push({ file: display(file), line: lines.fails_when ?? 1, tags: pageTags.length })
      continue
    }
    const scenarioDir = insideScenarios ? dirAbs : repoDirs.get(pageId)
    if (bound !== null && !scenarioDir) {
      violations.push({
        file: display(file),
        line: 1,
        field: 'pageId',
        message: `--page ${bound} 绑定失败：src/scenarios 下没有这个页（不能拿一个不存在的页冒充 fixture 证据）`,
        code: 'fixture.page-missing',
      })
      continue
    }
    // fixturesFile 只用于定位：fixture 跑不起来时红要指到 fixtures.ts 的导出，不指 doc.md（缺陷不在那儿）。
    const fixturesFile = scenarioDir ? display(join(scenarioDir, 'fixtures.ts')) : undefined
    pages.push({ pageId, file: display(file), tags: pageTags, kinds: normalizeKinds(data?.fail_kind), scenarioDir, fixturesFile })

    // U5 / U3 的对账：两件事的信号都在**页面源码**里（scenario.ts 引用了哪些注入物、
    // fixtures.ts 声明了哪个 oneshot 基线），所以只有绑得到页才做。绑不到就明说跳过 ——
    // 「跳过」不许与「通过了」共用同一句话。
    if (scenarioDir) {
      const scenarioFile = join(scenarioDir, 'scenario.ts')
      let code = null
      try {
        code = readFileSync(scenarioFile, 'utf8')
      } catch (e) {
        violations.push({
          file: display(file),
          line: 1,
          field: 'injected_globals',
          message: `读不到 ${display(scenarioFile)}（${e.message}）：注入源与实际对不上账，按红处理（fail-closed）`,
          code: 'injected.parse',
        })
      }
      if (code !== null) {
        violations.push(
          ...checkInjectedGlobals({
            declared: data?.injected_globals,
            source: code,
            file: display(file),
            sourceFile: display(scenarioFile),
            line: lines.injected_globals ?? 1,
          }),
        )
      }
      violations.push(
        ...checkCostBaseline({
          cost: data?.cost,
          text,
          lines,
          file: display(file),
          fixtureOneshots: readFixtureOneshots(scenarioDir, fixtureLoader),
          fixtureFile: fixturesFile,
        }),
      )
    } else {
      notices.push({
        file: display(file),
        field: 'injected_globals',
        message: '这份 doc 没绑到页：injected_globals 与 cost.oneshot 未与页面源码/fixture 对账（仓外 doc 用 --page <页id> 绑定后才对账）',
      })
    }
  }

  // ── 正文相对链接（静态，与该页是否绑到 fixture 无关）：按本文件目录 resolve，目标必须在盘上 ──
  // 全量档的分母取 src/registry.ts（不取扫描器）：扫到的页必须覆盖 registry 的每一页。
  let linkReport
  if (opts.files.length > 0) {
    linkReport = checkDocLinks({ docs: linkDocs, fullScan: false })
  } else {
    if (registryError) {
      linkReport = {
        violations: [
          {
            file: 'src/registry.ts',
            line: 1,
            field: 'registry',
            message: `读不到 registry 的页集合（${registryError}）：分母不明按红处理（fail-closed）`,
            code: 'links.registry',
          },
        ],
        notices: [],
        total: 0,
        broken: 0,
        coverage: 'docs=—',
        scanned: [],
      }
    } else {
      linkReport = checkDocLinks({ docs: linkDocs, registryIds, fullScan: true })
    }
  }
  violations.push(...linkReport.violations)
  notices.push(...linkReport.notices)

  // ── 框架页确定性（catalog §6 硬约束 #2，U16）：扫描集合从 registry 的 runtime 标记推出 ──
  // 与「哪几份 doc 被扫」无关：这是对源码的静态判据，任何档（含 --file）都全量跑。
  const fw = checkFrameworkDeterminism({ pages: registryScenarios, dirs: repoDirs, display, root: REPO_ROOT })
  violations.push(...fw.violations)
  notices.push(...fw.notices)

  // ── 失败证据档（catalog §3 / §9.1）：表形状 → 覆盖 → 分档 → 真的跑一遍看事件 ──
  const mapPath = opts.failMap ? display(opts.failMap) : display(FAIL_MAP)
  let map
  try {
    map = JSON.parse(readFileSync(opts.failMap ?? FAIL_MAP, 'utf8'))
  } catch (e) {
    error(`${mapPath}:1 读不到或不是合法 JSON：${e.message}`)
    return 2
  }
  const byPage = new Map(pages.map((p) => [p.pageId, p]))
  const fx = await verifyFailFixtures({
    map,
    pages,
    repoPages,
    mapPath,
    unbound,
    runPage: (pageId, tone, runtime) => runPageFixture({ scenarioDir: byPage.get(pageId).scenarioDir, tone, runtime }),
  })
  violations.push(...fx.violations)
  notices.push(...fx.notices)

  // A8 入口自检：--fail-map 只是测试注入面，不许进生产入口。
  try {
    violations.push(...checkEntrypoints(JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))))
  } catch (e) {
    error(`package.json:1 读不到或不是合法 JSON：${e.message}`)
    return 2
  }

  // ── 源级校验（§6 三档的「源」那一半）：离线只数；--file 只跑这些文件的源；--online 才取网 ──
  // 真网络只允许出现在 --online 分支里（卡里的硬要求：可离线复跑）。fetcher 由调用方注入（默认 globalThis.fetch），
  // 所以测试可以喂假实现，`--online --dry-run` 则一次都不调。
  const mode = opts.online ? (opts.dryRun ? 'online-dry' : 'online') : opts.files.length > 0 ? 'path' : 'offline'
  const effectiveFetcher = fetcher ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null)
  if (opts.online && !opts.dryRun && !effectiveFetcher) {
    error('--online 需要 fetch（node ≥18 自带）或注入 fetcher；拿不到网络能力时不许假装跑过在线档')
    return 2
  }
  const src = await checkSources(sourcePages, {
    online: opts.online,
    dryRun: opts.dryRun,
    fetcher: effectiveFetcher,
    now: opts.now,
    mode,
  })
  violations.push(...src.violations)
  notices.push(...src.notices)

  for (const line of src.lines) log(line)
  for (const n of notices) log(`note ${n.file}:${n.field} ${n.message}`)
  for (const v of violations) log(`${v.file}:${v.line}:${v.field} ✗ ${v.message} [${v.code}]`)
  // 汇总的 fixture 段是机器可判读 token：跑了几条 / 该跑几条 / 一条都没得跑，三种状态逐字节不同。
  // `sources=k/m` 同理，是「路径触发档真的缩到该页源」的判读点（全量 16/16 vs 单文件 1/1）。
  // `rels=N/M` 同理：N = 正文相对链接条数，M = 解析不到的条数（0/0 也照样打出来，不许无声绿）。
  const { ran, expected } = fx.counts
  const fixtures = expected === 0 ? 'skipped' : `${ran}/${expected}`
  const rels = `相对链接 ${linkReport.total} 条 / 违规 ${linkReport.broken} 条`
  // 两条 U15 / U16 的机器可判读 token：`措辞=` 是「扫了几页 mock-fixtures 页 / 正文命中几处实测」，
  // `framework=` 是「真扫了几页框架页 / registry 里的框架页数（分母）」+ 机制自检读到的两个版本。
  // 分母看分母：`framework=0/0` 与 `framework=3/3` 逐字节不同，删页/改 runtime 立刻在汇总行露出来。
  // 2026-11-23（K9 补账 D3）：括号里同时写 langgraph 与 ai-sdk 两个版本 —— 双栈的重试面各有判据，
  // 只写一个版本会让读者以为另一栈没人管。版本一律取「已装包的实测值」，读不到时该半句整段消失
  // 同时由 `checkAiSdkPackage` 报 fail-closed 违规（不写猜测值）。
  const prose = `措辞=${prosePages} 页/命中 ${proseHits}`
  const selfCheck = [fw.version ? `langgraph ${fw.version}` : null, fw.aiSdkVersion ? `ai-sdk ${fw.aiSdkVersion} 自检` : null]
    .filter(Boolean)
    .join('；')
  const framework = `framework=${fw.checked}/${fw.expected}${selfCheck ? `（${selfCheck}）` : ''}`
  log(
    `\n门 6：${files.length} 页，词表 ${vocab.length} 条，fixtures=${fixtures}，${src.summary}，${rels}，${prose}，${framework}，${linkReport.coverage}，now=${
      opts.now ?? '未注入(跳过过期检查)'
    } → ${violations.length === 0 ? '绿' : `${violations.length} 处违规`}`,
  )
  return violations.length === 0 ? 0 : 1
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  process.exitCode = await main()
}
