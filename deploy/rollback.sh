#!/usr/bin/env bash
set -euo pipefail

# Roll back production to a previously snapshotted image tag (default: value in .last_deploy or `previous`).
# Usage: ./deploy/rollback.sh [TAG]
ENV_FILE="/opt/chainroll/.env"
COMPOSE="docker compose -f /opt/chainroll/deploy/docker-compose.prod.yml --env-file $ENV_FILE"

TAG="${1:-}"
if [[ -z "$TAG" && -f /opt/chainroll/.last_deploy ]]; then
  TAG="$(cat /opt/chainroll/.last_deploy)"
fi
if [[ -z "$TAG" ]]; then
  TAG="previous"
fi

if ! docker image inspect "chainroll-web:$TAG" >/dev/null 2>&1; then
  echo "Image chainroll-web:$TAG not found locally. Available tags:" >&2
  docker images chainroll-web --format '  {{.Repository}}:{{.Tag}} ({{.CreatedSince}})' >&2
  exit 1
fi

echo "Rolling back chainroll-web:latest -> chainroll-web:$TAG"
docker tag "chainroll-web:$TAG" chainroll-web:latest
$COMPOSE up -d --no-deps --force-recreate web
echo "Rollback complete. Verify https://chainroll.art"
