# DEPLOY — Agent Patterns Lab 生产部署（SER / aston-ser6max）

站点从「纯静态」变成「**静态产物 + 常驻 API 进程**」。本文件是部署、自检与回滚的唯一操作手册；
工件在 `deploy/`，系统侧副本在 `/etc/systemd/system/ap-lab.service`、`/etc/nginx/sites-available/ap-lab.conf`、`/etc/ap-lab/env`。

> 凭据纪律：本文件**不含任何口令/DSN/key 明值**。`/etc/ap-lab/env` 是 root:root 600，永不进 git。

## 1. 拓扑与落点

```
浏览器 ──http:8088──▶ nginx（静态 /srv/ap-lab/www + location /api/）
                            └── /api/* ──▶ 127.0.0.1:3001（ap-lab.service，User=ap-lab）
                                              ├─ pg  127.0.0.1:5432（ap_lab_ro / ap_lab_rw）
                                              └─ TEI 127.0.0.1:28090（/v1/embeddings、/info）
```

| 对象 | 值 | 说明 |
|---|---|---|
| 站点入口 | `http://192.168.31.201:8088/` | 新增 server 块，不动 80/443（hermes-webapp）与 9443（job-manager） |
| 静态根 | `/srv/ap-lab/www`（root:root 755） | `deploy/deploy.sh` 从主树 `dist/` rsync 过来 |
| 服务单元 | `/etc/systemd/system/ap-lab.service` | 仓库副本 `deploy/ap-lab.service` |
| 服务账号 | `ap-lab`（system，nologin，无家目录） | 唯一被允许跑本服务的身份 |
| 应用目录 | `/home/sterman/projects/agent-patterns-lab`（主树 master） | 只读运行；上传原件写仓库内 `.ap-lab.local/uploads` |
| 原件目录 | `/srv/ap-lab/blobs`（ap-lab:ap-lab 750） | 内容寻址 `<sha256 前2位>/<sha256>.<ext>` |
| env | `/etc/ap-lab/env`（root:root **600**） | systemd 降权前读取；`ap-lab` 自己读不到 |

### 1.1 端口 3000 的偏差（**事实优先于卡面**）

卡面写「进程只监听 127.0.0.1:3000」，实测 **3000 已被别的服务占着**：

```
$ sudo ss -lntp | grep :3000
LISTEN 0 511 *:3000 users:(("node",pid=4448,fd=18))
$ sudo ls -l /proc/4448/cwd      → /usr/src/app      （pid 4448 属 root）
$ docker inspect ser-firecrawl-api --format '{{.HostConfig.NetworkMode}}'
host
```

即 `ser-firecrawl-api`（`ghcr.io/firecrawl/firecrawl:2.10`，host network）在 `*:3000` 上。
抢这个端口会打断另一个服务，因此本服务改用 **3001**（改前 `ss` 无监听）：
`AP_LAB_SERVER_PORT=3001` 写在 `/etc/ap-lab/env`，unit 不改代码。
**验收口径相应变为：`:3001` 直连不可达。**（`:3000` 仍是 firecrawl 的端口，与本服务无关。）

### 1.2 PostgreSQL 5432 的收紧

| 项 | 变更前 | 变更后 |
|---|---|---|
| 宿主机监听 | `0.0.0.0:5432` + `[::]:5432`（docker-proxy） | **`127.0.0.1:5432`**（`ss` 实测） |
| compose 源 | `"${POSTGRES_PORT:-5432}:5432"` | `"127.0.0.1:${POSTGRES_PORT:-5432}:5432"`（`/home/sterman/projects/containers/stacks/infra/compose.yaml`） |
| 容器间访问 | `ser-shared` 网络服务名 `postgres:5432` | **不变**（honcho 等容器走内网，未受影响，`honcho-api` 仍 healthy） |
| 重建方式 | — | `docker compose up -d --no-deps postgres`（卷 `/home/sterman/container-data/postgres-17` 保留；实测数秒中断，`ap_lab` 910 chunk 仍在） |

外部探测（另一 netns 的容器打宿主 LAN IP）：`192.168.31.201:5432 - no response`；本机 `127.0.0.1:5432 - accepting connections`。
副作用：`ser-firecrawl-api` 的 nuq worker 随 PG 重启自愈了一次（`RestartCount=2`，恢复后 `:3000` 仍 404/正常）。

