// server/index.mjs
//
// 服务入口：读 .env → 读配置 → 建两个连接池 → createApp → http.createServer → listen。
//
// 只监听回环地址（默认 127.0.0.1）：这是本机演示后端，前面由 vite 的 dev/preview 中间件转发，
// 不需要也不应该暴露到内网。
//
// 日志纪律：不打印任何配置值（含主机/端口/凭据），只打印「起来了 + 路由条数」。
//
// **为什么 app/db 用动态 import**（踩过，别改回去）：`scripts/ingest/*` 里的
// `BLOB_DIR` / `EMBED_URL` 是**模块顶层常量**，在 import 求值时就把 process.env 读走了。
// 若这里静态 import app.mjs，模块图会在 `loadEnvFile()` 之前求值 —— `.env` 里的
// `AP_LAB_BLOB_DIR` / `AP_LAB_EMBED_URL` 全部失效（实测：ingest 落到 /srv 下 EACCES）。
// 所以顺序必须是：先 loadEnvFile()，再动态 import 依赖 env 的模块。
import { createServer } from 'node:http'
import { loadEnvFile, readEnv } from './env.mjs'

loadEnvFile()
const env = readEnv()

const [{ createPools }, { createApp }] = await Promise.all([import('./db.mjs'), import('./app.mjs')])

const pools = createPools(env)
const app = createApp({ env, pools })

const server = createServer((req, res) => {
  // handle 内部已经把异常都收成响应，这里不需要再兜
  void app.handle(req, res)
})

server.on('error', () => {
  // 端口被占用之类的监听失败：给一个稳定退出码，不打系统错误详情
  console.error('[ap-lab] server failed to listen')
  process.exit(1)
})

server.listen(env.port, env.host, () => {
  console.error(`[ap-lab] ready routes=${app.routes.length}`)
})

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  await new Promise((resolve) => server.close(resolve))
  await app.close()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)