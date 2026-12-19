#!/bin/bash
# 观止 每天 06:00 自动发布当天草稿
set -u
PROJECT="/Users/luhao/.openclaw/workspace/projects/dingpan"
cd "$PROJECT" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

DATE=$(date +%Y-%m-%d)
DRAFT="drafts/$DATE.json"
LOG="work/publish-cron.log"
mkdir -p work
echo "===== $(date '+%F %T') publish start $DATE =====" >> "$LOG"

# 05:30 的生成若还在跑，最多等 25 分钟
for i in $(seq 1 75); do
  if ! pgrep -f "scripts/edition_agent.py run" >/dev/null 2>&1; then break; fi
  sleep 20
done

if [ ! -f "$DRAFT" ]; then
  echo "no draft: $DRAFT" >> "$LOG"
  exit 1
fi

python3 scripts/publish.py validate "$DRAFT" >> "$LOG" 2>&1
if [ $? -ne 0 ]; then
  echo "validate failed: $DRAFT" >> "$LOG"
  exit 1
fi

EXISTS=$(python3 - "$DATE" <<'PY'
import json, sys
try:
    d = json.load(open('public/data/index.json'))
    print('1' if any(e.get('date') == sys.argv[1] for e in d.get('editions', [])) else '0')
except Exception:
    print('0')
PY
)

if [ "$EXISTS" = "1" ]; then
  python3 scripts/publish.py publish "$DRAFT" --correction "定时任务自动更新（$DATE）" >> "$LOG" 2>&1
else
  python3 scripts/publish.py publish "$DRAFT" >> "$LOG" 2>&1
fi
RC=$?
echo "===== $(date '+%F %T') publish end rc=$RC =====" >> "$LOG"
exit $RC
