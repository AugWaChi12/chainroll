# Security Audit Guide (Contracts)

## Scope
- `packages/contracts/src/ChainRoll.sol`
- `packages/contracts/src/ChainRollPrints.sol`
- `script/Deploy.s.sol`

## Tools
- Slither (static analysis)
- Mythril (symbolic execution)
- Foundry tests + gas snapshot

## Setup
```bash
pip install slither-analyzer
pip install mythril
```

## Run
```bash
cd packages/contracts
slither . --config-file slither.config.json
myth analyze src/ChainRoll.sol --solc-json mythril.json
forge test
forge snapshot
```

## Report template
- Contract version/commit
- Tool versions
- Findings: severity, location, description, impact, recommendation, status
- Test/gas summary
- Sign-off (auditor, date)

## Notes
- External audit not yet run in this environment (tools not installed).
- Mainnet deploy (chain 96) intentionally deferred.