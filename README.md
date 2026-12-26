# BaseGM

BaseGM is a daily GM check-in app for Base Mainnet. The smart contract enforces one successful check-in per wallet per UTC day, tracks consecutive-day streaks and lifetime totals, and emits events for off-chain leaderboard indexing.

## Current implementation status

- Frontend contract calls and reads are implemented in `app/page.tsx`.
- Contract source and Foundry tests are in `contracts/`.
- Mainnet contract deployment has **not** happened yet.
- The frontend stays in a safe unconfigured state until `NEXT_PUBLIC_BASEGM_CONTRACT_ADDRESS` is set to the verified Base Mainnet deployment address.
- The lifetime leaderboard reads an optional public indexer endpoint configured with `NEXT_PUBLIC_BASEGM_LEADERBOARD_API_URL`. The endpoint must return `{ "entries": [{ "address": "0x…", "totalGMs": "123" }] }`; the UI validates and ranks the entries. No rankings are fabricated if the endpoint is absent.

## Product rules

- Network: Base Mainnet only (chain ID 8453).
- One check-in per wallet per UTC day.
- Users submit the transaction and pay their own gas.
- Consecutive UTC-day check-ins increment the streak; a missed day resets it on the next check-in.
- Leaderboard order: lifetime successful GM count, descending.
- Builder Code: `bc_snyv7frr` (ERC-8021 suffix appended to the contract call).

## Local development

```bash
npm install
npm run dev
```

## Frontend environment

After the Base Mainnet contract has been deployed and verified, set this Vercel environment variable and redeploy:

```bash
NEXT_PUBLIC_BASEGM_CONTRACT_ADDRESS=0xYourVerifiedBaseMainnetContractAddress
```

Do not use a placeholder or an address from another chain. The frontend validates the address format but deployment verification must be completed before setting it.

No private key or seed phrase is required by the frontend. Never place a private key in a `NEXT_PUBLIC_*` variable or commit wallet secrets.

## Contract tests and static analysis

From the `contracts/` directory:

```bash
forge install foundry-rs/forge-std
forge test -vvv
slither . --exclude-dependencies --fail-high
```

GitHub Actions runs the Foundry suite and Slither static analysis, plus frontend ESLint and production-build checks.

## Mainnet release

Deployment is a separate, explicit step. Review the final bytecode, deployer, gas estimate and transaction before signing. Do not deploy to Base Sepolia; the confirmed target is Base Mainnet. Verify the deployed source on BaseScan immediately after deployment.

## Leaderboard indexing

The contract emits `GMRecorded(user, utcDay, currentStreak, totalUserGMs, globalTotalGMs)`. A production indexer must backfill from the deployment block, process logs idempotently using `(chainId, contractAddress, txHash, logIndex)`, handle chain reorganizations, and rank users by their latest `totalUserGMs`. Do not calculate a lifetime leaderboard from localStorage.
Vercel deployment retry
