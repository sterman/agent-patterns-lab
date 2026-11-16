// scripts/ingest/embed.mjs
//
// 向量化：调本机 TEI（text-embeddings-inference）的 OpenAI 兼容端点。
//   POST http://127.0.0.1:28090/v1/embeddings  { model, input: [...] }
// 硬约束（实测 /info）：max_input_length=2048、max_batch_requests=8、max_client_batch_size=32。
// 维度校验是**硬失败**：返回长度 ≠ 1024 就抛，绝不静默截断或补零。
//
// 为什么客户端 batch 取 4 而不是上限 32（E2 实测，本机 aston-ser6max）：
//   TEI 的 `max_batch_tokens=2048` 决定了内部 batch 的粒度，而 512 字符的中文块≈500 token，
//   所以一批只能装 ~4 块。一次发 16 块并不会并行，TEI 会**串行**拆成 4 个内部 batch：
//     单请求 16 块 = 41.1s（2.57s/块）· 单请求 4 块 = 5.7s（1.42s/块）
//     4 并发 × 4 块 = 18.9s / 16 块（1.18s/块）· 8 并发反而回落到 1.23s/块
//   即：客户端把请求切到「一个内部 batch 的量」，再用 4 路并发喂，才是这台机器的最优解。
export const EMBED_URL = process.env.AP_LAB_EMBED_URL || 'http://127.0.0.1:28090/v1/embeddings'
export const EMBED_MODEL = process.env.AP_LAB_EMBED_MODEL || 'Qwen3-Embedding-0.6B'
export const EMBED_DIM = 1024
export const TEI_MAX_CLIENT_BATCH = 32 // 服务端上限，不许超过
export const BATCH_SIZE = clampInt(process.env.AP_LAB_EMBED_BATCH, 4, 1, TEI_MAX_CLIENT_BATCH)
export const EMBED_CONCURRENCY = clampInt(process.env.AP_LAB_EMBED_CONCURRENCY, 4, 1, 8)

const MAX_RETRY = 2
const RETRY_BACKOFF_MS = [300, 1200]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function clampInt(raw, fallback, min, max) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(Math.max(Math.round(n), min), max)
}

async function postBatch(texts, attempt = 0) {
  let res
  try {
    res = await fetch(EMBED_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
      signal: AbortSignal.timeout(120_000),
    })
  } catch (err) {
    if (attempt < MAX_RETRY) {
      await sleep(RETRY_BACKOFF_MS[attempt])
      return postBatch(texts, attempt + 1)
    }
    throw new Error(`embedding 请求失败（重试 ${MAX_RETRY} 次后）：${err.message}`)
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 200)
    if ((res.status >= 500 || res.status === 429) && attempt < MAX_RETRY) {
      await sleep(RETRY_BACKOFF_MS[attempt])
      return postBatch(texts, attempt + 1)
    }
    throw new Error(`embedding 端点返回 ${res.status}：${body}`)
  }
  const json = await res.json()
  if (!Array.isArray(json?.data) || json.data.length !== texts.length) {
    throw new Error(`embedding 返回条数不符：期望 ${texts.length}，实际 ${json?.data?.length ?? '无'}`)
  }
  return json.data
    .slice()
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((item, i) => {
      const vec = item.embedding
      if (!Array.isArray(vec)) throw new Error(`第 ${i} 条 embedding 不是数组`)
      if (vec.length !== EMBED_DIM) {
        throw new Error(
          `第 ${i} 条 embedding 维度 ${vec.length} ≠ ${EMBED_DIM}（模型 ${EMBED_MODEL} 与 vector(1024) 不一致，拒绝静默截断）`,
        )
      }
      return vec
    })
}

/**
 * 分批 + 限并发向量化。返回顺序与入参严格一致（并发不乱序）。
 * @param {string[]} texts
 * @param {{onBatch?:(done:number,total:number)=>void}} [hooks]
 */
export async function embedAll(texts, { onBatch } = {}) {
  if (texts.length === 0) return []
  // 空块会被 TEI 拒（input 不能含空串），切块阶段已过滤空块，这里再兜一次
  const clean = texts.map((t) => (t.trim().length > 0 ? t : '（空块）'))
  const batches = []
  for (let i = 0; i < clean.length; i += BATCH_SIZE) batches.push(clean.slice(i, i + BATCH_SIZE))

  const out = new Array(clean.length)
  let next = 0
  let done = 0
  const worker = async () => {
    for (;;) {
      const index = next++
      if (index >= batches.length) return
      const batch = batches[index]
      const vectors = await postBatch(batch)
      const offset = index * BATCH_SIZE
      for (let k = 0; k < vectors.length; k++) out[offset + k] = vectors[k]
      done += 1
      onBatch?.(done, batches.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(EMBED_CONCURRENCY, batches.length) }, worker))
  return out
}

/** 健康探测：/info 拿得到的字段都打出来（给 docs 里的参数表用）。 */
export async function embedInfo() {
  const base = EMBED_URL.replace(/\/v1\/embeddings$/, '')
  const res = await fetch(`${base}/info`, { signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`TEI /info 返回 ${res.status}`)
  return res.json()
}