// 门 6 · 三档（U1）：离线 / 路径触发 / 在线全量，各自的**范围**与**取网开关**。
//
// 这条卡要治的病（docs/acceptance-gates.md §6 三档表 + §6.0 差距登记 U1）：
//   ① 路径触发档以前「只缩了页面范围，没缩源」——`--file` 仍是全量源。
//   ② 在线全量档根本不存在（脚本 import 只有 node:fs / node:path，零网络）。
//   ③ 所以必须可离线复跑：网络走注入的 fetcher，真网络只出现在显式 `--online` 分支。
//
// 本文件的判据全部是可离线复跑的：所有「在线」用例都注入假 fetcher，
// 唯一一条「不该打网络」的用例注入一个**一调就炸**的 fetcher —— 它没炸，就证明没取网。
import { describe, expect, it } from 'vitest'
import { main, verifyDoc } from '../scripts/verify-docs.mjs'
import { SOURCES_PER_PAGE_MAX } from '../scripts/lib/doc-sources.mjs'

const NOW = '2026-11-08'
const PAGE = 'src/scenarios/base/prompt-chaining/doc.md'

/** 一调就炸的 fetcher：任何取网都会被它变成红。 */
const noNetwork = () => {
  throw new Error('不该取网：这个分支不许碰网络')
}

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

/** 假 fetcher：把 URL 映射成状态码，并记录每次调用（含 init）。 */
const fakeFetcher = (statusOf: (url: string) => number) => {
  const calls: { url: string; init?: unknown }[] = []
  const fetcher = async (url: string, init?: unknown) => {
    calls.push({ url, init })
    const status = statusOf(url)
    if (status < 0) throw Object.assign(new Error('socket hang up'), { name: 'TypeError' })
    return { status, body: { cancel: () => undefined } }
  }
  return { fetcher, calls }
}

describe('门 6 · 离线档：零取网，源只数条数', () => {
  it('全量离线 → EXIT=0、sources=16/16（离线·未取网），fetcher 一次都没被调', async () => {
    const rec = recorder()
    let called = 0
    const spy = async () => {
      called += 1
      throw new Error('离线档不许取网')
    }
    const code = await main(['--now', NOW], { ...rec, fetcher: spy })
    expect(code).toBe(0)
    expect(called).toBe(0)
    expect(rec.out).toContain('sources=16/16（离线·未取网）')
    expect(rec.out).toContain('门 6：16 页')
    expect(rec.out).toContain('fixtures=19/19')
  })
})

describe('门 6 · 路径触发档：只跑改动文件的源（≤4 URL）', () => {
  it('单文件 → sources=1/1（不是 16/16），且不取网', async () => {
    const rec = recorder()
    const code = await main(['--file', PAGE, '--now', NOW], { ...rec, fetcher: noNetwork })
    expect(code).toBe(0)
    // 这条就是「缩源」的机器判读点：范围 1 条，而不是全量 16 条的缩小版假象。
    expect(rec.out).toContain('sources=1/1（路径触发·只跑本次文件的源·未取网）')
    expect(rec.out).toContain('路径触发档：只跑本次改动文件的 1 条源')
    expect(rec.out).not.toContain('would-GET')
  })

  it('两个文件 → sources=2/2（源数按文件累加，不按页数猜）', async () => {
    const rec = recorder()
    const code = await main(
      ['--file', PAGE, '--file', 'src/scenarios/base/memory/doc.md', '--now', NOW],
      { ...rec, fetcher: noNetwork },
    )
    expect(code).toBe(0)
    expect(rec.out).toContain('sources=2/2（路径触发·只跑本次文件的源·未取网）')
  })

  it(`一页 >${SOURCES_PER_PAGE_MAX} 条源 → 红 sources.limit（§6 的 ≤4 URL 是范围契约，不是建议）`, () => {
    const src = (i: number) => `  - url: https://example.com/${i}\n    kind: official\n    assert: ["x"]\n`
    const text = `---
title: t
verified: null
fails_when: [no_checkpoint_between_steps]
fail_kind: silent
injected_globals: []
cost:
  unit: char-ratio
  measured: false
  range: [1, 2]
  source: mock-fixtures
sources:
${[1, 2, 3, 4, 5].map(src).join('')}---
`
    const r = verifyDoc({ text, vocab: ['no_checkpoint_between_steps'], now: NOW })
    const v = r.violations.filter((x) => x.code === 'sources.limit')
    expect(v).toHaveLength(1)
    expect(v[0].field).toBe('sources')
    expect(v[0].message).toContain(`最多 ${SOURCES_PER_PAGE_MAX} 条`)
  })

  it(`正好 ${SOURCES_PER_PAGE_MAX} 条源 → 不报 sources.limit（边界不误伤）`, () => {
    const src = (i: number) => `  - url: https://example.com/${i}\n    kind: official\n    assert: ["x"]\n`
    const text = `---
title: t
verified: null
fails_when: [no_checkpoint_between_steps]
fail_kind: silent
injected_globals: []
cost:
  unit: char-ratio
  measured: false
  range: [1, 2]
  source: mock-fixtures
sources:
${[1, 2, 3, 4].map(src).join('')}---
`
    const r = verifyDoc({ text, vocab: ['no_checkpoint_between_steps'], now: NOW })
    expect(r.violations.filter((x) => x.code === 'sources.limit')).toEqual([])
  })
})