## 2. 一次性准备（`deploy/setup-system.sh`）

```bash
sudo deploy/setup-system.sh      # 幂等：账号 + 目录 + ACL + /etc/ap-lab/env + unit（不 enable/start）
```

它做四件事：

1. `groupadd/useradd --system ap-lab`（`/usr/sbin/nologin`，`/nonexistent`）；
2. `/srv/ap-lab/www`（root:root 755）、`/srv/ap-lab/blobs`（ap-lab:ap-lab 750）；
3. ACL：`u:ap-lab:x` 于 `/home/sterman`（家目录 750，只给穿越）；`u:ap-lab:rwX` + default ACL 于 `<repo>/.ap-lab.local`（上传归档目录）；
4. 渲染 `/etc/ap-lab/env`（值从主树 `.env` 读，**不打印**），装 unit + `daemon-reload`。

## 3. systemd 单元（与 `deploy/ap-lab.service` 逐字一致）

```ini
[Unit]
Description=Agent Patterns Lab API (node:http) on 127.0.0.1:3001
Documentation=file:///home/sterman/projects/agent-patterns-lab/docs/DEPLOY.md
After=network-online.target docker.service
Wants=network-online.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
User=ap-lab
Group=ap-lab
WorkingDirectory=/home/sterman/projects/agent-patterns-lab
EnvironmentFile=/etc/ap-lab/env
Environment=NODE_ENV=production
ExecStart=/home/sterman/.nvm/versions/node/v22.23.1/bin/node server/index.mjs
Restart=always
RestartSec=3
StandardOutput=journal
StandardError=journal
SyslogIdentifier=ap-lab
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX

[Install]
WantedBy=multi-user.target
```

要点：`Restart=always`（进程干净退出也要拉起；`on-failure` 对 exit 0 不重启）；`ExecStart` 用 nvm 绝对路径
（systemd 不 source nvm，`node` 不在其 PATH）；`EnvironmentFile` 由 systemd 在降权前读，所以 600 root:root 也能用。
journal 保留由 journald 全局策略决定（本机 `/etc/systemd/journald.conf` 全默认，当前 `/var/log/journal` 478.6M）：
`journalctl -u ap-lab -f` 看实时，`journalctl -u ap-lab --since "1 hour ago"` 排障，`journalctl --vacuum-time=30d` 手动收缩。

## 4. nginx 站点（与 `deploy/nginx-ap-lab.conf` 逐字一致）

