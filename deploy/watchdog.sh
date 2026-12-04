#!/usr/bin/env bash
# ChainRoll Independent VPS Host Watchdog
# Runs outside Docker via host crontab (every 2 minutes) so alerts still fire
# even when chainroll-web or chainroll-db is completely down.
#
# Usage:
#   /opt/chainroll/deploy/watchdog.sh                 # Healthcheck + P0 outage/recovery alert
#   /opt/chainroll/deploy/watchdog.sh --daily-digest  # Trigger P3 Daily Executive Digest

set -euo pipefail

ENV_FILE="${CHAINROLL_ENV_FILE:-/opt/chainroll/.env}"
STATE_FILE="/tmp/chainroll-watchdog.state"
LAST_ALERT_FILE="/tmp/chainroll-watchdog.last_alert"
REMINDER_INTERVAL_SEC=1800

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

DOMAIN="${DOMAIN:-chainroll.art}"
TOKEN="${TELEGRAM_BOT_TOKEN:-}"
CHAT_ID="${TELEGRAM_CHAT_ID:-}"
THREAD_CRITICAL="${TELEGRAM_THREAD_CRITICAL:-}"

send_tg() {
  local text="$1"
  local silent="${2:-false}"
  [[ -z "$TOKEN" || -z "$CHAT_ID" ]] && return 0

  local payload
  if [[ -n "$THREAD_CRITICAL" ]]; then
    payload=$(printf '{"chat_id":"%s","message_thread_id":%s,"parse_mode":"HTML","disable_web_page_preview":true,"disable_notification":%s,"text":"%s"}' \
      "$CHAT_ID" "$THREAD_CRITICAL" "$silent" "$text")
  else
    payload=$(printf '{"chat_id":"%s","parse_mode":"HTML","disable_web_page_preview":true,"disable_notification":%s,"text":"%s"}' \
      "$CHAT_ID" "$silent" "$text")
  fi

  curl -fsS --max-time 6 \
    -X POST "https://api.telegram.org/bot${TOKEN}/sendMessage" \
    -H "Content-Type: application/json" \
    -d "$payload" >/dev/null 2>&1 || true
}

if [[ "${1:-}" == "--daily-digest" ]]; then
  SECRET="${CRON_SECRET:-${SESSION_SECRET:-}}"
  [[ -z "$SECRET" ]] && exit 0
  curl -fsS --max-time 15 \
    -X POST "https://${DOMAIN}/api/cron/daily-digest" \
    -H "Authorization: Bearer ${SECRET}" >/dev/null 2>&1 || true
  exit 0
fi

ISSUES=()

# 1. Check required Docker containers
for c in chainroll-db chainroll-web chainroll-caddy; do
  status=$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null || echo "missing")
  if [[ "$status" != "running" ]]; then
    ISSUES+=("container ${c}=${status}")
  else
    health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$c" 2>/dev/null || echo "none")
    if [[ "$health" == "unhealthy" ]]; then
      ISSUES+=("container ${c}=unhealthy")
    fi
  fi
done

# 2. Check HTTPS /api/health endpoint
health_body=$(curl -fsS --max-time 8 "https://${DOMAIN}/api/health" 2>/dev/null || echo "")
if [[ "$health_body" != *'"db":"up"'* ]]; then
  ISSUES+=("https://${DOMAIN}/api/health failed")
fi

# 3. Check root disk usage (> 85%)
disk_pct=$(df -P / | awk 'NR==2 {gsub("%",""); print $5}')
if [[ "${disk_pct:-0}" -ge 85 ]]; then
  ISSUES+=("disk usage ${disk_pct}% (>= 85%)")
fi

NOW_TS=$(date +%s)
ICT_TIME=$(TZ=Asia/Bangkok date '+%Y-%m-%d %H:%M:%S ICT')
PREV_STATE=$(cat "$STATE_FILE" 2>/dev/null || echo "OK")

if [[ ${#ISSUES[@]} -gt 0 ]]; then
  SUMMARY=$(IFS='; '; echo "${ISSUES[*]}")
  LAST_ALERT=$(cat "$LAST_ALERT_FILE" 2>/dev/null || echo "0")
  ELAPSED=$((NOW_TS - LAST_ALERT))

  if [[ "$PREV_STATE" != "FAIL" || "$ELAPSED" -ge "$REMINDER_INTERVAL_SEC" ]]; then
    echo "FAIL" > "$STATE_FILE"
    echo "$NOW_TS" > "$LAST_ALERT_FILE"
    MSG="🚨 <b>[P0 · INFRA WATCHDOG]</b> ChainRoll Production Issue\n────────────────────\n<b>Host:</b> <code>${DOMAIN}</code>\n<b>Issues:</b> <code>${SUMMARY}</code>\n<b>Disk:</b> <code>${disk_pct}%</code>\n<b>Time:</b> <code>${ICT_TIME}</code>"
    send_tg "$MSG" "false"
  fi
else
  if [[ "$PREV_STATE" == "FAIL" ]]; then
    echo "OK" > "$STATE_FILE"
    rm -f "$LAST_ALERT_FILE"
    MSG="✅ <b>[P0 · RESOLVED]</b> ChainRoll Production Healthy\n────────────────────\n<b>Host:</b> <code>${DOMAIN}</code>\n<b>Status:</b> <code>All containers &amp; DB healthy</code>\n<b>Disk:</b> <code>${disk_pct}%</code>\n<b>Time:</b> <code>${ICT_TIME}</code>"
    send_tg "$MSG" "false"
  else
    echo "OK" > "$STATE_FILE"
  fi
fi
