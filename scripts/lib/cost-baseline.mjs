// U3（docs/acceptance-gates.md §6.1 规则 1/2）：`oneshot` 基线 —— 有基线才准报倍数，无基线只准 `stepRatio`。
//
// 问题的形状（PM 在 §6.0.1 U3 行写的原话）：*连字段都没有*。页 16 的 `fixtures.ts` 早就有
// `oneshot: {promptChars:17, outputChars:100}`，页面也真的拿它当 `premiumRatio` 的分母，
// 但 `cost` 块里没有任何位置能写下这个基线 —— 于是「页面报倍数」这件事在文档层没有任何痕迹，
// 门 6 自然也没得读。
//
// 本模块把三件事接上机器判据：
//   1. **形状**：`cost.oneshot` 只能是 `{promptChars, outputChars}`，两者非负整数、和 > 0
//      （= 同任务、单次直调、同模型的一次 `llm.call` + `llm.result` 的字符和；基线是分母，不能是 0）。
//   2. **对账（规则 1 的机器形态）**：基线不是文档自己声明的，而是**页面 fixture 声明的**。
//      所以 doc 的 `oneshot` 必须与 `fixtures.ts` 各档的 `oneshot` 逐个相等：
//        · fixture 有、doc 没写 → 红（页面会显示 premiumRatio，文档却没有基线位 = 有倍数无基线）
//        · doc 有、fixture 没有 → 红（基线成了自证，§6.1 规则 2 要的是「由 fixture 声明」）
//        · 两处值不等 / 同页各档基线不同 → 红（分母不可复现，倍数就不可比）
//   3. **措辞（规则 2）**：没有基线的页，正文不得出现「贵 N 倍」这种数字锚定的倍数断言
//      （无基线只准 `stepRatio`「步进放大」）。只锚数字形态，是**可判**的那一半：
//      「贵几倍」这类不含数字的措辞仍靠人审 —— 残余风险写在交付里，不假装机器守得住。
import { join } from 'node:path'

/** `cost` 块允许的键（闭集）。新增键先改 §6.1，再改这里 —— 拼错字段名不许静默通过。 */
export const COST_KEYS = ['unit', 'measured', 'range', 'value', 'source', 'oneshot']

/** 无基线时的倍数禁句（数字锚定）。`贵几倍` 不含数字，不在机器判据内（见文件头）。 */
export const PREMIUM_BAN_RE = /贵\s*\d+(?:\.\d+)?\s*倍/g

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isInt = (v) => Number.isInteger(v) && v >= 0
const lineOf = (text, index) => {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line += 1
  return line
}

/** 正文（front-matter 之后）及其在原文里的起始偏移 —— 措辞检查只看正文，注释不算。 */
export function splitBody(text) {
  const rows = text.split(/\r?\n/)
  let end = -1
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].trim() === '---') {
      end = i
      break
    }
  }
  if (end < 0) return { body: '', offset: text.length }
  return { body: rows.slice(end + 1).join('\n'), offset: rows.slice(0, end + 1).join('\n').length + 1 }
}

/**
 * 读一页 fixtures.ts 里各档声明的 `oneshot`（真实信号源：页面 fixtures，不是 doc 自己）。
 * 任何一档声明了就必须全体一致 —— 同页两档用不同分母时，页面上的两个倍数不可比。
 *
 * @param {string} scenarioDir 页面目录（含 fixtures.ts）
 * @param {(absPath: string) => any} loadFixtures 注入的 TS 加载器（verify-docs 里是 createTsLoader）
 */
export function readFixtureOneshots(scenarioDir, loadFixtures) {
  let fixtures
  try {
    fixtures = loadFixtures(join(scenarioDir, 'fixtures.ts'))
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) }
  }
  const tones = []
  for (const [tone, fx] of Object.entries(fixtures ?? {})) {
    const o = isObj(fx) ? fx.oneshot : null
    if (!isObj(o)) continue
    tones.push({ tone, promptChars: o.promptChars, outputChars: o.outputChars })
  }
  tones.sort((a, b) => a.tone.localeCompare(b.tone))
  return { ok: true, tones }
}

/**
 * 校验一份 doc 的 `cost.oneshot` 与正文措辞。
 *
 * @param {{
 *   cost: unknown,
 *   text: string,
 *   lines?: Record<string, number>,
 *   file: string,
 *   fixtureOneshots?: { ok: boolean, tones?: Array<{tone:string,promptChars:number,outputChars:number}>, error?: string } | null,
 *   fixtureFile?: string,
 * }} args `fixtureOneshots` 为 null/省略 = 这份 doc 没绑到页，对账与措辞检查整层跳过（由调用方打 notice）。
 * @returns {Array<{file:string,line:number,field:string,message:string,code:string}>}
 */
