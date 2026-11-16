#!/usr/bin/env bash
# deploy/deploy.sh —— 上线一步到位（在主树 master 上跑，不需 root：只有发布静态产物用 sudo）
#
# 顺序：git 状态 → pnpm install --frozen-lockfile → pnpm build
#       → 用 sudo 把 dist/ 同步到 /srv/ap-lab/www（nginx 直出）→ restart ap-lab → 3 步自检
#
# 前置：deploy/setup-system.sh 已跑过（账号、目录、env、unit 都在位）。
# 回滚：见 docs/DEPLOY.md §7。
set -euo pipefail

REPO=${REPO:-/home/sterman/projects/agent-patterns-lab}
WEBROOT=${WEBROOT:-/srv/ap-lab/www}
export PATH=/home/sterman/.nvm/versions/node/v22.23.1/bin:$PATH

cd "$REPO"

echo "== 0/5 主树状态"
echo "branch=$(git rev-parse --abbrev-ref HEAD) sha=$(git rev-parse --short HEAD)"
[[ -z $(git status --porcelain) ]] || { echo "警告：工作区不干净（部署仍继续，但产物可能含未提交改动）" >&2; }
git status --porcelain | sed 's/^/  /' || true

echo "== 1/5 依赖"
pnpm install --frozen-lockfile

echo "== 2/5 构建"
pnpm build

echo "== 3/5 发布静态产物 → $WEBROOT"
sudo install -d -o root -g root -m 755 "$WEBROOT"
sudo rsync -a --delete --chown=root:root --chmod=D755,F644 dist/ "$WEBROOT"/
ls -la "$WEBROOT" | head -5

echo "== 4/5 重启服务"
sudo systemctl restart ap-lab
for _ in $(seq 1 20); do
  if curl -fsS --max-time 1 http://127.0.0.1:3001/api/healthz >/dev/null 2>&1; then break; fi
  sleep 0.5
done
systemctl is-active ap-lab

echo "== 5/5 自检"
bash "$REPO/deploy/selfcheck.sh"