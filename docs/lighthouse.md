# Lighthouse PWA Score

## Target
- PWA score >= 90 on production (chainroll.art)
- Performance >= 80, Accessibility >= 90

## Tooling
- Lighthouse CLI: `npm i -g lighthouse` or use Chrome DevTools
- Run: `lighthouse https://chainroll.art --view --preset=desktop`

## Checks
- maskable icon (done in manifest)
- offline fallback (offline.html added; SW still needed)
- HTTPS (Caddy auto TLS)
- service worker registered (TODO: add next-pwa or custom SW)

## Status
- Config/docs only; score measurement pending prod deploy.