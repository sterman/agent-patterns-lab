// 配置校验：缺失字段用默认值；类型/枚举/范围错、未知字段 → 抛错（不静默降级）。
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigError, DEFAULT_CONFIG, parseConfig, loadConfig } from '../src/config'

const REPO = resolve(import.meta.dirname, '..')
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('config: parseConfig 合法路径', () => {
  it('空对象 → 全默认，provider 默认 mock（门禁基准档）', () => {
    expect(parseConfig({})).toEqual(DEFAULT_CONFIG)
    expect(parseConfig({}).provider).toBe('mock')
  })

  it('合法全量配置逐字段生效', () => {
    const cfg = parseConfig({
      provider: 'live',
      models: { fast: 'a-flash', code: 'b-code' },
      temperature: 0.7,
      maxTokens: 1024,
      timeoutMs: 15000,
    })
    expect(cfg).toEqual({
      provider: 'live',
      models: { fast: 'a-flash', code: 'b-code' },
      temperature: 0.7,
      maxTokens: 1024,
      timeoutMs: 15000,
    })
  })

  it('仓库里的 demo.config.json 自己必须过校验，且默认是 mock', () => {
    const raw = JSON.parse(readFileSync(join(REPO, 'demo.config.json'), 'utf8'))
    expect(parseConfig(raw).provider).toBe('mock')
  })
})

describe('config: parseConfig 非法路径（必须抛错，不许猜）', () => {
  const bad: Array<[string, unknown, RegExp]> = [
    ['未知 provider', { provider: 'cloud' }, /provider 只能是/],
    ['provider 不是字符串', { provider: 1 }, /provider 只能是/],
    ['顶层不是对象', [], /顶层必须是对象/],
    ['未知字段', { provder: 'mock' }, /未知字段 provder/],
    ['models 不是对象', { models: 'x' }, /models 必须是对象/],
    ['models 未知键', { models: { slow: 'x' } }, /未知字段 models\.slow/],
    ['models.fast 空串', { models: { fast: '' } }, /models\.fast 必须是非空字符串/],
    ['models.code 非字符串', { models: { code: 3 } }, /models\.code 必须是非空字符串/],
    ['temperature 是字符串', { temperature: '0.5' }, /temperature 必须是有限数字/],
    ['temperature 超范围', { temperature: 3 }, /temperature 必须在 0–2/],
    ['maxTokens 非整数', { maxTokens: 3.5 }, /maxTokens 必须是整数/],
    ['maxTokens 越界', { maxTokens: 0 }, /maxTokens 必须在 1–100000/],
    ['timeoutMs 太小', { timeoutMs: 100 }, /timeoutMs 必须在 1000–120000/],
    ['timeoutMs 是 NaN（JSON 里不可能，但 API 会被误用）', { timeoutMs: Number.NaN }, /timeoutMs 必须是有限数字/],
  ]

  for (const [name, raw, pattern] of bad) {
    it(`${name} → 抛 ConfigError`, () => {
      expect(() => parseConfig(raw)).toThrow(ConfigError)
      expect(() => parseConfig(raw)).toThrow(pattern)
    })
  }
})

describe('config: loadConfig 读 /demo.config.json', () => {
  it('404（纯静态部署没有配置文件）→ 默认 mock，不抛错', async () => {
    const cfg = await loadConfig({ fetchImpl: (async () => new Response('not found', { status: 404 })) as typeof fetch })
    expect(cfg).toEqual(DEFAULT_CONFIG)
  })

  it('取不到（网络/断网）→ 默认 mock', async () => {
    const cfg = await loadConfig({
      fetchImpl: (async () => {
        throw new TypeError('fetch failed')
      }) as typeof fetch,
    })
    expect(cfg.provider).toBe('mock')
  })

  it('HTTP 500 → 抛 ConfigError（配置源存在但坏了，不能假装没有）', async () => {
    await expect(loadConfig({ fetchImpl: (async () => new Response('x', { status: 500 })) as typeof fetch })).rejects.toThrow(
      /HTTP 500/,
    )
  })

  it('body 声明是 JSON 但不是合法 JSON → 抛 ConfigError', async () => {
    await expect(
      loadConfig({
        fetchImpl: (async () =>
          new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch,
      }),
    ).rejects.toThrow(/不是合法 JSON/)
  })

  it('SPA 回落给的 HTML（content-type 不是 JSON）→ 当作没有配置文件，默认 mock', async () => {
    // 实测 `vite preview` 对不存在的 /demo.config.json 返回 200 text/html（index.html）。
    // 那不是「配置写错了」，不能因此把页面弄挂；真实 JSON 里的字段错误仍然抛错（见上一条）。
    const cfg = await loadConfig({
      fetchImpl: (async () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } })) as typeof fetch,
    })
    expect(cfg).toEqual(DEFAULT_CONFIG)
  })

  it('body 合法 → 返回解析结果', async () => {
    const cfg = await loadConfig({
      fetchImpl: (async () => json({ provider: 'live', models: { fast: 'f' } })) as typeof fetch,
    })
    expect(cfg.provider).toBe('live')
    expect(cfg.models.fast).toBe('f')
    expect(cfg.models.code).toBe(DEFAULT_CONFIG.models.code)
  })
})