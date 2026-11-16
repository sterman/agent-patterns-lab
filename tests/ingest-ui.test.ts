// K10 增量导入 UI（上传 → 解析 → 切块 → 向量化 → 入库）的判据。
//
// 风格照 tests/state-panel.test.ts：本仓没有 jsdom / @vue/test-utils，组件一律
// 「读源码 + createSSRApp + vue/server-renderer 的 renderToString」。
//
// 覆盖十五组（编号对应简报 §6）：
//   ① 数量闸：4 个合规文件 → 前 3 收、第 4 个 too-many-files（按选择顺序，不按合不合规）
//   ② 体积闸：MAX_BYTES + 1 拒且文案含「10 MB」；恰好 MAX_BYTES 放行（边界）
//   ③ 媒体闸：扩展名先判、再判 MIME 双白名单（空 / octet-stream 放行）
//   ④ 空文件：size === 0 → empty-file
//   ⑤ 常量与后端同源：与 scripts/ingest/guard.mjs 逐键相等（前端闸门不许与后端漂移）
//   ⑥–⑨ runBatch：成功 / deduped / 抛错 / **绝不回显后端原文**
//   ⑩ 取消：已完成的那一项保留，其余标 cancelled，且不再发请求
//   ⑪ 单文件重试：同一份文件再跑一次能到 done
//   ⑫ SSR：IngestPanel 真渲染出任务行、accept、data-task-state，且没有 data-region
//   ⑬ 挂载：App.vue 的 #state 块里 MessagePane 在 IngestPanel 之前
//   ⑭ 路由字面量自守：src 里没有拼好的 /api/* 前缀（产物安全门 §2-1 的同一条约束）
//   ⑮ 视觉约束：新组件 data-region 零命中、12px 字号零命中
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import {
  ACCEPT,
  DOCX_MIME,
  EXT_MIME,
  GENERIC_MIME,
  MAX_BYTES,
  MAX_FILES,
  PIPE_TEXT,
  STAGE_LABEL,
  STATE_LABEL,
  createIngestApi,
  extOf,
  formatSize,
  makeTasks,
  runBatch,
  taskLabel,
  validateSelection,
  type FileMeta,
  type IngestApi,
  type JobView,
  type TaskItem,
  type UploadEntry,
} from '../src/components/ingestModel'
// ⑤ 的同源判据：前端常量直接与后端闸门（只读导入，不改它）逐键比对。
import { EXT_MIME as GUARD_EXT_MIME, MAX_BYTES as GUARD_MAX_BYTES } from '../scripts/ingest/guard.mjs'
import IngestPanel from '../src/components/IngestPanel.vue'

// src/env.d.ts 把 *.vue 声明成 `unknown`，SSR 用例里要真当组件渲染 —— 与 ui-shell 同一处理。
const Panel = IngestPanel as unknown as Component

const REPO = resolve(import.meta.dirname, '..')
const COMPONENTS = join(REPO, 'src/components')
const APP_VUE = readFileSync(join(REPO, 'src/App.vue'), 'utf8')

/** 子串出现次数（分母护栏：数不出来就等于没断言）。 */
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

function ssr(comp: Component, props: Record<string, unknown>): Promise<string> {
  return renderToString(createSSRApp({ render: () => h(comp, props) }))
}

/** 一份合规的 md（大小非 0、MIME 正确）。 */
const md = (name: string, extra: Partial<FileMeta> = {}): FileMeta => ({
  name,
  size: 1200,
  type: 'text/markdown',
  ...extra,
})

/** IngestError 是接口（本仓后端只回稳定码），测试里用带 code 的 Error 造一个。 */
const ingestError = (code: string) => Object.assign(new Error(`ingest:${code}`), { code })

// ── ① 数量闸 ─────────────────────────────────────────────────────────────────

