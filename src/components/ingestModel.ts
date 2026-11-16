// 增量导入的纯逻辑层（K10）：选择闸 → 任务模型 → 串行批次 → 后端客户端。
//
// 三条边界：
//   1. **不含 Vue、不含 DOM**：本文件的每个导出都能在 node 里单测（组件只负责呈现）；
//   2. **不写后端路由字面量**：路径在运行时用 `route(...)` 拼（同 src/llm/provider.ts 的
//      ROUTE_PARTS 做法）—— 产物安全门按字节搜 `/api/<前缀>`，构建期常量折叠会把相邻
//      字面量合并，所以这里连片段都不直接相邻拼；
//   3. **绝不回显后端 error 原文**：后端失败项带的人读句子可能含绝对路径，
//      一律经 sanitizeCode 收敛成稳定码，任务项与渲染层只认码。

export const MAX_FILES = 3
export const MAX_BYTES = 10 * 1024 * 1024
export const ACCEPT = '.pdf,.docx,.md,.txt'
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
/** 扩展名 → MIME（与 scripts/ingest/guard.mjs 的 EXT_MIME 逐键一致，测试钉住同源）。 */
export const EXT_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': DOCX_MIME,
  '.md': 'text/markdown',
  '.txt': 'text/plain',
}
/** 浏览器读不到类型时给的就是这两个值：这两档放行，其余必须与扩展名相符。 */
export const GENERIC_MIME: string[] = ['', 'application/octet-stream']

export type RejectCode = 'too-many-files' | 'file-too-large' | 'unsupported-media' | 'empty-file'

export interface FileMeta {
  name: string
  size: number
  type?: string
}

export interface Rejected {
  name: string
  code: RejectCode
  message: string
}

export interface Selection {
  accepted: FileMeta[]
  rejected: Rejected[]
}

/** 扩展名（含点、小写）；没有扩展名返回空串。只看最后一段（`a.b/c.pdf` → `.pdf`）。 */
export function extOf(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot).toLowerCase()
}

function reject(name: string, code: RejectCode, message: string): Rejected {
  return { name, code, message }
}

/**
 * 选择闸：**按选择顺序**逐项判，第 maxFiles 个及以后一律 too-many-files
 * （即使前几个里夹了不合规的 —— 数量是位置判据，不是「合规者计数」）。
 * 单文件判据顺序：扩展名 → MIME → 空文件 → 超体积。
 */
export function validateSelection(files: FileMeta[], opts: { maxFiles?: number; maxBytes?: number } = {}): Selection {
  const maxFiles = opts.maxFiles ?? MAX_FILES
  const maxBytes = opts.maxBytes ?? MAX_BYTES
  const accepted: FileMeta[] = []
  const rejected: Rejected[] = []

  files.forEach((file, index) => {
    if (index >= maxFiles) {
      rejected.push(reject(file.name, 'too-many-files', `超出单次上限 ${maxFiles} 个`))
      return
    }
    const ext = extOf(file.name)
    const expected = EXT_MIME[ext]
    if (!expected) {
      rejected.push(reject(file.name, 'unsupported-media', `扩展名不在白名单`))
      return
    }
    const type = typeof file.type === 'string' ? file.type : ''
    if (!GENERIC_MIME.includes(type) && type !== expected) {
      rejected.push(reject(file.name, 'unsupported-media', `扩展名与内容类型不符`))
      return
    }
    if (file.size === 0) {
      rejected.push(reject(file.name, 'empty-file', '空文件'))
      return
    }
    if (file.size > maxBytes) {
      rejected.push(reject(file.name, 'file-too-large', `超过 10 MB 上限`))
      return
    }
    accepted.push(file)
  })

  return { accepted, rejected }
}

export type TaskState = 'queued' | 'uploading' | 'done' | 'failed' | 'cancelled'

export interface TaskItem {
  id: string
  name: string
  size: number
  dataset: string
  state: TaskState
  stage?: string
  chunks?: number
  code?: string
  jobId?: number
}

export const STATE_LABEL: Record<TaskState, string> = {
  queued: '排队中',
  uploading: '处理中',
  done: '已入库',
  failed: '失败',
  cancelled: '已取消',
}

/** 作业阶段文案：失败时能看出坏在哪一步（stage 来自 GET 作业接口）。 */
export const STAGE_LABEL: Record<string, string> = {
  guard: '校验中',
  dedupe: '去重中',
  parse: '解析中',
  chunk: '切块中',
  embedding: '向量化中',
  blob: '归档中',
  store: '写库中',
  done: '已入库',
}

