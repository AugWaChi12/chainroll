# Monitoring & Alerting (ChainRoll prod)

## Health checks

- Web: `GET https://chainroll.art/` (expect 200)
- DB: `docker exec chainroll-db pg_isready -U chainroll -d chainroll`
- Caddy: TLS cert auto-renew via Let's Encrypt (check `caddy_data` volume)

## Logs

- `docker compose -f deploy/docker-compose.prod.yml logs -f web`
- `docker compose -f deploy/docker-compose.prod.yml logs -f caddy`
- `docker compose -f deploy/docker-compose.prod.yml logs -f db`

## Backups

- Daily cron: `deploy/crontab.example` → `backup-db.sh` (local + R2 off-site)
- Verify restore: `gunzip -c backups/chainroll-*.sql.gz | psql $DATABASE_URL`

## Alerts (to configure)

- Uptime monitor on https://chainroll.art (e.g. Uptime Kuma / Better Stack)
- Disk usage on /opt/chainroll/backups and chainroll_pgdata volume
- Container restart counts (docker events)
- R2 upload failure (backup-db.sh prints to stderr on failure)
