// server/lib/multipart.mjs
//
// 极简 `multipart/form-data` 解析器（**不引入新依赖**）。
//
// 只支持本项目需要的形状：若干文本字段 + 若干文件部件，每个部件带
// `content-disposition`（name / filename）与可选 `content-type`。
// 带硬上限：部件数、单字段字节数都在这里挡；整体体积由 `readBody({maxBytes})` 挡。
//
// 为什么不用第三方库：上传面只有「3 个 ≤10MB 的文件 + 1 个 dataset 字段」，
// 解析器 100 行就够，少一个依赖就少一条供应链与一条 `deps-allowlist` 争议。
import { HttpError } from './http.mjs'

const CRLF = Buffer.from('\r\n', 'latin1')
const HEADER_END = Buffer.from('\r\n\r\n', 'latin1')
const DASH = 0x2d

/** 从 `content-type` 里取 boundary（支持带引号形式）。 */
export function boundaryOf(contentType) {
  if (typeof contentType !== 'string') return null
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)
  if (!match) return null
  const value = (match[1] ?? match[2] ?? '').trim()
  return value === '' ? null : value
}

function parseHeaders(text) {
  const out = {}
  for (const line of text.split('\r\n')) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    out[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim()
  }
  return out
}

/** `filename*=UTF-8''%E4%B8%AD.md` 这种扩展语法要单独解一次。 */
function decodeExtendedFilename(raw) {
  const idx = raw.indexOf("''")
  const encoded = idx >= 0 ? raw.slice(idx + 2) : raw
  try {
    return decodeURIComponent(encoded)
  } catch {
    return encoded
  }
}

function parseDisposition(value) {
  const out = { name: null, filename: null }
  if (typeof value !== 'string') return out
  for (const segment of value.split(';')) {
    const eq = segment.indexOf('=')
    if (eq <= 0) continue
    const key = segment.slice(0, eq).trim().toLowerCase()
    let val = segment.slice(eq + 1).trim()
    if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1)
    if (key === 'name') out.name = val
    else if (key === 'filename') out.filename = val
    else if (key === 'filename*') out.filename = decodeExtendedFilename(val)
  }
  return out
}

/**
 * @param {Buffer} body 原始请求体
 * @param {string} contentType 请求头里的 content-type
 * @param {{maxParts?: number, maxFieldBytes?: number}} [opts]
 * @returns {{fields: Record<string,string>, files: Array<{field:string, filename:string, contentType:string, data:Buffer}>}}
 */
export function parseMultipart(body, contentType, { maxParts = 64, maxFieldBytes = 8 * 1024 } = {}) {
  if (!Buffer.isBuffer(body)) body = Buffer.from(body ?? [])
  if (!/^multipart\/form-data/i.test(contentType ?? '')) {
    throw new HttpError(415, 'unsupported-media')
  }
  const boundary = boundaryOf(contentType)
  if (!boundary) throw new HttpError(400, 'bad-request')

  const delimiter = Buffer.from(`--${boundary}`, 'latin1')
  const separator = Buffer.concat([CRLF, delimiter])

  const fields = {}
  const files = []
  let parts = 0

  let cursor = body.indexOf(delimiter)
  if (cursor < 0) throw new HttpError(400, 'bad-request')

  for (;;) {
    let pos = cursor + delimiter.length
    // `--boundary--` = 整包结束
    if (body[pos] === DASH && body[pos + 1] === DASH) break
    if (body[pos] === 0x0d) pos += 2

    const headerEnd = body.indexOf(HEADER_END, pos)
    if (headerEnd < 0) throw new HttpError(400, 'bad-request')
    const headers = parseHeaders(body.subarray(pos, headerEnd).toString('utf8'))
    const bodyStart = headerEnd + HEADER_END.length

    const nextBoundary = body.indexOf(separator, bodyStart)
    if (nextBoundary < 0) throw new HttpError(400, 'bad-request')
    const data = body.subarray(bodyStart, nextBoundary)

    parts += 1
    if (parts > maxParts) throw new HttpError(413, 'too-many-parts')

    const disposition = parseDisposition(headers['content-disposition'])
    if (disposition.name) {
      if (disposition.filename !== null) {
        files.push({
          field: disposition.name,
          filename: disposition.filename,
          contentType: headers['content-type'] ?? 'application/octet-stream',
          data: Buffer.from(data),
        })
      } else {
        if (data.length > maxFieldBytes) throw new HttpError(413, 'field-too-large')
        fields[disposition.name] = data.toString('utf8')
      }
    }

    cursor = nextBoundary + CRLF.length // 指向下一个 `--boundary`
  }

  return { fields, files }
}