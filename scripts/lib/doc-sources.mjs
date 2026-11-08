// 门 6 · 三档里的「源」那一半（U1，docs/acceptance-gates.md §6 三档表）。
//
// 三档问的不是同一件事，落在这个文件里的判据也不同：
//   离线档      —— 不取网。源只做结构校验（在 verifyDoc 里：url 形状 / kind / assert），这里只**数**条数。
//   路径触发档  —— 只跑本次改动文件的源（≤4 URL/页）。范围 = 调用方传进来的 `pages`，
//                  所以「有没有真的缩到该页的源」由 summary 里的 `sources=checked/declared` 说话：
//                  全量档是 16/16，单文件档必须是 1/1（而不是 16/16 的缩小版假象）。
//   在线全量档  —— 逐条 HTTP 取源、记状态。红了：① 违规（退出码非零）② 打 `issue …` 行（nightly wrapper
//                  照它开 issue）③ 打 `stale …` 行（该页 front-matter 该加的字段，由 §6「stale: 必须渲染横幅」接）。
//
// 注入面（卡里的硬要求）：网络访问只走 `fetcher`（默认 `globalThis.fetch`），测试注入假实现。
// 真网络只允许出现在显式的 `--online` 分支，且 **`--online --dry-run` 一次网络都不许打**。
//
// 安全约束（llm-safety-filter-recovery 的真实事故）：**只取状态码，正文一律丢弃**。
// 第三方页面正文里可能带敏感词，一旦 print / 落盘 / 回传给模型，整段会话会被内容审核毒掉。
// 本文件没有任何读取 body 的代码路径，报错里也只有 status / error.name。

/** §6 路径触发档：改动文件里声明的源 ≤ 4 URL（超了要拆页，不是把门跑慢）。 */
export const SOURCES_PER_PAGE_MAX = 4

/** 取源超时（ms）。硬编码而不是做成 flag：nightly 不需要逐条调，测试用注入 fetcher 绕开真实网络。 */
export const FETCH_TIMEOUT_MS = 15_000
/** 失败重试间隔（ms）。实测：同一 host 连打 9 次后偶发 `TypeError: fetch failed`，重试一次即恢复。 */
export const FETCH_RETRY_MS = 300

const UA = 'agent-patterns-lab-gate6/1.0 (+source-liveness)'
const isHttp = (v) => typeof v === 'string' && /^https?:\/\/\S+$/.test(v)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** 可重试的失败：网络层错误、429、5xx。404/410 这类「源真的没了」不重试（重试只是拖慢红）。 */
const retryable = (r) => (!r.status && r.error) || r.status === 429 || r.status >= 500

/** 一页声明里**可校验**的源（形状不合法的 url 已由 verifyDoc 报过，这里不重复报）。 */
export function usableSources(page) {
  const list = Array.isArray(page?.sources) ? page.sources : []
  return list
    .map((s, i) => ({ url: s?.url, kind: s?.kind, index: i }))
    .filter((s) => isHttp(s.url))
}

/**
 * 单次取源（不重试）。只取状态码，正文立刻丢弃。
 * 返回 { ok, status } 或 { ok:false, error }（error 只有名字与短消息，绝不含响应体）。
 */
async function fetchOnce(url, fetcher) {
  const init = { method: 'GET', redirect: 'follow', headers: { 'user-agent': UA } }
  // AbortSignal.timeout 在 node ≥18 与浏览器都有；注入的假 fetcher 会忽略它。
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  }
  try {
    const res = await fetcher(url, init)
    // 丢弃正文：不读、不缓存、不打日志。
    try {
      await res?.body?.cancel?.()
    } catch {
      /* 取消失败不影响判定 */
    }
    const status = Number(res?.status)
    return { ok: Number.isFinite(status) && status >= 200 && status < 400, status }
  } catch (e) {
    const name = e?.name ?? 'Error'
    const message = String(e?.message ?? e)
    // 错误消息截断：只留「哪类错」，不把可能的响应内容带进日志。
    return { ok: false, error: `${name}: ${message.slice(0, 120)}` }
  }
}