describe('K10 · ① 数量闸：按选择顺序取前 3 个，第 4 个起一律 too-many-files', () => {
  it('4 个合规文件 → accepted 3 / rejected 1，被拒的是第 4 个的名字', () => {
    const files = [md('a.md'), md('b.md'), md('c.md'), md('d.md')]
    const sel = validateSelection(files)

    expect(sel.accepted.map((f) => f.name), 'accepted 不是前 3 个（顺序被打乱了）').toEqual(['a.md', 'b.md', 'c.md'])
    expect(sel.rejected).toHaveLength(1)
    expect(sel.rejected[0].name, '被拒的不是第 4 个文件').toBe('d.md')
    expect(sel.rejected[0].code).toBe('too-many-files')
    expect(sel.rejected[0].message, '拒绝文案是给用户看的中文句子').toMatch(/3/)
  })

  it('第 4 个即使不合规也判 too-many-files（数量先于媒体，前 3 个里夹了不合规的也照样占位）', () => {
    const sel = validateSelection([md('a.md'), md('b.exe', { type: 'application/pdf' }), md('c.md'), md('d.exe')])
    // 第 2 个因扩展名被拒，但第 4 个仍然是数量超限 —— 判据按**位置**走
    expect(sel.accepted.map((f) => f.name)).toEqual(['a.md', 'c.md'])
    expect(sel.rejected.map((r) => r.code)).toEqual(['unsupported-media', 'too-many-files'])
    expect(sel.rejected[1].name).toBe('d.exe')
  })

  it('maxFiles 可注入：maxFiles=1 时 2 个文件就拒第 2 个', () => {
    const sel = validateSelection([md('a.md'), md('b.md')], { maxFiles: 1 })
    expect(sel.accepted).toHaveLength(1)
    expect(sel.rejected[0].code).toBe('too-many-files')
  })

  it('MAX_FILES 就是 3（与后端 multipart 上限同一档）', () => {
    expect(MAX_FILES).toBe(3)
  })
})

// ── ② 体积闸 ─────────────────────────────────────────────────────────────────

describe('K10 · ② 体积闸：>10MB 拒、恰好 10MB 放行', () => {
  it('MAX_BYTES + 1 → file-too-large，且文案带「10 MB」', () => {
    const sel = validateSelection([md('big.md', { size: MAX_BYTES + 1 })])
    expect(sel.accepted).toHaveLength(0)
    expect(sel.rejected[0].code).toBe('file-too-large')
    expect(sel.rejected[0].message, '超限文案没说清上限，用户不知道要压到多少').toContain('10 MB')
  })

  it('恰好 MAX_BYTES 放行（边界不许误伤）', () => {
    const sel = validateSelection([md('edge.md', { size: MAX_BYTES })])
    expect(sel.rejected).toEqual([])
    expect(sel.accepted.map((f) => f.name)).toEqual(['edge.md'])
  })
})

// ── ③ 媒体闸 ─────────────────────────────────────────────────────────────────

describe('K10 · ③ 媒体闸：扩展名白名单 + MIME 双白名单', () => {
  it('.exe → unsupported-media', () => {
    const sel = validateSelection([md('a.exe', { type: '' })])
    expect(sel.rejected[0].code).toBe('unsupported-media')
    expect(sel.accepted).toHaveLength(0)
  })

  it('.md 但 MIME 自称 application/pdf → unsupported-media（伪装上传）', () => {
    const sel = validateSelection([md('fake.md', { type: 'application/pdf' })])
    expect(sel.rejected[0].code).toBe('unsupported-media')
  })

  it('.md + 空 MIME / application/octet-stream → 放行（浏览器读不到类型是常态）', () => {
    for (const type of GENERIC_MIME) {
      const sel = validateSelection([md(`g${type.length}.md`, { type })])
      expect(sel.rejected, `type=${JSON.stringify(type)} 被误拒了`).toEqual([])
      expect(sel.accepted).toHaveLength(1)
    }
  })

  it('EXT_MIME 覆盖四个扩展名，accept 串与它同序', () => {
    expect(Object.keys(EXT_MIME).sort()).toEqual(['.docx', '.md', '.pdf', '.txt'])
    expect(EXT_MIME['.docx']).toBe(DOCX_MIME)
    expect(ACCEPT).toBe('.pdf,.docx,.md,.txt')
  })

  it('extOf：取最后一段扩展名并小写（.MD / 无扩展名 / 目录里的点都要对）', () => {
    expect(extOf('A.MD')).toBe('.md')
    expect(extOf('dir.v2/file.pdf')).toBe('.pdf')
    expect(extOf('noext')).toBe('')
  })
})

