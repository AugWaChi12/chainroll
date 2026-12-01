#!/usr/bin/env bash
set -euo pipefail

# Apply Supabase migrations to an existing database.
# Usage: ./deploy/migrate.sh [DATABASE_URL]
# - When DATABASE_URL is passed (or psql is installed with DATABASE_URL in .env), runs via psql.
# - Otherwise runs directly inside the running `chainroll-db` Docker container.

ENV_FILE="/opt/chainroll/.env"
MIGRATIONS_DIR="$(cd "$(dirname "$0")/.." && pwd)/supabase/migrations"
DB_CONTAINER="${DB_CONTAINER:-chainroll-db}"

run_sql_file() {
  local file="$1"
  if [[ -n "${DB_URL:-}" ]] && command -v psql >/dev/null 2>&1; then
    psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$file"
  elif command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
    docker exec -i "$DB_CONTAINER" psql -U chainroll -d chainroll -v ON_ERROR_STOP=1 < "$file"
  else
    echo "Neither psql (with DATABASE_URL) nor running Docker container '$DB_CONTAINER' was found." >&2
    exit 1
  fi
}

if [[ -n "${1:-}" ]]; then
  DB_URL="$1"
elif [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
fi

echo "Applying migrations from $MIGRATIONS_DIR"
for f in "$MIGRATIONS_DIR"/*.sql; do
  [[ -e "$f" ]] || continue
  echo "→ $(basename "$f")"
  run_sql_file "$f"
done
echo "Migrations applied."
