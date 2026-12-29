#!/bin/bash
# 观止 每天 05:30 生成当天草稿
set -u
PROJECT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

DEEPSEEK_API_KEY=$(grep '^DEEPSEEK_API_KEY=' ../kouantong/.env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"' | tr -d '\r')
DEEPSEEK_BASE_URL=$(grep '^DEEPSEEK_BASE_URL=' ../kouantong/.env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"' | tr -d '\r')
export DEEPSEEK_API_KEY DEEPSEEK_BASE_URL

DATE=$(TZ=Asia/Shanghai date +%Y-%m-%d)
mkdir -p work
# 凌晨 VPN 可能断开：生成前确保 Anycast 已连接（断线自动重连，尽量台北节点）
bash scripts/ensure_vpn.sh >> work/agent-cron.log 2>&1 || true
echo "===== $(date '+%F %T') generate start $DATE =====" >> work/agent-cron.log
python3 -u scripts/edition_agent.py run --date "$DATE" >> work/agent-cron.log 2>&1
RC=$?
echo "===== $(date '+%F %T') generate end rc=$RC =====" >> work/agent-cron.log
exit $RC
