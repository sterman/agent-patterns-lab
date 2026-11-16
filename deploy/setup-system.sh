#!/usr/bin/env bash
# deploy/setup-system.sh —— 一次性系统侧装备（幂等，需 root）
#
# 做四件事：
#   1. 建系统账号 ap-lab（无家目录、nologin）与目录 /srv/ap-lab/{www,blobs}
#   2. 给 ap-lab 一条「只能穿过」的 ACL：/home/sterman 是 750，应用跑在主树里
#      （只给 x 位，不给读目录内容）；仓库内上传目录给读写
#   3. 渲染 /etc/ap-lab/env（root:root 600）—— 值从主树 .env 读，**不打印**
#   4. 装 systemd unit（不 enable、不 start；启停由 deploy/deploy.sh 负责）
#
# 用法：sudo deploy/setup-system.sh
# 回滚：见 docs/DEPLOY.md §7
set -euo pipefail

REPO=${REPO:-/home/sterman/projects/agent-patterns-lab}
SERVICE_USER=ap-lab
WEBROOT=/srv/ap-lab/www
BLOBDIR=/srv/ap-lab/blobs
ENVFILE=/etc/ap-lab/env
ENVDIR=/etc/ap-lab

[[ $EUID -eq 0 ]] || { echo "需要 root：sudo $0" >&2; exit 1; }
[[ -f $REPO/.env ]] || { echo "缺 $REPO/.env（凭据源），先按 .env.example 补齐" >&2; exit 1; }

echo "== 1/4 账号与目录"
getent group "$SERVICE_USER" >/dev/null || groupadd --system "$SERVICE_USER"
getent passwd "$SERVICE_USER" >/dev/null || \
  useradd --system --gid "$SERVICE_USER" --home-dir /nonexistent --no-create-home \
          --shell /usr/sbin/nologin "$SERVICE_USER"
install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 750 "$BLOBDIR"
install -d -o root -g root -m 755 "$WEBROOT"

echo "== 2/4 ACL（主干穿越 + 上传目录读写）"
setfacl -m "u:${SERVICE_USER}:x" /home/sterman
install -d -o sterman -g sterman -m 775 "$REPO/.ap-lab.local/uploads"
setfacl -R -m "u:${SERVICE_USER}:rwX" "$REPO/.ap-lab.local"
setfacl -R -d -m "u:${SERVICE_USER}:rwX" "$REPO/.ap-lab.local"

echo "== 3/4 渲染 $ENVFILE"
install -d -o root -g root -m 750 "$ENVDIR"
read_env() { # 只按名取值，不输出
  sed -n "s/^[[:space:]]*${1}[[:space:]]*=[[:space:]]*//p" "$REPO/.env" | tail -n1 | sed 's/[[:space:]]*$//'
}
umask 077
{
  echo "AP_LAB_SERVER_HOST=127.0.0.1"
  echo "AP_LAB_SERVER_PORT=3001"
  echo "AP_LAB_PG_HOST=127.0.0.1"
  echo "AP_LAB_PG_PORT=5432"
  echo "AP_LAB_PG_DATABASE=ap_lab"
  echo "AP_LAB_RO_PASSWORD=$(read_env AP_LAB_RO_PASSWORD)"
  echo "AP_LAB_RW_PASSWORD=$(read_env AP_LAB_RW_PASSWORD)"
  echo "AP_LAB_EMBED_URL=http://127.0.0.1:28090/v1/embeddings"
  echo "AP_LAB_EMBED_MODEL=Qwen3-Embedding-0.6B"
  echo "AP_LAB_BLOB_DIR=$BLOBDIR"
  echo "AP_LAB_DELETABLE_DATASETS=samples"
  echo "AP_LAB_MAX_UPLOAD_FILES=3"
  echo "AP_LAB_MAX_UPLOAD_BYTES=10485760"
  echo "DASHSCOPE_API_KEY=$(read_env DASHSCOPE_API_KEY)"
  echo "DASHSCOPE_BASE_URL=$(read_env DASHSCOPE_BASE_URL)"
} >"$ENVFILE.new"
chown root:root "$ENVFILE.new"
chmod 600 "$ENVFILE.new"
mv -f "$ENVFILE.new" "$ENVFILE"

echo "== 4/4 systemd unit"
install -m 644 "$REPO/deploy/ap-lab.service" /etc/systemd/system/ap-lab.service
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/ap-lab.service

echo "OK（unit 未 enable/start；接着跑 deploy/deploy.sh）"