describe('门 6 · 在线全量档：判定路径可跑，网络只走注入的 fetcher', () => {
  it('--online --dry-run → EXIT=0，16 条 would-GET，fetcher 一次都没被调', async () => {
    const rec = recorder()
    const code = await main(['--online', '--dry-run', '--now', NOW], { ...rec, fetcher: noNetwork })
    expect(code).toBe(0)
    expect(rec.out.match(/^would-GET /gm)?.length).toBe(16)
    expect(rec.out).toContain('sources=16/16（在线·dry-run·未取网）')
  })

  it('--online + 全 200 → EXIT=0，16 次 GET，记 ok 16/fail 0', async () => {
    const rec = recorder()
    const { fetcher, calls } = fakeFetcher(() => 200)
    const code = await main(['--online', '--now', NOW], { ...rec, fetcher })
    expect(code).toBe(0)
    expect(calls).toHaveLength(16)
    expect(calls[0].url).toMatch(/^https:\/\//)
    expect(rec.out).toContain('sources=16/16（在线·GET ok 16/fail 0）')
    expect(rec.out).toContain('→ 绿')
  })

  it('--online + 一条 404 → EXIT=1：违规 + issue 行 + stale 建议（门 6 的 stale: 口径接）', async () => {
    const rec = recorder()
    const { fetcher, calls } = fakeFetcher(() => 404)
    // 只跑一页，让「失败的是哪一页」唯一可判。
    const code = await main(['--online', '--file', PAGE, '--now', NOW], { ...rec, fetcher })
    expect(code).toBe(1)
    // 404 是「源真的没了」：不重试（重试只拖慢红，不会改变结论）。
    expect(calls).toHaveLength(1)
    expect(rec.out).toContain('[source.unreachable]')
    expect(rec.out).toContain('HTTP 404')
    expect(rec.out).toContain(`issue source-unreachable page=prompt-chaining file=${PAGE}`)
    expect(rec.out).toContain(`stale ${PAGE} → front-matter 加 stale: ${NOW}`)
    expect(rec.out).toContain('sources=1/1（在线·GET ok 0/fail 1）')
  })

  it('--online + fetcher 抛错 → 同样红，且报错只有错误类型（不把响应内容带进日志）', async () => {
    const rec = recorder()
    const secret = 'SECRET-BODY-SHOULD-NEVER-BE-LOGGED'
    const { fetcher } = fakeFetcher(() => -1)
    const code = await main(['--online', '--file', PAGE, '--now', NOW], {
      ...rec,
      fetcher: async (url: string) => {
        await fetcher(url)
        return { status: 500, body: { cancel: () => undefined }, text: async () => secret }
      },
    })
    expect(code).toBe(1)
    expect(rec.out).toContain('源不可用（TypeError: socket hang up，已重试 1 次）')
    expect(rec.out).not.toContain(secret)
  })

  it('取网后丢弃正文：fake fetcher 的 body 被 cancel，正文一次都不读', async () => {
    const rec = recorder()
    let cancelled = 0
    let read = 0
    const fetcher = async () => ({
      status: 200,
      body: {
        cancel: () => {
          cancelled += 1
          return undefined
        },
        text: async () => {
          read += 1
          return 'BODY'
        },
      },
    })
    const code = await main(['--online', '--file', PAGE, '--now', NOW], { ...rec, fetcher })
    expect(code).toBe(0)
    expect(cancelled).toBe(1)
    expect(read).toBe(0)
    expect(rec.out).not.toContain('BODY')
  })

  it('--dry-run 不带 --online → 用法错误 EXIT=2（不静默当成离线档）', async () => {
    const rec = recorder()
    const code = await main(['--dry-run', '--now', NOW], { ...rec, fetcher: noNetwork })
    expect(code).toBe(2)
    expect(rec.err).toContain('--dry-run 只能与 --online 一起用')
  })
})