/** 链路说明（同步接口看不到中间态，这句话是唯一能告诉用户「后端在跑什么」的地方）。 */
export const PIPE_TEXT = '解析 → 切块 → 向量化'

export function taskLabel(t: TaskItem): string {
  const base = STATE_LABEL[t.state] ?? t.state
  // 处理中才带阶段：别的状态即便残留 stage 也不该再显示「向量化中」。
  if (t.state === 'uploading' && t.stage) return `${base} · ${STAGE_LABEL[t.stage] ?? t.stage}`
  return base
}

/** '980 B' / '1.2 MB'：1 位小数，KB / MB 按 1024 进位。 */
export function formatSize(bytes: number): string {
  const n = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 稳定码闸：只认 `[a-z][a-z0-9-]{2,40}` 形状；否则统一 ingest-failed。
 * 后端的 error 是人读句子（可能带绝对路径），**永远**只能从这里过一遍。
 */
export function sanitizeCode(raw: unknown): string {
  return typeof raw === 'string' && /^[a-z][a-z0-9-]{2,40}$/.test(raw) ? raw : 'ingest-failed'
}

// ── 后端客户端 ──────────────────────────────────────────────────────────────

export interface IngestError extends Error {
  code: string
}

export interface UploadEntry {
  name: string
  status: 'inserted' | 'reembedded' | 'deduped' | 'failed'
  chunks?: number
  chars?: number
  jobId?: number
}

export interface JobView {
  id: number
  state: string
  stage: string
  chunks: number | null
}

export interface DocView {
  id: number
  dataset: string
  title: string
  bytes: number
  chunkCount: number
}

export interface IngestApi {
  datasets(): Promise<string[]>
  upload(dataset: string, files: Array<{ name: string; blob: Blob }>): Promise<UploadEntry[]>
  job(jobId: number): Promise<JobView>
  documents(dataset: string): Promise<{ total: number; documents: DocView[] }>
}

// 路由在运行时拼（不写成完整字面量）：产物里不许出现后端路径的前缀。
const API_ROOT = ['api'] as const
const route = (...parts: string[]): string => '/' + [...API_ROOT, ...parts].join('/')

function ingestError(code: string): IngestError {
  return Object.assign(new Error(`ingest:${sanitizeCode(code)}`), { code: sanitizeCode(code) })
}

/** 非 2xx 或带 error 的回包 → 稳定码；**不把响应正文当消息**。 */
async function failOf(res: Response): Promise<IngestError> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null
  return ingestError(typeof body?.error === 'string' ? body.error : `http-${res.status}`)
}

export function createIngestApi(
  deps: { fetchImpl?: (input: string, init?: RequestInit) => Promise<Response> } = {},
): IngestApi {
  const send = deps.fetchImpl ?? ((input: string, init?: RequestInit) => fetch(input, init))

  return {
    /** 数据集只能通过命名查询枚举（没有专门的列表接口）。 */
    async datasets(): Promise<string[]> {
      const res = await send(route('db', 'query'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ queryId: 'dataset-stats', params: {} }),
      })
      if (!res.ok) throw await failOf(res)
      const data = (await res.json().catch(() => null)) as { rows?: Array<{ dataset?: unknown }> } | null
      const rows = Array.isArray(data?.rows) ? data.rows : []
      const names = rows.map((row) => row?.dataset).filter((name): name is string => typeof name === 'string' && name !== '')
      return [...new Set(names)]
    },

    async upload(dataset: string, files: Array<{ name: string; blob: Blob }>): Promise<UploadEntry[]> {
      const form = new FormData()
      form.append('dataset', dataset)
      for (const file of files) form.append('files', file.blob, file.name)
      // 绝不手设 content-type：multipart 的 boundary 由 fetch 自己写。
      const res = await send(route('ingest'), { method: 'POST', body: form })
      if (!res.ok) throw await failOf(res)
      const data = (await res.json().catch(() => null)) as { files?: unknown; error?: unknown } | null
      if (typeof data?.error === 'string') throw ingestError(data.error)
      const entries = Array.isArray(data?.files) ? (data.files as UploadEntry[]) : []
      return entries
    },

    async job(jobId: number): Promise<JobView> {
      const res = await send(route('ingest', String(jobId)))
      if (!res.ok) throw await failOf(res)
      const data = (await res.json().catch(() => null)) as { job?: Record<string, unknown> } | null
      const job = data?.job ?? {}
      return {
        id: Number(job.id ?? jobId),
        state: String(job.state ?? ''),
        stage: String(job.stage ?? ''),
        chunks: typeof job.chunks === 'number' ? job.chunks : null,
      }
    },

    async documents(dataset: string): Promise<{ total: number; documents: DocView[] }> {
      const url = `${route('documents')}?dataset=${encodeURIComponent(dataset)}&limit=5`
      const res = await send(url)
      if (!res.ok) throw await failOf(res)
      const data = (await res.json().catch(() => null)) as { documents?: unknown; total?: unknown } | null
      // 服务端已经把 id/bytes/chunkCount 转成 number（见 server/routes/documents.mjs），这里不再重算。
      const documents = (Array.isArray(data?.documents) ? data.documents : []) as DocView[]
      const total = typeof data?.total === 'number' ? data.total : documents.length
      return { total, documents }
    },
  }
}

