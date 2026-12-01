# Accessibility Audit Guide

## Tooling
- axe-core (not installed): `pnpm add -D axe-core @axe-core/playwright`
- Run on key pages: /, /camera, /darkroom, /verify, /admin

## Checklist
- Keyboard navigation for camera controls
- Color contrast (dark theme)
- ARIA labels on icon buttons
- Focus management in modals
- Screen reader announcements for capture/develop

## Status
- Guide only; actual audit pending tooling install + prod deploy.