// ── ④ 空文件 ─────────────────────────────────────────────────────────────────

describe('K10 · ④ 空文件：size === 0 → empty-file', () => {
  it('空文件被拒且码是 empty-file（不是 unsupported-media）', () => {
    const sel = validateSelection([md('zero.md', { size: 0 })])
    expect(sel.rejected[0].code).toBe('empty-file')
  })

  it('判据顺序：空文件即使扩展名也不对，先报扩展名（媒体先于体积）', () => {
    const sel = validateSelection([md('zero.exe', { size: 0, type: '' })])
    expect(sel.rejected[0].code).toBe('unsupported-media')
  })
})

// ── ⑤ 与后端常量同源 ────────────────────────────────────────────────────────

describe('K10 · ⑤ 常量与 scripts/ingest/guard.mjs 一致（前端闸门不许与后端漂移）', () => {
  it('EXT_MIME 逐键相等', () => {
    expect(Object.keys(EXT_MIME).sort()).toEqual(Object.keys(GUARD_EXT_MIME).sort())
    for (const ext of Object.keys(GUARD_EXT_MIME)) {
      expect(EXT_MIME[ext], `${ext} 的 MIME 与后端不一致`).toBe(GUARD_EXT_MIME[ext])
    }
  })

  it('MAX_BYTES 相等（10 MB）', () => {
    expect(MAX_BYTES).toBe(GUARD_MAX_BYTES)
    expect(MAX_BYTES).toBe(10 * 1024 * 1024)
  })
})

// ── ⑥–⑨ runBatch ────────────────────────────────────────────────────────────

describe('K10 · ⑥ runBatch 成功：串行一次一个文件，终态带 chunks', () => {
  it('upload→job(done) → done / 已入库 / chunks=4，onUpdate 序列里出现过 uploading', async () => {
    const calls: string[] = []
    const snaps: TaskItem[][] = []
    const api = {
      async upload(_dataset: string, files: Array<{ name: string; blob: Blob }>): Promise<UploadEntry[]> {
        calls.push(`upload:${files[0].name}`)
        return [{ name: files[0].name, status: 'inserted', jobId: 7 }]
      },
      async job(id: number): Promise<JobView> {
        calls.push(`job:${id}`)
        return { id, state: 'done', stage: 'done', chunks: 4 }
      },
    }

    const tasks = await runBatch({
      dataset: 'samples',
      files: [md('a.md')],
      api,
      pollMs: 1,
      sleep: async () => {},
      onUpdate: (next) => snaps.push(next),
    })

    expect(tasks).toHaveLength(1)
    expect(tasks[0].state).toBe('done')
    expect(tasks[0].chunks).toBe(4)
    expect(taskLabel(tasks[0]), 'done 的状态文案不是「已入库」').toContain('已入库')
    expect(calls, '请求不是「先上传再轮询作业」').toEqual(['upload:a.md', 'job:7'])

    const seen = snaps.map((s) => s[0].state)
    expect(seen, 'onUpdate 序列里没出现 uploading（中间态被跳过了）').toContain('uploading')
    expect(seen.at(-1)).toBe('done')
    // 不可变更新：早期快照不许被后续 patch 就地改写
    expect(snaps[0][0].state, 'onUpdate 收到的是被就地改写的同一个数组').toBe('uploading')
    expect(snaps[0]).not.toBe(snaps.at(-1))
  })

  it('每项 id 稳定为 t1/t2…，state 起步都是 queued', () => {
    const tasks = makeTasks([md('a.md'), md('b.md'), md('c.pdf')], 'samples')
    expect(tasks.map((t) => t.id)).toEqual(['t1', 't2', 't3'])
    expect(tasks.every((t) => t.state === 'queued')).toBe(true)
    expect(tasks.map((t) => t.dataset)).toEqual(['samples', 'samples', 'samples'])
  })
})