/**
 * 取源（可重试一次）。
 *
 * 为什么要重试：实测同一次全量在线跑里，`anthropic.com/engineering/building-effective-agents` 被 9 页共同引用，
 * 连打之后有 2 条报 `TypeError: fetch failed`（同一 URL 在别的页上是 200）——纯噪声。
 * nightly 门若把噪声当「源失效」，就会天天开假 issue；重试一次（300ms）不削弱判据（仍失败就还是红）。
 */
async function fetchStatus(url, fetcher) {
  let r = await fetchOnce(url, fetcher)
  let retried = false
  if (!r.ok && retryable(r)) {
    retried = true
    await sleep(FETCH_RETRY_MS)
    r = await fetchOnce(url, fetcher)
  }
  return { ...r, retried }
}

/**
 * 源级校验。
 *
 * @param pages [{ pageId, file, sources }] —— **已缩好范围**（路径触发档 = 只放改动文件）
 * @param opts  { online, dryRun, fetcher, now, mode, log }
 * @returns { violations, notices, stats, summary }
 */
export async function checkSources(pages, opts = {}) {
  const { online = false, dryRun = false, fetcher = null, now = null, mode = 'offline' } = opts
  const violations = []
  const notices = []
  const lines = []
  let declared = 0
  let checked = 0
  let ok = 0
  let fail = 0

  for (const page of pages) {
    const sources = usableSources(page)
    declared += sources.length
    for (const s of sources) {
      checked += 1
      const field = `sources[${s.index}].url`
      if (!online) continue // 离线 / 路径触发档：结构校验已在 verifyDoc 做过，不取网
      if (dryRun) {
        // 走判定路径、打目标 URL，但一次网络都不打。
        lines.push(`would-GET ${s.url} （${page.file}）`)
        continue
      }
      const r = await fetchStatus(s.url, fetcher)
      if (r.ok) {
        ok += 1
        lines.push(`GET ${r.status} ${s.url} （${page.file}）`)
      } else {
        fail += 1
        const detail = r.error ? r.error : `HTTP ${r.status}`
        lines.push(`GET ${r.error ? 'ERR' : r.status} ${s.url} （${page.file}）`)
        violations.push({
          file: page.file,
          line: 1,
          field,
          message: `源不可用（${detail}${r.retried ? '，已重试 1 次' : ''}）：在线全量档要求每条声明源可访问 —— 源失效则本页内容可能已经过期`,
          code: 'source.unreachable',
        })
        // ① issue 行（nightly wrapper 的输入；本脚本不引 gh 依赖，也不在门里做网络外的副作用）
        lines.push(`issue source-unreachable page=${page.pageId ?? 'unknown'} file=${page.file} url=${s.url} status=${r.error ?? r.status}`)
        // ② stale 建议：由 §6「`stale:` 必须渲染横幅」接住
        lines.push(
          `stale ${page.file} → front-matter 加 stale: ${now ?? '<--now-today 的日期>'}（源 ${s.url} 已失效，页面须渲染过期横幅）`,
        )
      }
    }
  }

  if (declared > 0 && !online) {
    notices.push({
      file: '门 6',
      field: 'sources',
      message:
        mode === 'path'
          ? `路径触发档：只跑本次改动文件的 ${declared} 条源（上限 ${SOURCES_PER_PAGE_MAX}/页），未取网（要取网加 --online）`
          : `离线档：声明 ${declared} 条源，只做结构校验未取网（要取网跑 --online，nightly 用）`,
    })
  }

  const label =
    mode === 'path'
      ? `路径触发·只跑本次文件的源·未取网`
      : mode === 'online-dry'
        ? `在线·dry-run·未取网`
        : mode === 'online'
          ? `在线·GET ok ${ok}/fail ${fail}`
          : `离线·未取网`
  const summary = `sources=${checked}/${declared}（${label}）`

  return { violations, notices, lines, stats: { declared, checked, ok, fail, mode }, summary }
}