// server/lib/http.mjs
//
// 极简 HTTP 工具层：统一 JSON 响应、限长读体、超时包装、方法不允许。
// 所有出站响应都带 `cache-control: no-store`（演示数据随时变，缓存只会制造错觉）。
//
// 错误约定：业务错误一律抛 `HttpError(status, code)`；`code` 是给前端用的稳定短标识，
// 响应体里只出现 `{error: code}` —— 绝不带 err.message / stack（可能含路径、SQL、连接串）。
export class HttpError extends Error {
  /**
   * @param {number} status HTTP 状态码
   * @param {string} code 稳定错误码（写进响应体 `{error: code}`）
   * @param {string} [detail] 仅供日志的短标识（如文件名），**不进响应体**
   */
  constructor(status, code, detail) {
    super(code)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.detail = detail
  }
}

/** 发 JSON。已经在写就别再写（避免二次 end 抛 ERR_STREAM_WRITE_AFTER_END）。 */
export function sendJson(res, status, body) {
  if (res.writableEnded) return
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

/** 原样回一串已经序列化好的文本（上游透传用），只覆盖白名单响应头。 */
export function sendRaw(res, status, text, headers = {}) {
  if (res.writableEnded) return
  res.statusCode = status
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || value === null || value === '') continue
    res.setHeader(name, String(value))
  }
  if (!res.getHeader('cache-control')) res.setHeader('cache-control', 'no-store')
  res.end(text)
}

export function methodNotAllowed(res, allowed = []) {
  if (allowed.length > 0) res.setHeader('allow', allowed.join(', '))
  sendJson(res, 405, { error: 'method-not-allowed' })
}

/**
 * 读请求体，带**硬上限**（默认 1MB）。超限立刻抛 413，不等整包收完。
 * 返回 Buffer：multipart 要二进制，JSON 自己 toString。
 */
export function readBody(req, { maxBytes = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false

    const fail = (err) => {
      if (settled) return
      settled = true
      // 不 destroy socket：还要把 413 写回客户端；只是不再缓存后续数据。
      req.resume()
      reject(err)
    }

    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > maxBytes) {
        fail(new HttpError(413, 'body-too-large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks))
    })
    req.on('error', () => fail(new HttpError(400, 'bad-request')))
    req.on('aborted', () => fail(new HttpError(400, 'bad-request')))
  })
}

/** 读 JSON 对象体；解析失败/不是对象一律 400 bad-request。 */
export async function readJson(req, opts) {
  const buf = await readBody(req, opts)
  let parsed
  try {
    parsed = JSON.parse(buf.toString('utf8'))
  } catch {
    throw new HttpError(400, 'bad-request')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'bad-request')
  }
  return parsed
}

/** 只取路径与查询串，host 用占位符（不信任 Host 头）。 */
export function parseUrl(req) {
  try {
    return new URL(req.url ?? '/', 'http://x')
  } catch {
    throw new HttpError(400, 'bad-request')
  }
}

/**
 * 超时包装：`Promise.race` + 定时器。定时器必须 `unref()`，否则一个挂住的请求
 * 能让整个进程退不出去（测试里就是「跑完了但不退出」）。
 */
export function withDeadline(promise, ms, code = 'timeout') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new HttpError(503, code)), ms)
    if (typeof timer.unref === 'function') timer.unref()
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/** 把任意输入收成「正整数」，失败返回 null（调用方决定抛什么）。 */
export function toInt(value) {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim())
    return Number.isSafeInteger(n) ? n : null
  }
  return null
}