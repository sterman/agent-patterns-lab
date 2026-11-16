#!/usr/bin/env bash
# deploy/selfcheck.sh —— 3 步自检（进程 / healthz / 一次检索）
#
# 默认打**经 nginx** 的入口（证明反代链路通），也可覆盖：
#   AP_LAB_BASE=http://127.0.0.1:8088      # nginx 静态 + /api/*
#   AP_LAB_DIRECT=http://127.0.0.1:3001    # 绕过 nginx 直连后端（默认也测一次，失败只警告）
#
# 不读、不打印任何凭据；退出码 0 = 三步全过。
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