describe('K10 · ⑦ deduped（没有 jobId）→ done，chunks 来自上传应答', () => {
  it('不轮询作业，直接 done + chunks=entry.chunks', async () => {
    let jobs = 0
    const api = {
      async upload(): Promise<UploadEntry[]> {
        return [{ name: 'a.md', status: 'deduped', chunks: 9 }]
      },
      async job(): Promise<JobView> {
        jobs += 1
        return { id: 1, state: 'done', stage: 'done', chunks: 0 }
      },
    }
    const tasks = await runBatch({ dataset: 'samples', files: [md('a.md')], api, pollMs: 1, sleep: async () => {} })
    expect(tasks[0].state).toBe('done')
    expect(tasks[0].chunks).toBe(9)
    expect(jobs, 'deduped 不该去轮询作业').toBe(0)
  })
})

describe('K10 · ⑧ upload 抛 IngestError → failed，code 原样保留', () => {
  it('code=file-too-large 落进 TaskItem.code', async () => {
    const api: Pick<IngestApi, 'upload' | 'job'> = {
      async upload(): Promise<UploadEntry[]> {
        throw ingestError('file-too-large')
      },
      async job(): Promise<JobView> {
        return { id: 0, state: 'done', stage: 'done', chunks: 0 }
      },
    }
    const tasks = await runBatch({ dataset: 'samples', files: [md('a.md')], api, pollMs: 1, sleep: async () => {} })
    expect(tasks[0].state).toBe('failed')
    expect(tasks[0].code).toBe('file-too-large')
  })

  it('非 IngestError 的普通异常 → code=network（不把 err.message 当码）', async () => {
    const api: Pick<IngestApi, 'upload' | 'job'> = {
      async upload(): Promise<UploadEntry[]> {
        throw new Error('fetch failed: /home/sterman/secret')
      },
      async job(): Promise<JobView> {
        return { id: 0, state: 'done', stage: 'done', chunks: 0 }
      },
    }
    const tasks = await runBatch({ dataset: 'samples', files: [md('a.md')], api, pollMs: 1, sleep: async () => {} })
    expect(tasks[0].code).toBe('network')
    expect(JSON.stringify(tasks[0]), '异常原文漏进了任务项').not.toContain('sterman')
  })
})

describe('K10 · ⑨ 绝不回显后端 error 原文（可能含绝对路径）', () => {
  it('entry.error="解析失败：/abs/secret.pdf boom" → code=ingest-failed，任务项里没有路径', async () => {
    const api: Pick<IngestApi, 'upload' | 'job'> = {
      // 后端契约里 failed 项会带 error（人读句子，可能含绝对路径）；UploadEntry 只声明稳定码，
      // 所以这里用一个带 error 的对象模拟真实回包。
      async upload(): Promise<UploadEntry[]> {
        return [{ name: 'a.pdf', status: 'failed', error: '解析失败：/abs/secret.pdf boom' } as UploadEntry]
      },
      async job(): Promise<JobView> {
        return { id: 0, state: 'done', stage: 'done', chunks: 0 }
      },
    }
    const tasks = await runBatch({ dataset: 'samples', files: [md('a.pdf', { type: 'application/pdf' })], api, pollMs: 1, sleep: async () => {} })

    expect(tasks[0].state).toBe('failed')
    expect(tasks[0].code, '不稳定的原始文案没有被收敛成稳定码').toBe('ingest-failed')
    const dump = JSON.stringify(tasks[0])
    expect(dump, '任务的 JSON 里漏出了后端原文').not.toContain('secret.pdf')
    expect(dump, '任务的 JSON 里漏出了绝对路径').not.toContain('/abs')
  })
})

// ── ⑩ 取消 ──────────────────────────────────────────────────────────────────

