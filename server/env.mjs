// server/env.mjs
//
// **本文件是唯一允许出现凭据类环境变量名的位置**（`AP_LAB_RO_PASSWORD` / `AP_LAB_RW_PASSWORD` /
// `DASHSCOPE_*` 只在这里被读到）。其他模块一律通过 `readEnv()` 的返回对象取值，
// 这样「密钥在哪被读」永远只有一处可审。
//
// 本文件只做读取：不打印、不校验必填（缺密码的后果由 db.mjs 在连接时暴露，
// 503 pg-down 是明确的、可解释的失败，而不是启动即崩）。
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

// server/env.mjs → 仓库根
const REPO_ROOT = resolve(import.meta.dirname, '..')

/**
 * 手写 `.env` 解析：`KEY=VALUE`，忽略空行与 `#` 注释行，去掉成对引号。
 * **不覆盖**已存在的 process.env（shell 里显式导出的值优先，方便临时指向别的库）。
 * 文件不存在就静默跳过（生产由部署侧注入环境变量，不需要 .env）。
 */
export function loadEnvFile(path = join(REPO_ROOT, '.env')) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return {} // 不存在/不可读：静默跳过
  }
  const loaded = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const name = line.slice(0, eq).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue
    let value = line.slice(eq + 1).trim()
    const quoted =
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    if (quoted) value = value.slice(1, -1)
    loaded[name] = value
    if (process.env[name] === undefined) process.env[name] = value
  }
  return loaded
}

function readStr(name, fallback = '') {
  const raw = process.env[name]
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  return trimmed === '' ? fallback : trimmed
}

function readInt(name, fallback) {
  const raw = readStr(name, '')
  if (raw === '') return fallback
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

/** 版本号取自仓库根 package.json（**只读，不改**）；读不到就是 'dev'。 */
function readVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
    const version = pkg?.version
    return typeof version === 'string' && version.trim() !== '' ? version.trim() : 'dev'
  } catch {
    return 'dev'
  }
}

/**
 * 一次性把运行期配置读成普通对象。调用前应先 `loadEnvFile()`。
 * 返回结构是契约（见 brief §1），字段名不可随意改。
 */
export function readEnv() {
  const pgHost = readStr('AP_LAB_PG_HOST', '127.0.0.1')
  const pgPort = readInt('AP_LAB_PG_PORT', 5432)
  const database = readStr('AP_LAB_PG_DATABASE', 'ap_lab')
  const embedUrl = readStr('AP_LAB_EMBED_URL', 'http://127.0.0.1:28090/v1/embeddings')
  const embedModel = readStr('AP_LAB_EMBED_MODEL', 'Qwen3-Embedding-0.6B')

  return {
    host: readStr('AP_LAB_SERVER_HOST', '127.0.0.1'),
    port: readInt('AP_LAB_SERVER_PORT', 8787),
    ro: {
      host: pgHost,
      port: pgPort,
      database,
      user: 'ap_lab_ro',
      password: readStr('AP_LAB_RO_PASSWORD', ''),
    },
    rw: {
      host: pgHost,
      port: pgPort,
      database,
      user: 'ap_lab_rw',
      password: readStr('AP_LAB_RW_PASSWORD', ''),
    },
    embed: { url: embedUrl, model: embedModel },
    llm: {
      key: readStr('DASHSCOPE_API_KEY', ''),
      base: readStr('DASHSCOPE_BASE_URL', ''),
    },
    version: readVersion(),
    deletableDatasets: readStr('AP_LAB_DELETABLE_DATASETS', 'samples')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    maxUploadFiles: readInt('AP_LAB_MAX_UPLOAD_FILES', 3),
    maxUploadBytes: readInt('AP_LAB_MAX_UPLOAD_BYTES', 10 * 1024 * 1024),
  }
}