```nginx
server {
    listen 8088;
    listen [::]:8088;
    server_name ap-lab.local 192.168.31.201;

    root /srv/ap-lab/www;
    index index.html;

    client_max_body_size 32m;

    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
        proxy_intercept_errors on;
        error_page 502 504 = @ap_lab_backend_down;
    }

    location @ap_lab_backend_down {
        default_type application/json;
        return 502 '{"error":"backend-down"}';
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

安装：`install -m 644 deploy/nginx-ap-lab.conf /etc/nginx/sites-available/ap-lab.conf` →
`ln -sfn … /etc/nginx/sites-enabled/ap-lab.conf` → `nginx -t` → `systemctl reload nginx`。
**既有站点零改动**：改动前后 `sha256sum` 对比 `nginx.conf` / `hermes-webapp.conf` / `job-manager.conf` / `hermes-upgrade.conf` 全部一致
（基线存 `/var/backups/ap-lab/nginx-baseline.sha256`），443 仍 302、9443 仍 401。

## 5. 环境变量清单（`/etc/ap-lab/env`）

> 值全部 **[REDACTED]**。凭据类只有三行，其余为非敏感配置；模板见 `deploy/env.example`（同样不写实值）。

| 变量 | 值 | 说明 |
|---|---|---|
| `AP_LAB_SERVER_HOST` | **[REDACTED]** | 只允许回环 |
| `AP_LAB_SERVER_PORT` | **[REDACTED]** | 3001（见 §1.1） |
| `AP_LAB_PG_HOST` | **[REDACTED]** | 回环 |
| `AP_LAB_PG_PORT` | **[REDACTED]** | 5432 |
| `AP_LAB_PG_DATABASE` | **[REDACTED]** | `ap_lab` |
| `AP_LAB_RO_PASSWORD` | **[REDACTED]** | `ap_lab_ro` 口令（只读视图） |
| `AP_LAB_RW_PASSWORD` | **[REDACTED]** | `ap_lab_rw` 口令（ingest 写入） |
| `AP_LAB_EMBED_URL` | **[REDACTED]** | TEI `/v1/embeddings` |
| `AP_LAB_EMBED_MODEL` | **[REDACTED]** | 与 TEI 载入模型一致 |
| `AP_LAB_BLOB_DIR` | **[REDACTED]** | `/srv/ap-lab/blobs` |
| `AP_LAB_DELETABLE_DATASETS` | **[REDACTED]** | 默认可删集合 `samples` |
| `AP_LAB_MAX_UPLOAD_FILES` | **[REDACTED]** | 3 |
| `AP_LAB_MAX_UPLOAD_BYTES` | **[REDACTED]** | 10485760（10MB） |
| `DASHSCOPE_API_KEY` | **[REDACTED]** | 只活服务端，浏览器拿不到 |
| `DASHSCOPE_BASE_URL` | **[REDACTED]** | 必须是 `…/compatible-mode/v1` |

改 env 后：`sudo systemctl restart ap-lab`（`EnvironmentFile` 只在启动时读）。改完**不要**把内容贴进卡/日志。

### 5.1 数据库连接参数（代码侧，不改 env）

| 项 | 值 | 出处 |
|---|---|---|
| 读池 | `ap_lab_ro`，`max=4`、`connectionTimeoutMillis=2000`、`idleTimeoutMillis=10000` | `server/db.mjs` |
| 写池 | `ap_lab_rw`，同上（仅软删 / 作业回读 / ingest） | `server/db.mjs` |
| `statement_timeout` | `ap_lab_ro` = **3s**（库角色级，K5 建）；`ap_lab_rw` = 30s（ingest 单文档单事务，DATA-INIT §4） | `pg_roles.rolconfig` |
| 只读硬约束 | `ap_lab_ro` 带 `default_transaction_read_only=on`，写入 → SQLSTATE 25006 | 同上 |
| 请求级超时 | 读查询包装 3s（`queryRo`）、写 10s | `server/db.mjs` |

卡面「`statement_timeout=3s`」落在**读路径**（`ap_lab_ro`，检索/命名查询全走它）；写侧保留 30s 是 ingest 的既定设计，
若要一并收紧，改 `ALTER ROLE ap_lab_rw SET statement_timeout='3s'` 并接受大文件入库失败风险。

## 6. 健康与可观测

- `GET /api/healthz` **永远 200**，体 `{ok, pg, embed, llm, version}`；`pg` / `embed` 是 `ok|down` 枚举，`llm` 只看有没有凭据（不花钱探活）。
- 经 nginx：`curl -s http://192.168.31.201:8088/api/healthz` → `{"ok":true,"pg":"ok","embed":"ok","llm":"configured","version":"dev"}`。
- 后端挂掉时：`/api/*` 由 nginx 返回 **502 `{"error":"backend-down"}`**；页面本身照常 200（静态 + mock 档），不白屏。
- 日志：`journalctl -u ap-lab`（`SyslogIdentifier=ap-lab`）；服务自身只打「ready routes=9」与每请求一行 `[api] METHOD path status ms`，**不打请求体/凭据**。

## 7. 自检（3 步）与回滚（3 步）

### 7.1 自检 `deploy/selfcheck.sh`（全文）

