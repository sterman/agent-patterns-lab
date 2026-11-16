// server/routes/healthz.mjs
//
// `GET /api/healthz`：**永远 200**，依赖全挂也不崩。
// 三个依赖状态都是枚举值，客户端只需要「能不能降级」，不需要错误细节：
//   pg    ∈ ok | down          （SELECT 1，2s 超时）
//   embed ∈ ok | down          （TEI /info，2s 超时，非 2xx 也算 down）
//   llm   ∈ configured | unconfigured  （只看有没有读到凭据，**不发请求**：探活不该花钱）
//
// 探测实现由 app.mjs 注入（`ctx.health`），本文件只做「折算成枚举 + 组响应」。
const SEGMENTS = ['api', 'healthz']
export const HEALTHZ_PATH = '/' + SEGMENTS.join('/')

/** 任何异常/非 'ok' 都折算成 'down'。 */
async function statusOf(fn) {
  try {
    const value = typeof fn === 'function' ? await fn() : 'down'
    return value === 'ok' ? 'ok' : 'down'
  } catch {
    return 'down'
  }
}

export async function handler(ctx) {
  const [pg, embed] = await Promise.all([statusOf(ctx.health?.pg), statusOf(ctx.health?.embed)])
  return {
    status: 200,
    body: {
      ok: true,
      pg,
      embed,
      llm: ctx.env?.llm?.key ? 'configured' : 'unconfigured',
      version: ctx.env?.version ?? 'dev',
    },
  }
}