#!/usr/bin/env bash
set -euo pipefail

# Midnight cleanup (00:00 Asia/Bangkok):
# Purges pre-staged R2 photos that were never confirmed on KUB Chain (and rescues any that were).
ENV_FILE="/opt/chainroll/.env"
MIN_AGE_MINUTES="${1:-30}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Missing $ENV_FILE" >&2
  exit 1
fi

TOKEN="$(grep -E '^CRON_SECRET=' "$ENV_FILE" | head -n 1 | cut -d= -f2- | tr -d '\r"' || true)"
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(grep -E '^SESSION_SECRET=' "$ENV_FILE" | head -n 1 | cut -d= -f2- | tr -d '\r"' || true)"
fi

if [[ -z "$TOKEN" ]]; then
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Neither CRON_SECRET nor SESSION_SECRET set in $ENV_FILE" >&2
  exit 1
fi

RES="$(
  docker exec -e CRON_TOKEN="$TOKEN" -e MIN_AGE="$MIN_AGE_MINUTES" chainroll-web \
    node -e '
      fetch(`http://127.0.0.1:3000/api/cron/cleanup-staged?minAgeMinutes=${process.env.MIN_AGE}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.CRON_TOKEN}` },
      })
        .then(async (r) => {
          const text = await r.text();
          if (!r.ok) {
            console.error(`HTTP ${r.status}: ${text}`);
            process.exit(1);
          }
          console.log(text);
        })
        .catch((err) => {
          console.error(err);
          process.exit(1);
        });
    '
)"

echo "[$(date +%Y-%m-%dT%H:%M:%S%z)] Midnight staged R2 cleanup OK: ${RES}"
