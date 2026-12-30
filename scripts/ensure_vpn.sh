#!/bin/bash
# ensure_vpn.sh — 观止定时任务前确保 Anycast VPN 已连接且网络真的通（尽量台北节点）
#
# 以往踩过的坑 / 经验：
#   - scutil --nc start <VPN_ID> 不可用：报 PacketTunnelError Missing 'nodeIDName'
#   - 正确入口是 App：open -a Anycast → 等待约 12s，会重连上次节点
#   - 若未自动连上：主窗口大圆连接按钮在 窗口原点 + (723, 528)（900x770 窗口实测）
#   - 屏幕锁定时 GUI 点击会被 loginwindow 拦截，只能先跳过后等下次重试
#   - 2026-12-30：出现「scutil 显示 Connected，但实际 DNS/外网全不通」的假连接
#     → 增加真实连通性探测 net_ok()，假连接时先 scutil --nc stop 断开再重连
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

net_ok() {
  # 真实连通性：google generate_204 返回 204/200 才算通（DNS 正常但连接 reset 也算不通）
  local code
  code=$(curl -s -m 8 -o /dev/null -w '%{http_code}' https://www.google.com/generate_204 2>/dev/null || true)
  [ "$code" = "204" ] || [ "$code" = "200" ]
}

healthy() { vpn_connected && net_ok; }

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

if healthy; then
  log "already connected & network ok (node: $(vpn_node))"
  exit 0
fi

if vpn_connected; then
  log "VPN shows Connected but network unreachable (node: $(vpn_node)) -> stop & reconnect"
  scutil --nc stop "$VPN_ID" >/dev/null 2>&1 || true
  sleep 3
  if vpn_connected; then
    log "still Connected after scutil --nc stop; continuing anyway"
  else
    log "tunnel stopped"
  fi
else
  log "VPN not connected (service: $(vpn_line)); attempting reconnect..."
fi

unlocked=1; screen_unlocked || unlocked=0
[ "$unlocked" = "0" ] && log "screen is locked — GUI clicks may be blocked"

open -a Anycast >/dev/null 2>&1 || true
sleep 12
if healthy; then log "connected after open -a Anycast (node: $(vpn_node))"; exit 0; fi

if [ "$unlocked" = "1" ]; then
  for i in 1 2 3; do
    click_connect
    sleep 8
    if healthy; then log "connected after click #$i (node: $(vpn_node))"; exit 0; fi
  done
else
  log "screen locked; skip cliclick"
fi

sleep 6
if healthy; then log "connected after wait (node: $(vpn_node))"; exit 0; fi
log "reconnect FAILED; status: $(vpn_line); net_ok=$(net_ok && echo yes || echo no)"
exit 1
