# E2E on Production Domain (chainroll.art)

## Scope
- OG image render: GET /opengraph-image returns 200 + image/png
- Verify flow: /verify page loads, keccak256 client-side check works offline
- PWA install + offline: manifest valid, service worker caches shell, offline.html shown

## Tooling
- Playwright (not installed). Install: `pnpm add -D @playwright/test` in apps/web
- Run: `npx playwright test --base-url=https://chainroll.art`

## Status
- Skeleton spec: apps/web/e2e/prod-smoke.spec.ts (TODO)
- Requires prod deploy + DNS/TLS (DevOps) before running.