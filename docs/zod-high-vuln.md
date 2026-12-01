# zod High Vulnerability Patch Guide

## Status
`pnpm audit --prod` reports 1 high vulnerability via transitive dependency `zod` (walletconnect/reown stack).

## Why not patched automatically
- Fix requires upgrading walletconnect/reown dependencies, which is a breaking change for wallet adapters/UI.

## Recommended patch path
1. Create a branch and upgrade `@reown/appkit` / walletconnect packages to latest compatible versions.
2. Run `pnpm install`, `pnpm typecheck`, `pnpm test`, `pnpm build`.
3. Verify wallet connect flows (Bitkub NEXT, WalletConnect, injected) on testnet.
4. Re-run `pnpm audit --prod` and confirm 0 high.
5. Merge only after E2E wallet smoke tests pass.

## Rollback
- Revert lockfile/package changes if wallet flow breaks.