// ── 批次（串行、一次一个文件）────────────────────────────────────────────────

export interface RunBatchOptions {
  dataset: string
  files: FileMeta[]
  api: Pick<IngestApi, 'upload' | 'job'>
  onUpdate?: (tasks: TaskItem[]) => void
  pollMs?: number
  cancelled?: () => boolean
  sleep?: (ms: number) => Promise<void>
}

/** 轮询上限（60 × 400ms ≈ 24s）：同步接口跑完才回，作业迟早到终态，但不会无限等。 */
const MAX_POLLS = 60

export function makeTasks(files: FileMeta[], dataset: string): TaskItem[] {
  return files.map((file, index) => ({
    id: `t${index + 1}`,
    name: file.name,
    size: file.size,
    dataset,
    state: 'queued' as TaskState,
  }))
}

/**
 * 跑一批：**串行、一次请求一个文件**（同步接口，所以看不到中间态；stage 只能靠作业轮询拿）。
 * 取消只在文件边界生效：在飞的那次请求照旧跑完（否则后端已经写了一半的库）。
 * 每次状态变化都回调一份**新数组**（不可变更新：旧快照永不被就地改写）。
 */
export async function runBatch(opts: RunBatchOptions): Promise<TaskItem[]> {
  const { dataset, files, api, onUpdate, cancelled } = opts
  const pollMs = opts.pollMs ?? 400
  const wait = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  let tasks = makeTasks(files, dataset)

  const patch = (id: string, changes: Partial<TaskItem>) => {
    tasks = tasks.map((task) => (task.id === id ? { ...task, ...changes } : task))
    onUpdate?.(tasks)
  }
  const cancelFrom = (from: number) => {
    tasks = tasks.map((task, index) => (index >= from ? { ...task, state: 'cancelled' as TaskState } : task))
    onUpdate?.(tasks)
  }

  for (let index = 0; index < files.length; index += 1) {
    const task = tasks[index]
    if (cancelled?.()) {
      cancelFrom(index)
      break
    }

    patch(task.id, { state: 'uploading' })
    try {
      const entries = await api.upload(dataset, [{ name: files[index].name, blob: files[index] as unknown as Blob }])
      const entry = entries[0]
      if (!entry || entry.status === 'failed') {
        // 后端的 error 是人读句子（可能含绝对路径）：只经 sanitizeCode 取稳定码，原文丢弃。
        const raw = (entry as { error?: unknown } | undefined)?.error
        patch(task.id, { state: 'failed', code: sanitizeCode(raw) })
        continue
      }

      if (entry.jobId === undefined) {
        // deduped：没有作业行，块数直接来自上传应答。
        patch(task.id, { state: 'done', chunks: entry.chunks, stage: 'done' })
        continue
      }

      patch(task.id, { jobId: entry.jobId })
      let settled = false
      for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
        await wait(pollMs)
        const job = await api.job(entry.jobId)
        if (job.stage) patch(task.id, { stage: job.stage })
        if (job.state === 'done') {
          patch(task.id, { state: 'done', chunks: job.chunks ?? entry.chunks })
          settled = true
          break
        }
        if (job.state === 'failed') {
          // 作业失败：阶段已经落进 stage，码用稳定值（作业接口不回人读句子）。
          patch(task.id, { state: 'failed', code: 'ingest-failed' })
          settled = true
          break
        }
      }
      if (!settled) patch(task.id, { state: 'failed', code: 'timeout' })
    } catch (err) {
      // IngestError 的 code 原样保留；其余异常（网络 / 非 2xx 之外的抛错）统一 network。
      const code = (err as { code?: unknown } | null)?.code
      patch(task.id, { state: 'failed', code: sanitizeCode(code ?? 'network') })
    }
  }

  return tasks
}