// 数据层（K5）的**纯函数**单测：切块 / 归一化 / 入库闸。
//
// 这三块判定了「同一份文件重跑一次结果逐字节相同」（幂等的前提）与「畸形上传在落库前就被拒」，
// 一旦偏离，docs/DATA-INIT.md 里的参数与验收口径就与实现不符。不碰数据库、不碰网络。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { CHUNK_OVERLAP, CHUNK_SIZE, chunkText } from '../scripts/ingest/chunk.mjs'
import { normalizeText, titleOf } from '../scripts/ingest/normalize.mjs'
import { MAX_BYTES, assertAcceptable } from '../scripts/ingest/guard.mjs'

const dirs: string[] = []
function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'ap-lab-test-'))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

describe('切块 chunkText（512 字符 / overlap 64）', () => {
  it('空文本 → 零块', () => {
    expect(chunkText('')).toEqual([])
  })

  it('短于窗口 → 恰好一块，且起止覆盖全文', () => {
    const text = '合同审阅意见：付款条款需补充逾期利息约定。'
    const chunks = chunkText(text)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toMatchObject({ no: 0, start: 0, text })
  })

  it('长文本：每块 ≤512 字符，chunk_no 连续，首尾覆盖完整', () => {
    const text = Array.from({ length: 120 }, (_, i) => `第${i}条：验收标准以双方签署的验收单为准。`).join('')
    const chunks = chunkText(text)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks[0].start).toBe(0)
    expect(chunks.at(-1)!.end).toBe(text.length)
    for (const c of chunks) {
      expect(c.chars).toBeLessThanOrEqual(CHUNK_SIZE)
      expect(c.text.trim()).toBe(c.text)
    }
    expect(chunks.map((c) => c.no)).toEqual(chunks.map((_, i) => i))
  })

  it('相邻块有 overlap（上一块尾部 64 字符出现在下一块开头）', () => {
    const text = Array.from({ length: 120 }, (_, i) => `第${i}条：设备到货后三日内完成开箱验收。`).join('')
    const chunks = chunkText(text)
    for (let i = 1; i < chunks.length; i++) {
      const tail = text.slice(chunks[i].start, chunks[i - 1].end)
      expect(chunks[i - 1].end - chunks[i].start).toBe(tail.length)
      expect(chunks[i - 1].end - chunks[i].start).toBeLessThanOrEqual(CHUNK_OVERLAP)
    }
  })

  it('确定性：同一输入两次切块结果深相等（幂等的前提）', () => {
    const text = '客诉工单：现场反馈温控器离线。'.repeat(80)
    expect(chunkText(text)).toEqual(chunkText(text))
  })

  it('参数非法（size ≤ overlap）直接拒绝', () => {
    expect(() => chunkText('x'.repeat(100), { size: 32, overlap: 32 })).toThrow(/必须大于/)
  })
})

describe('归一化 normalizeText / titleOf', () => {
  it('CRLF、零宽字符、行尾空白、连续空行都被收敛', () => {
    const raw = '\uFEFF# 标题\r\n\r\n\r\n正文\u200b第一段  \r\n第二段\r\n'
    expect(normalizeText(raw)).toBe('# 标题\n\n正文第一段\n第二段')
  })

  it('标题取第一行并去掉 markdown 前缀', () => {
    expect(titleOf('## 设备采购合同 HT-2026-0001\n正文')).toBe('设备采购合同 HT-2026-0001')
    expect(titleOf('\n\n', 'fallback')).toBe('fallback')
  })
})

describe('入库闸 assertAcceptable（10MB + 扩展名×内容双白名单）', () => {
  it('接受 md：内容是 UTF-8 文本', () => {
    const file = join(tmpDir(), 'a.md')
    writeFileSync(file, '# 合同\n正文一百字。', 'utf8')
    expect(assertAcceptable(file)).toMatchObject({ ext: 'md', mime: 'text/markdown', kind: 'text' })
  })

  it('拒绝白名单外扩展名（哪怕内容是文本）', () => {
    const file = join(tmpDir(), 'a.exe')
    writeFileSync(file, 'plain text', 'utf8')
    expect(() => assertAcceptable(file)).toThrow(/不在白名单内/)
  })

  it('拒绝扩展名与内容不符（.pdf 壳子里装文本）', () => {
    const file = join(tmpDir(), 'fake.pdf')
    writeFileSync(file, '这不是 pdf', 'utf8')
    expect(() => assertAcceptable(file)).toThrow(/扩展名与内容不符/)
  })

  it('拒绝超过 10MB 的文件（不读进内存就判）', () => {
    const file = join(tmpDir(), 'big.txt')
    writeFileSync(file, Buffer.alloc(MAX_BYTES + 1, 0x41))
    expect(() => assertAcceptable(file)).toThrow(/超过 10MB/)
  })
})