```bash
#!/usr/bin/env bash
# deploy/selfcheck.sh —— 3 步自检（进程 / healthz / 一次检索）
#   退出码 0 = 三步全过；默认打「经 nginx」的入口，AP_LAB_BASE / AP_LAB_DIRECT 可覆盖
set -uo pipefail

BASE=${AP_LAB_BASE:-http://127.0.0.1:8088}
DIRECT=${AP_LAB_DIRECT:-http://127.0.0.1:3001}
fail=0
note() { printf '\n== %s ==\n' "$1"; }
bad() { printf 'FAIL: %s\n' "$1"; fail=1; }

note "1/3 进程"
state=$(systemctl is-active ap-lab 2>/dev/null || true)
mainpid=$(systemctl show ap-lab -p MainPID --value 2>/dev/null || echo 0)
echo "ap-lab: ${state:-unknown}  MainPID=${mainpid}"
[[ $state == active ]] || bad "ap-lab 不是 active"
[[ ${mainpid:-0} != 0 ]] || bad "MainPID=0"

note "2/3 healthz（经 nginx）"
hz=$(curl -fsS --max-time 3 "$BASE/api/healthz" 2>/dev/null) || bad "GET $BASE/api/healthz 失败"
echo "healthz: ${hz:-<空>}"
grep -q '"pg":"ok"' <<<"${hz:-}" || bad "healthz.pg != ok"
grep -q '"embed":"ok"' <<<"${hz:-}" || bad "healthz.embed != ok"

# 直连旁证：只作诊断，不参与判定（nginx 才是对外路径）
direct=$(curl -fsS --max-time 3 "$DIRECT/api/healthz" 2>/dev/null || true)
[[ -n $direct ]] || echo "WARN: 直连 $DIRECT 无响应（后端可能只做了回环监听之外的隔离）"

note "3/3 一次检索（经 nginx）"
body='{"query":"合同 审阅 条款","k":1}'
resp=$(curl -fsS --max-time 20 -H 'content-type: application/json' -d "$body" "$BASE/api/retrieve" 2>/dev/null) || bad "POST $BASE/api/retrieve 失败"
if grep -q '"chunkId"' <<<"${resp:-}"; then
  title=$(sed -n 's/.*"title":"\([^"]*\)".*/\1/p' <<<"$resp")
  echo "retrieve: 命中 1 块（title=${title:-<无>}）"
else
  bad "检索未返回 chunk：${resp:-<空>}"
fi

note "结果"
if [[ $fail -eq 0 ]]; then echo "PASS：3/3"; else echo "FAIL：见上"; fi
exit "$fail"
```

三步含义：① systemd 进程活着（active + MainPID≠0）；② 经 nginx 的 `/api/healthz` 里 PG 与向量化都 `ok`；
③ 真的做一次检索并拿到 chunk（证明 pg + TEI + nginx 三段全通，而不是只 ping 通进程）。

实测输出：

```
== 1/3 进程 ==        ap-lab: active  MainPID=1372210
== 2/3 healthz（经 nginx）==  healthz: {"ok":true,"pg":"ok","embed":"ok","llm":"configured","version":"dev"}
== 3/3 一次检索（经 nginx）==  retrieve: 命中 1 块（title=合同审阅意见书：售后服务委托合同（HT-2026-0012））
== 结果 ==            PASS：3/3
```

### 7.2 上线 `deploy/deploy.sh`

```bash
cd /home/sterman/projects/agent-patterns-lab
bash deploy/deploy.sh   # git 状态 → pnpm install --frozen-lockfile → pnpm build
                        # → sudo rsync dist/ /srv/ap-lab/www/ → systemctl restart ap-lab → selfcheck
```

### 7.3 回滚三步（实测演练过）

```bash
# ① 停服务：/api/* 立刻变 502 JSON，页面与静态资源不受影响
sudo systemctl stop ap-lab
# ② nginx 改回纯静态：从 sites-enabled 摘掉站点，改由上一版静态产物宿主直出（或直接换 root 到上一版 dist）
sudo rm -f /etc/nginx/sites-enabled/ap-lab.conf && sudo nginx -t && sudo systemctl reload nginx
# ③ 恢复上一版 dist/（部署前备份在 /var/backups/ap-lab/dist-<时间戳>/）
sudo rsync -a --delete /var/backups/ap-lab/dist-<时间戳>/ /srv/ap-lab/www/
```

反向恢复（回滚后重新上线）：

```bash
sudo rsync -a --delete dist/ /srv/ap-lab/www/ && sudo ln -sfn /etc/nginx/sites-available/ap-lab.conf /etc/nginx/sites-enabled/ap-lab.conf
sudo nginx -t && sudo systemctl reload nginx && sudo systemctl start ap-lab && bash deploy/selfcheck.sh
```

> **降级是兜底，不是默认**：站点设计上允许「后端不可用」——页面默认 `mock` 档（`demo.config.json` 的 `provider`），
> 不依赖 `/api/*`；若 `server/` 目录缺失或 unit 起不来，nginx 仍从 `/srv/ap-lab/www` 直出静态页面，`/api/*` 返回 502 JSON。
> 演练证据见 §8.3。

