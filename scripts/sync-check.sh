#!/usr/bin/env bash
# 只读校验：本地 / gitee / GitHub 的 master 是否同一 sha。不修改任何本地或远端状态。
# exit 0 一致 | 1 不一致（打印谁落后）| 2 gh 不可用（不得误判成功）
set -u
repo=sterman/agent-patterns-lab
br=master

local=$(git rev-parse HEAD 2>/dev/null) || { echo "sync: FAIL(not a git repo)"; exit 1; }
gitee=$(git rev-parse "origin/$br" 2>/dev/null)
ghub=$(git ls-remote github "$br" 2>/dev/null | cut -f1)
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  api=$(gh api "repos/$repo/commits/$br" --jq .sha 2>/dev/null)
else
  api=
fi

echo "local        ${local:-<none>}"
echo "gitee        ${gitee:-<none>}"
echo "github       ${ghub:-<none>}"
echo "github(api)  ${api:-<none>}"

[ -n "$api" ] || { echo "sync: SKIP(gh unavailable)"; exit 2; }
if [ "$local" = "$gitee" ] && [ "$local" = "$ghub" ] && [ "$local" = "$api" ]; then
  echo "sync: OK"
  exit 0
fi

[ "$local" = "$gitee" ] || echo "local ahead of gitee (本地领先 / gitee 落后)"
[ "$local" = "$ghub" ] || echo "local ahead of github (本地领先 / GitHub 落后)"
[ "$gitee" = "$ghub" ] || echo "gitee 与 github 不一致"
echo "sync: MISMATCH"
exit 1