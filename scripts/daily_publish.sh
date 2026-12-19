#!/bin/bash
# 观止 每天 06:00 自动发布当天草稿
set -u
PROJECT="/Users/luhao/.openclaw/workspace/projects/dingpan"
cd "$PROJECT" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

DATE=$(TZ=Asia/Shanghai date +%Y-%m-%d)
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

# 必须存在本轮生成的成功标记，且标记里的 sha256 与草稿一致（防止发出上一轮旧草稿）
python3 - "$DATE" "$DRAFT" >> "$LOG" 2>&1 <<'PY'
import hashlib, json, sys
from pathlib import Path
date, draft = sys.argv[1], Path(sys.argv[2])
marker = Path("work") / ("gen-ok-" + date + ".json")
try:
    m = json.loads(marker.read_text(encoding="utf-8"))
except Exception:
    print("generation marker missing: " + str(marker))
    sys.exit(1)
if m.get("date") != date or not draft.exists() or hashlib.sha256(draft.read_bytes()).hexdigest() != m.get("sha256"):
    print("draft does not match generation marker (stale draft?): " + str(draft))
    sys.exit(1)
print("generation marker ok")
PY
if [ $? -ne 0 ]; then
  echo "marker check failed, skip publishing" >> "$LOG"
  exit 1
fi

python3 scripts/publish.py validate "$DRAFT" >> "$LOG" 2>&1
if [ $? -ne 0 ]; then
  echo "validate failed: $DRAFT" >> "$LOG"
  exit 1
fi

# 是否需要更正说明由 publish.py 在锁内决定（--auto）
python3 scripts/publish.py publish "$DRAFT" --auto >> "$LOG" 2>&1
RC=$?
echo "===== $(date '+%F %T') publish end rc=$RC =====" >> "$LOG"
exit $RC