## 8. 实测证据（2026-11-16，SER 本机）

### 8.1 单元与监听

```
$ systemctl is-active ap-lab          → active
$ systemctl show ap-lab -p User -p Restart
User=ap-lab                           Restart=always
$ sudo ss -lntp | grep -E ':3001|:8088|:5432'
127.0.0.1:3001   node (ap-lab.service)
0.0.0.0:8088     nginx
127.0.0.1:5432   docker-proxy (ser-postgres-17)
```

### 8.2 restart 后 3 秒内 healthz = pg ok / embed ok

```
$ t0=$(date +%s%N); systemctl restart ap-lab; 轮询 /api/healthz
ready_ms=190
{"ok":true,"pg":"ok","embed":"ok","llm":"configured","version":"dev"}
```

崩溃自愈（`Restart=always` 实测）：

```
$ kill -9 <MainPID>  → 5s 后 active，MainPID 变化，NRestarts=1，healthz=200
journalctl -u ap-lab: "Scheduled restart job, restart counter is at 1." → "ready routes=9"
```

### 8.3 回滚演练：停服 → 页面仍可用（mock） → 恢复

```
$ sudo systemctl stop ap-lab            → inactive
$ curl -o /dev/null -w '%{http_code}' http://127.0.0.1:8088/                → 200（303B 的 index.html）
$ curl http://127.0.0.1:8088/api/healthz                                    → 502 {"error":"backend-down"}
$ curl -o /dev/null -w '%{http_code}' http://127.0.0.1:8088/assets/index-CHu41iG-.js → 200
# 浏览器实测（停服状态）：页面 20 页树全渲染；点「运行」→ 状态日志出现
#   llm.result model=mock … run.end terminatedBy=completed  → mock 档不依赖后端
$ sudo systemctl start ap-lab            → active；healthz pg=ok/embed=ok；selfcheck PASS 3/3
```

### 8.4 从本机之外看（独立 netns 的容器打宿主 LAN 地址）

本机只有一块网卡、没有第二台可控主机，因此用**独立网络命名空间 + Docker NAT** 的容器作外部探针
（等价性说明：它不在宿主 netns 内，但要经过宿主转发；不是物理第二台机器，属**弱化证据**）：

```
nginx-healthz-8088   -> 200 39ms {"ok":true,"pg":"ok","embed":"ok","llm":"configured","version":"dev"}
nginx-page-8088      -> 200 5ms  <title>Agent Patterns Lab</title>
nginx-retrieve-8088  -> 200 100ms {"chunks":[{"chunkId":178,…}]}
direct-3001          -> ERR ECONNREFUSED 2ms     ← 后端只绑回环
```

同一探针打 `192.168.31.201:3001` 也是拒绝（宿主 curl：`3001_via_lan=000 err=7`），打 `:5432` 为 `no response`。

## 9. 已知风险与后续

| 风险 | 现状 | 处置建议 |
|---|---|---|
| 站点无鉴权（LAN 内可上传/删 `samples`） | 内部演示页，写端点只有 `samples` 可删，其余数据集 403 | 需要 Basic Auth / TLS 时另开卡；nginx 片段可复用 `job-manager` 的 `auth_basic` 写法 |
| `:8088` 是明文 HTTP | 仅局域网 | 同上 |
| pg_hba 对 `127.0.0.1` 是 trust | 本机任意本地用户可免密连 `ap_lab`（含 rw） | 收紧为 scram 需同时改所有本地客户端；收紧前 `ap_lab_rw` 的写入能力只在同机可用 |
| `ap_lab_rw` statement_timeout=30s | ingest 单事务需要 | 见 §5.1 |
| 门 7 §7.1 条件门 | 本站已「部署且服务端执行外部可控输入」→ `scope:no-server-runtime` 的成立条件已改变 | 由 K9 重钉 `docs/acceptance-gates.md`，本卡不改门禁文档 |
| 上传归档目录在仓库内 | `.ap-lab.local/uploads`（gitignore），ap-lab 有写权 | repo 迁移/重建时需重建目录与 ACL，`setup-system.sh` 幂等可重跑 |