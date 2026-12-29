#!/bin/bash
# daily_retry.sh — 观止兜底重试
# 05:30 生成若因 VPN 断开/锁屏而失败（当天没有 work/gen-ok-<date>.json），
# 后续几次检查里自动：确保 Anycast VPN → 重跑 daily_generate → 成功后 daily_publish。
set -u
PROJECT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

DATE=$(TZ=Asia/Shanghai date +%Y-%m-%d)
MARKER="work/gen-ok-$DATE.json"
LOG="work/retry-cron.log"
mkdir -p work

log() { echo "[$(date '+%F %T')] $*" >> "$LOG"; }

if [ -f "$MARKER" ]; then
  log "gen-ok exists ($DATE), skip"
  exit 0
fi
if pgrep -f "scripts/edition_agent.py run" >/dev/null 2>&1; then
  log "generation still running, skip"
  exit 0
fi

log "no gen-ok for $DATE -> ensure_vpn + retry generate"
bash scripts/ensure_vpn.sh >> "$LOG" 2>&1 || true
bash scripts/daily_generate.sh
RC=$?

if [ -f "$MARKER" ]; then
  log "retry generate ok rc=$RC -> publish"
  bash scripts/daily_publish.sh >> "$LOG" 2>&1 || true
  log "retry finished"
else
  log "retry generate failed rc=$RC"
fi