describe('K10 · ⑩ 取消：在飞的那次请求不打断，其余项标 cancelled', () => {
  it('3 个文件，第 1 个完成后置取消旗标 → upload 只调 1 次，其余两项 cancelled', async () => {
    let cancel = false
    let uploads = 0
    const api: Pick<IngestApi, 'upload' | 'job'> = {
      async upload(_dataset, files) {
        uploads += 1
        cancel = true // 第一个文件跑完（回包到手）就相当于用户点了取消
        return [{ name: files[0].name, status: 'inserted', jobId: 1 }]
      },
      async job(id: number): Promise<JobView> {
        return { id, state: 'done', stage: 'done', chunks: 2 }
      },
    }

    const tasks = await runBatch({
      dataset: 'samples',
      files: [md('a.md'), md('b.md'), md('c.md')],
      api,
      pollMs: 1,
      sleep: async () => {},
      cancelled: () => cancel,
    })

    expect(uploads, '取消后仍在继续发请求').toBe(1)
    expect(tasks.map((t) => t.state), '已完成项被取消污染了，或剩余项没有标 cancelled').toEqual([
      'done',
      'cancelled',
      'cancelled',
    ])
    expect(tasks[0].chunks).toBe(2)
  })

  it('一开始就取消 → 一个请求都不发', async () => {
    let uploads = 0
    const api: Pick<IngestApi, 'upload' | 'job'> = {
      async upload() {
        uploads += 1
        return []
      },
      async job(): Promise<JobView> {
        return { id: 0, state: 'done', stage: 'done', chunks: 0 }
      },
    }
    const tasks = await runBatch({
      dataset: 'samples',
      files: [md('a.md'), md('b.md')],
      api,
      pollMs: 1,
      sleep: async () => {},
      cancelled: () => true,
    })
    expect(uploads).toBe(0)
    expect(tasks.map((t) => t.state)).toEqual(['cancelled', 'cancelled'])
  })
})

// ── ⑪ 单文件重试 ────────────────────────────────────────────────────────────

describe('K10 · ⑪ 单文件重试：同一份文件再跑一次能到 done', () => {
  it('第一次失败、第二次成功（文件引用不变）', async () => {
    const file = md('a.md')
    let attempt = 0
    const api: Pick<IngestApi, 'upload' | 'job'> = {
      async upload(_dataset, files) {
        expect(files[0].name).toBe('a.md')
        attempt += 1
        if (attempt === 1) throw ingestError('timeout')
        return [{ name: 'a.md', status: 'reembedded', jobId: 3 }]
      },
      async job(id: number): Promise<JobView> {
        return { id, state: 'done', stage: 'done', chunks: 5 }
      },
    }

    const first = await runBatch({ dataset: 'samples', files: [file], api, pollMs: 1, sleep: async () => {} })
    expect(first[0].state).toBe('failed')
    expect(first[0].code).toBe('timeout')

    const again = await runBatch({ dataset: 'samples', files: [file], api, pollMs: 1, sleep: async () => {} })
    expect(again[0].state).toBe('done')
    expect(again[0].chunks).toBe(5)
    expect(taskLabel(again[0])).toContain('已入库')
  })
})

// ── ⑫ SSR 渲染 ──────────────────────────────────────────────────────────────

