# RLS Verify Guide (Supabase Postgres)

## Before prod
1. Apply migrations (see docs/migrations-apply.md).
2. Run as anon/authenticated roles to confirm RLS:
   - Anonymous cannot read private shots/originals.
   - Owner can read own rolls/shots; others cannot.
   - Admin allowlist (ADMIN_WALLETS) can moderate via server routes only.
3. Verify policies with `select * from pg_policies where schemaname='public'`.
4. Test cross-user isolation with two wallets.
5. Document results in audit report.
