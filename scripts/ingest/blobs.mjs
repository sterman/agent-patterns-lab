// scripts/ingest/blobs.mjs
//
// 原件落地：**内容寻址**。路径 = <BLOB_DIR>/<sha256 前 2 位>/<sha256>.<ext>
//   * 同一份文件（哪怕改了名、换目录）只会落一份，天然去重；
//   * 落盘是「先写 .tmp 再 rename」，不会留下半截文件；
//   * 库里只存 sha256 + 字节数，不存 BLOB（PG 大对象备份/迁移都更贵）。
// 生产落点 = /srv/ap-lab/blobs（由部署卡建目录并授权给服务账号）；
// 本机开发可用 AP_LAB_BLOB_DIR 覆盖（默认目录不可写时**直接报错**，不静默换路径）。
import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const BLOB_DIR = process.env.AP_LAB_BLOB_DIR || '/srv/ap-lab/blobs'

export function sha256Of(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

export function blobPath(sha256, ext) {
  const safeExt = /^[a-z0-9]+$/.test(ext) ? ext : 'bin'
  return join(BLOB_DIR, sha256.slice(0, 2), `${sha256}.${safeExt}`)
}

/**
 * 写入（幂等）。返回 {path, created}；created=false 表示内容已存在，没有重写。
 */
export function putBlob(bytes, sha256, ext) {
  const path = blobPath(sha256, ext)
  if (existsSync(path)) return { path, created: false }
  try {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp-${process.pid}`
    writeFileSync(tmp, bytes)
    renameSync(tmp, path)
  } catch (err) {
    throw new Error(
      `原件落盘失败（${path}）：${err.message}\n` +
        `提示：生产环境把 AP_LAB_BLOB_DIR 指到 /srv/ap-lab/blobs 并确保服务账号可写；` +
        `本机开发可设 AP_LAB_BLOB_DIR=$PWD/.ap-lab.local/blobs（*.local 已被 .gitignore 忽略）`,
    )
  }
  return { path, created: true }
}