describe('K10 · ⑫ SSR：IngestPanel 真渲染出两条任务行，且不是第七个区域', () => {
  const DONE: TaskItem = {
    id: 't1',
    name: '合同.pdf',
    size: 1200,
    dataset: 'samples',
    state: 'done',
    stage: 'store',
    chunks: 4,
    jobId: 7,
  }
  const FAILED: TaskItem = { id: 't2', name: '条款.md', size: 2048, dataset: 'samples', state: 'failed', code: 'ingest-failed' }

  it('HTML 含 已入库 / 失败 / accept / data-task-state，且不含 data-region', async () => {
    let html = ''
    try {
      html = await ssr(Panel, { initialTasks: [DONE, FAILED], startOpen: true })
    } catch (err) {
      // SSR 里不许碰 window / document（onMounted 之外一律不做浏览器侧动作）
      expect.fail(`IngestPanel 在 SSR 下抛错：${(err as Error).message}`)
    }

    expect(count(html, 'data-region'), '新组件挂了 data-region（会变成第七个区域）').toBe(0)
    expect(html, 'SSR 里没有 accept 串（选择框被藏起来或没接线）').toContain('accept=".pdf,.docx,.md,.txt"')
    expect(count(html, 'data-task-state'), '两条任务没有 data-task-state').toBe(2)
    expect(html).toContain('data-task-state="done"')
    expect(html).toContain('data-task-state="failed"')
    expect(html, 'done 行没有「已入库」').toContain('已入库')
    expect(html, 'failed 行没有「失败」').toContain('失败')
    expect(html, '完成行没有块数').toContain('4 块')
    expect(html, '根元素不是 .ingest-dock').toContain('ingest-dock')
    expect(html, '没有展开/收起按钮').toContain('data-testid="ingest-toggle"')
  })

  it('默认（无 props）是收缩态：只有一行说明 + 展开按钮，没有数据集下拉', async () => {
    const html = await ssr(Panel, {})
    expect(html).toContain('增量导入')
    expect(html, '收缩态没有显示规格说明').toContain('pdf/docx/md/txt')
    expect(html, '收缩态就把数据集下拉渲染出来了（默认应是收起的）').not.toContain('data-testid="ingest-dataset"')
  })
})

// ── ⑬ 挂载 ──────────────────────────────────────────────────────────────────

describe('K10 · ⑬ 挂载：App.vue 的 #state 块里 MessagePane 在 IngestPanel 之前', () => {
  it('import 语句逐字存在', () => {
    expect(APP_VUE, 'App.vue 没有 import IngestPanel').toContain("import IngestPanel from './components/IngestPanel.vue'")
  })

  it('#state 块内 <MessagePane 先于 <IngestPanel（三段结构不许被打乱）', () => {
    const open = APP_VUE.indexOf('<template #state>')
    expect(open, 'App.vue 里没有 #state 块').toBeGreaterThanOrEqual(0)
    const block = APP_VUE.slice(open, APP_VUE.indexOf('</template>', open))
    const mp = block.indexOf('<MessagePane')
    const ip = block.indexOf('<IngestPanel')
    expect(mp, '#state 块里没有 MessagePane').toBeGreaterThanOrEqual(0)
    expect(ip, '#state 块里没有 IngestPanel（导入 UI 没有挂上）').toBeGreaterThanOrEqual(0)
    expect(ip, 'IngestPanel 排在 MessagePane 之前了').toBeGreaterThan(mp)
  })
})

// ── ⑭ 路由字面量自守 ────────────────────────────────────────────────────────

describe('K10 · ⑭ src 里不出现拼好的后端路由前缀（产物安全门的同一条约束）', () => {
  it('ingestModel.ts / IngestPanel.vue 都不含 /api/{llm,db,retrieve,kg,ingest}', () => {
    const prefix = ['', 'api'].join('/')
    const needles = ['llm', 'db', 'retrieve', 'kg', 'ingest'].map((seg) => `${prefix}/${seg}`)
    for (const name of ['ingestModel.ts', 'IngestPanel.vue']) {
      const text = readFileSync(join(COMPONENTS, name), 'utf8')
      expect(text.length, `${name} 读不到内容`).toBeGreaterThan(200)
      for (const needle of needles) {
        expect(text.includes(needle), `${name} 里出现了路由字面量 ${needle}（要运行时拼）`).toBe(false)
      }
    }
  })
})

// ── ⑮ 视觉约束 ──────────────────────────────────────────────────────────────

