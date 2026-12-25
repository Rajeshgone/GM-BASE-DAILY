# BaseGM security review

**Scope:** Source-level engineering review of `contracts/src/BaseGM.sol`, Foundry tests, and frontend transaction flow. This is not a third-party audit or formal verification.

## Design and trust boundaries

- No owner/admin role, privileged setter, proxy, delegatecall, arbitrary external call, token transfer, withdrawal, or funds-custody path.
- `sayGM` is non-payable and updates only the caller's record and global counters.
- UTC day is `block.timestamp / 1 days`; the contract, not the device clock, enforces eligibility.
- `GMRecorded` is the source event for the lifetime leaderboard. The contract does not enumerate wallet addresses.
- The frontend sends a zero-value call to the configured contract, waits for a receipt, checks receipt status, then refreshes onchain reads.
- The app does not request token approvals and does not store wallet secrets.

## Findings

### No high-severity issue reported by the current Slither run

Slither completed successfully with `--fail-high`. It reported 8 findings across two detector categories:

1. **Strict equality / `incorrect-equality`:** equality checks for the exact current UTC day and the immediately preceding UTC day. These comparisons are intentional because the business rule is one check-in per exact UTC calendar day; replacing them with inequalities would change the rule.
2. **Timestamp / `timestamp`:** use of `block.timestamp` to derive and compare UTC epoch days. This is intentional for a UTC daily reset. Base's L2 timestamp is the authoritative chain clock; the UI does not decide eligibility using the local device date.

These findings are documented rather than suppressed. Slither's successful `--fail-high` run does not replace manual review or an independent audit.

### Product and operational risks

1. **Sybil activity is not prevented.** A person can use multiple wallets. The rule is per wallet, not per human.
2. **Leaderboard depends on an indexer.** The frontend consumes `NEXT_PUBLIC_BASEGM_LEADERBOARD_API_URL` and validates/sorts its response, but a production indexer must still backfill `GMRecorded` from the deployment block, handle reorgs and idempotency, and rank by lifetime total.
3. **No recovery or administrative override exists.** Lost wallets and mistaken check-ins cannot be corrected; this is intentional.
4. **Packed per-user counters are `uint64`.** Their maximum is astronomically beyond practical usage, but checked arithmetic would revert if a counter ever reached its maximum.
5. **No deployed address is configured yet.** The frontend is intentionally disabled until a verified Base Mainnet contract address is supplied.

## Tests and checks performed

- Foundry: 9 tests passed, 0 failed. Includes first check-in, duplicate rejection, consecutive streak, missed-day reset, user isolation, event emission, daily flag reset, exact UTC-midnight boundary, and global-stat consistency.
- Solidity compilation: 0.8.24.
- Slither: completed; 8 expected findings as described above; no high-severity finding blocked CI.
- Frontend lint/build: tracked separately in GitHub Actions; must pass before merging.

## Release blockers

- Confirm frontend lint and production build pass.
- Configure and validate a production lifetime leaderboard indexer.
- Independently review/audit the final contract and deployment bytecode.
- Confirm final deployer address, gas estimate, Base Mainnet chain ID, and deployment transaction before signing.
- Verify the source and compiler settings on BaseScan after deployment.
- Do not deploy until the user explicitly approves the exact Mainnet deployment transaction.

## Conclusion

The current contract is small and has a limited attack surface. The current automated checks have not reported a high-severity issue, but the implementation is **not audited and not ready for Mainnet deployment** until frontend CI passes, leaderboard indexing is implemented, and independent review/deployment checks are complete.
