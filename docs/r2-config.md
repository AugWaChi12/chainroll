# Cloudflare R2 Configuration

## Buckets
- `chainroll-public` (public read, feed images)
- `chainroll-private` (private, 1/1 masters)

## Env (server-only)
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`
- `R2_PUBLIC_BUCKET`, `R2_PRIVATE_BUCKET`
- `R2_PUBLIC_BASE_URL` (public CDN base, no trailing slash)

## Setup
1. Create buckets in Cloudflare dashboard.
2. Create API token with Object Read & Write on both buckets.
3. Set env via `deploy/set-key.sh <KEY>` on prod.
4. Verify presigned PUT/GET via integration tests.
5. Enable public access / custom domain on public bucket for `R2_PUBLIC_BASE_URL`.