describe('K10 · ⑮ 新组件的视觉约束', () => {
  it('IngestPanel.vue：data-region 零命中、12px 字号零命中', () => {
    const text = readFileSync(join(COMPONENTS, 'IngestPanel.vue'), 'utf8')
    expect(count(text, 'data-region')).toBe(0)
    expect(count(text, '--region-tint'), '新组件不许借区域色（它不是区域）').toBe(0)
    expect(/font-size:\s*12px|font:\s*12px/.test(text), '出现 12px 字号（下限 13px）').toBe(false)
  })

  it('STATE_LABEL / STAGE_LABEL / PIPE_TEXT：五个状态、八个阶段、链路文案齐全', () => {
    expect(Object.keys(STATE_LABEL).sort()).toEqual(['cancelled', 'done', 'failed', 'queued', 'uploading'])
    expect(STATE_LABEL.done).toBe('已入库')
    expect(STATE_LABEL.failed).toBe('失败')
    for (const stage of ['guard', 'dedupe', 'parse', 'chunk', 'embedding', 'blob', 'store', 'done']) {
      expect(STAGE_LABEL[stage], `缺阶段文案 ${stage}`).toBeTruthy()
    }
    expect(PIPE_TEXT).toBe('解析 → 切块 → 向量化')
  })

  it('formatSize：B / KB / MB 进位，一位小数', () => {
    expect(formatSize(980)).toBe('980 B')
    expect(formatSize(1024)).toBe('1.0 KB')
    expect(formatSize(1258291)).toBe('1.2 MB')
    expect(formatSize(MAX_BYTES)).toBe('10.0 MB')
    expect(formatSize(0)).toBe('0 B')
  })
})

// ── ⑯ createIngestApi（真实报文形状，注入 fetch）─────────────────────────────

describe('K10 · ⑯ createIngestApi：multipart 上传不手设 content-type、非 2xx 抛稳定码', () => {
  it('upload：FormData 里 dataset + files 齐了，且没有 content-type 头', async () => {
    // 用一个可变容器承接：闭包里赋值给 `let` 变量会让 TS 把外部读到的那份收窄成 never
    const seen: { url: string; init?: RequestInit } = { url: '' }
    const api = createIngestApi({
      fetchImpl: async (url, init) => {
        seen.url = url
        seen.init = init
        return new Response(JSON.stringify({ files: [{ name: 'a.md', status: 'inserted', jobId: 4 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    })

    const entries = await api.upload('samples', [{ name: 'a.md', blob: new Blob(['x'], { type: 'text/markdown' }) }])
    expect(entries[0].jobId).toBe(4)

    const form = seen.init?.body as FormData
    expect(form instanceof FormData, '上传体不是 FormData').toBe(true)
    expect(form.get('dataset')).toBe('samples')
    expect(form.getAll('files')).toHaveLength(1)
    // 手设 content-type 会把 boundary 弄丢 —— 这里断言头里没有它
    const headers = (seen.init?.headers ?? {}) as Record<string, string>
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain('content-type')
    expect(seen.url, '上传地址不是运行时拼的入库路由').toMatch(/\/ingest$/)
  })

  it('非 2xx + {error} → 抛带 code 的 IngestError（原样保留稳定码）', async () => {
    const api = createIngestApi({
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: 'dataset-not-allowed' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
    })
    await expect(api.upload('nope', [{ name: 'a.md', blob: new Blob(['x']) }])).rejects.toMatchObject({
      code: 'dataset-not-allowed',
    })
  })

  it('job / documents / datasets：报文按契约收敛（数字字段是 number）', async () => {
    const api = createIngestApi({
      fetchImpl: async (url) => {
        if (url.includes('query')) {
          return new Response(JSON.stringify({ rows: [{ dataset: 'samples' }, { dataset: 'samples' }, { dataset: 'kb' }] }))
        }
        if (url.includes('documents')) {
          return new Response(
            JSON.stringify({
              documents: [{ id: 1, dataset: 'samples', title: '合同', bytes: 2048, chunkCount: 3 }],
              total: 1,
            }),
          )
        }
        return new Response(JSON.stringify({ job: { id: 9, dataset: 'samples', state: 'done', stage: 'store', chunks: 6 } }))
      },
    })

    expect(await api.datasets(), '数据集清单没有去重').toEqual(['samples', 'kb'])
    const docs = await api.documents('samples')
    expect(docs.total).toBe(1)
    expect(docs.documents[0]).toMatchObject({ id: 1, title: '合同', bytes: 2048, chunkCount: 3 })
    const job = await api.job(9)
    expect(job).toMatchObject({ id: 9, state: 'done', stage: 'store', chunks: 6 })
  })
})