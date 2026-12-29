#!/bin/bash
# ensure_vpn.sh — 观止定时任务前确保 Anycast VPN 已连接（尽量台北节点）
#
# 以往踩过的坑 / 经验：
#   - scutil --nc start <VPN_ID> 不可用：报 PacketTunnelError Missing 'nodeIDName'
#   - 正确入口是 App：open -a Anycast → 等待约 12s，会重连上次节点
#   - 若未自动连上：主窗口大圆连接按钮在 窗口原点 + (723, 528)（900x770 窗口实测）
#   - 屏幕锁定时 GUI 点击会被 loginwindow 拦截，只能先跳过后等下次重试
#   - 可用节点名看 scutil --nc list（当前为「台湾 - 台北」）
set -u
VPN_ID="B18FC36D-1467-45C4-BE08-60FF3C194F66"
PROJECT="$(cd "$(dirname "$0")/.." && pwd)"
LOG="${DINGPAN_VPN_LOG:-$PROJECT/work/vpn-ensure.log}"
CLICLICK="/opt/homebrew/bin/cliclick"

mkdir -p "$(dirname "$LOG")"
log() { echo "[ensure_vpn] $(date '+%F %T') $*" | tee -a "$LOG"; }

vpn_line() { scutil --nc list 2>/dev/null | grep -i "$VPN_ID" || true; }
vpn_connected() { vpn_line | grep -q '(Connected)'; }
vpn_node() { vpn_line | sed -n 's/.*VPN (network\.los\.aa) "\(.*\)".*/\1/p'; }

screen_unlocked() {
  local v
  v=$(swift -e 'import Foundation; import CoreGraphics; let d = CGSessionCopyCurrentDictionary() as NSDictionary?; if let v = d?["CGSSessionScreenIsLocked"] { print(v) } else { print(0) }' 2>/dev/null | head -1)
  [ -z "$v" ] || [ "$v" = "0" ]
}

click_connect() {
  local pos x y cx cy
  pos=$(osascript -e 'tell application "System Events" to tell (first process whose name contains "Anycast") to get {position, size} of window 1' 2>/dev/null || true)
  if echo "$pos" | grep -Eq '^[0-9]+, *[0-9]+, *[0-9]+, *[0-9]+$'; then
    x=$(echo "$pos" | awk -F',' '{gsub(/ /,"",$1); print $1}')
    y=$(echo "$pos" | awk -F',' '{gsub(/ /,"",$2); print $2}')
    cx=$((x + 723))
    cy=$((y + 528))
  else
    cx=1006; cy=863   # 2026-09-16 窗口 283,335 时的实测坐标
  fi
  log "click connect button at $cx,$cy (window pos: $pos)"
  if [ -x "$CLICLICK" ]; then "$CLICLICK" c:"$cx,$cy" >/dev/null 2>&1 || true; else cliclick c:"$cx,$cy" >/dev/null 2>&1 || true; fi
}

if vpn_connected; then
  log "already connected (node: $(vpn_node))"
  exit 0
fi

log "VPN not connected (service: $(vpn_line)); attempting reconnect..."
unlocked=1; screen_unlocked || unlocked=0
[ "$unlocked" = "0" ] && log "screen is locked — GUI clicks may be blocked"

open -a Anycast >/dev/null 2>&1 || true
sleep 12
if vpn_connected; then log "connected after open -a Anycast (node: $(vpn_node))"; exit 0; fi

if [ "$unlocked" = "1" ]; then
  for i in 1 2 3; do
    click_connect
    sleep 8
    if vpn_connected; then log "connected after click #$i (node: $(vpn_node))"; exit 0; fi
  done
else
  log "screen locked; skip cliclick"
fi

sleep 6
if vpn_connected; then log "connected after wait (node: $(vpn_node))"; exit 0; fi
log "reconnect FAILED; status: $(vpn_line)"
exit 1