export function checkCostBaseline({ cost, text, lines = {}, file, fixtureOneshots = null, fixtureFile = 'fixtures.ts' }) {
  const v = []
  const at = (field, fallback = 1) => lines[field] ?? fallback
  if (!isObj(cost)) return v // 形状由 verifyDoc 报，不叠同因违规

  const hasField = 'oneshot' in cost && cost.oneshot !== null
  let usable = null // 形状合法的基线

  if (hasField) {
    const o = cost.oneshot
    const field = 'cost.oneshot'
    if (!isObj(o)) {
      v.push({
        file,
        line: at(field),
        field,
        message: 'cost.oneshot 必须是 {promptChars, outputChars} 映射（同任务单次直调的一次 llm.call + llm.result 的字符和），不是标量或数组',
        code: 'schema.invalid',
      })
    } else {
      const extra = Object.keys(o).filter((k) => !['promptChars', 'outputChars'].includes(k))
      if (extra.length > 0) {
        v.push({ file, line: at(field), field, message: `cost.oneshot 只允许 promptChars / outputChars，收到多余键 ${extra.join(', ')}（基线口径见 §6.1）`, code: 'schema.unknown' })
      }
      const [p, out] = [o.promptChars, o.outputChars]
      if (!isInt(p)) v.push({ file, line: at(field), field, message: `cost.oneshot.promptChars 必须是非负整数（一次 llm.call 的输入字符数），收到 ${JSON.stringify(p)}`, code: 'schema.invalid' })
      if (!isInt(out)) v.push({ file, line: at(field), field, message: `cost.oneshot.outputChars 必须是非负整数（一次 llm.result 的输出字符数），收到 ${JSON.stringify(out)}`, code: 'schema.invalid' })
      if (isInt(p) && isInt(out)) {
        if (p + out === 0) v.push({ file, line: at(field), field, message: 'cost.oneshot 的字符和必须 > 0（0 字符基线当不了分母，倍数是除零）', code: 'value.invalid' })
        else usable = { promptChars: p, outputChars: out }
      }
    }
  }

  // 没绑到页：对账与措辞都不做，交给调用方打 notice（跳过要说出来，不静默放行）。
  if (fixtureOneshots === null || fixtureOneshots === undefined) return v

  if (!fixtureOneshots.ok) {
    v.push({
      file,
      line: at('cost.oneshot'),
      field: 'cost.oneshot',
      message: `读不到 ${fixtureFile}，基线无从对账（${fixtureOneshots.error}）：按红处理（fail-closed，别让解析失败变成「没有基线」）`,
      code: 'cost.oneshot.unreadable',
    })
    return v
  }

  const tones = fixtureOneshots.tones ?? []
  if (tones.length > 0) {
    const distinct = new Set(tones.map((t) => `${t.promptChars}/${t.outputChars}`))
    if (distinct.size > 1) {
      v.push({
        file,
        line: at('cost.oneshot'),
        field: 'cost.oneshot',
        message: `${fixtureFile} 各档基线不一致（${tones.map((t) => `${t.tone}=${t.promptChars}+${t.outputChars}`).join(' / ')}）：同页两档用不同分母，页面上的两个倍数不可比`,
        code: 'cost.oneshot.tone-drift',
      })
    }
    const base = tones[0]
    if (!usable) {
      v.push({
        file,
        line: at('cost.oneshot'),
        field: 'cost.oneshot',
        message: `${fixtureFile} 声明了 oneshot（${base.promptChars}+${base.outputChars} = ${base.promptChars + base.outputChars} 字符），页面因此会显示 premiumRatio，但 doc 的 cost 块没有可用的 oneshot：有基线才准报倍数（§6.1 规则 1）—— 把基线写进 cost 块，或删掉 fixture 里的 oneshot`,
        code: 'cost.oneshot.missing',
      })
    } else if (usable.promptChars !== base.promptChars || usable.outputChars !== base.outputChars) {
      v.push({
        file,
        line: at('cost.oneshot'),
        field: 'cost.oneshot',
        message: `doc 的基线 ${usable.promptChars}+${usable.outputChars} 与 ${fixtureFile} 的声明 ${base.promptChars}+${base.outputChars} 不等：基线只能由 fixture 声明（§6.1 规则 2），doc 里的是副本，副本必须逐字相等`,
        code: 'cost.oneshot.mismatch',
      })
    }
  } else if (usable) {
    v.push({
      file,
      line: at('cost.oneshot'),
      field: 'cost.oneshot',
      message: `doc 写了 oneshot 基线，但 ${fixtureFile} 里没有任何档声明 oneshot：基线成了自证（页面根本算不出 premiumRatio），删掉这个字段或补 fixture`,
      code: 'cost.oneshot.orphan',
    })
  }

  // 规则 2：没有基线 ⇒ 正文不得出现「贵 N 倍」。只看正文（front-matter 的 cost 注释不算）。
  if (!usable && tones.length === 0) {
    const { body, offset } = splitBody(text)
    for (const m of body.matchAll(PREMIUM_BAN_RE)) {
      v.push({
        file,
        line: lineOf(text, offset + (m.index ?? 0)),
        field: 'cost',
        message: `本页没有 oneshot 基线，正文却出现「${m[0]}」：无基线只准 stepRatio（措辞「步进放大」），禁「比单次调用贵 N 倍」（§6.1 规则 1/2）`,
        code: 'cost.premium-wording',
      })
    }
  }
  return v
}
