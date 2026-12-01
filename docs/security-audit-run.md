# Security Audit Run Guide (QA)

## Contracts
- Install slither: `pip install slither-analyzer`
- Run: `slither . --config-file slither.config.json` in packages/contracts
- Mythril (optional): `myth analyze contracts/ChainRoll.sol`

## Backend
- `pnpm audit --prod` (found 1 high zod transitive via walletconnect/reown)
- Review SIWE allowlist, R2 presigned URL expiry, rate-limit config

## Frontend
- CSP headers (done in next.config.ts)
- Dependency audit: `pnpm audit`

## Status
- Guide only; actual audit pending tooling install. Contract deploy on chain 96 deferred.