# Migrations Apply Guide (Supabase/Postgres)

## Local
- `pnpm db:up` starts Postgres 17 container and runs migrations from `supabase/migrations/` via initdb.
- Files: `0001_chainroll_schema.sql`, `0002_chainroll_seed.sql`, `0003_pre_mint_offers.sql`.

## Production (Supabase)
1. Set `DATABASE_URL` to Supabase Postgres connection URL.
2. Apply in order:
   ```sh
   psql "$DATABASE_URL" -f supabase/migrations/0001_chainroll_schema.sql
   psql "$DATABASE_URL" -f supabase/migrations/0002_chainroll_seed.sql
   psql "$DATABASE_URL" -f supabase/migrations/0003_pre_mint_offers.sql
   ```
3. Verify RLS policies enabled on all tables and roles.
4. For upgrades: run only new migration files; do not re-run 0001 on existing DB.
5. Backup first: `deploy/backup-db.sh`.
