# BaseGM on-chain contract integration

## Confirmed product rules
- Production target: **Base Mainnet (chain ID 8453)** only.
- One successful check-in per wallet per UTC calendar day.
- Users submit transactions and pay their own Base gas.
- Consecutive UTC-day check-ins increment streaks; a missed day resets the streak to 1 on the next check-in.
- Leaderboard ranking is lifetime successful GM count, descending.
- The contract emits `GMRecorded`; it does not store an enumerable wallet list.

## Contract review
- No owner/admin role, proxy, upgrade path, arbitrary external call, token transfer, withdrawal, or custody function.
- `sayGM` is non-payable and only updates `msg.sender` state plus aggregate counters.
- UTC day is computed from `block.timestamp / 1 days`.
- Per-user fields are packed as `uint64`; global counters are `uint256`.
- Sybil resistance is not provided: the limit is per wallet, not per person.
- No recovery or administrative override exists by design.
- See `SECURITY_REVIEW.md` for the source-level review and static-analysis notes.

## Frontend integration implemented
- Existing browser-injected EIP-1193 provider and Farcaster Mini App SDK are preserved.
- Base chain ID is checked and switched to 8453 before sending.
- Contract calls use the verified ABI selectors from Foundry:
  - `sayGM()`: `0x25406903`
  - `getUserStats(address)`: `0x4e43603a`
  - `hasCheckedInToday(address)`: `0x3504f52b`
  - `getGlobalStats()`: `0x6b4169c3`
- The app sends a zero-value call to the configured BaseGM contract and appends the current Builder Code `bc_snyv7frr` ERC-8021 suffix.
- Transaction status is based on the mined receipt status; a missing receipt remains pending, and a reverted receipt is not counted as a GM.
- Personal and global totals, streak, last check-in day, and today's eligibility are read from the contract. localStorage is no longer authoritative.
- Configure `NEXT_PUBLIC_BASEGM_CONTRACT_ADDRESS` only after Base Mainnet deployment and source verification.
- If no valid contract address is configured, the app disables transaction submission and explains why.

## Leaderboard
- Lifetime ranking must be built from indexed `GMRecorded` events.
- The indexer must backfill from the deployment block, use idempotent key `(chainId, contract, txHash, logIndex)`, handle reorgs, and sort by latest `totalUserGMs` descending.
- The frontend supports `NEXT_PUBLIC_BASEGM_LEADERBOARD_API_URL`, returning `{ entries: [{ address, totalGMs }] }`; it validates wallet addresses and decimal totals, sorts by lifetime GM count, and displays the top 10. The endpoint must be backed by a production indexer; the UI reports unavailable if it is not configured.
- Before launch, configure a production indexer and connect its API to the leaderboard UI.

## Verification and release gates
- Foundry suite: 9 tests, including UTC-midnight boundary and global counter consistency.
- Slither is run in CI with `--fail-high`. Its expected warnings for strict equality and block timestamp relate to the deliberate exact UTC-day comparisons; see the security review.
- Frontend CI runs ESLint and a Next.js production build.
- Obtain an independent smart-contract review/audit before relying on production state.
- Use a production-grade Base Mainnet RPC provider for production traffic; the public Base RPC is rate-limited/best-effort.
- Deploy directly to Base Mainnet only after final bytecode, deployer address, gas estimate, and transaction details are reviewed.
- Verify source and compiler metadata on BaseScan after deployment.
- Deployment must be signed by the user's wallet or secure local signer. Never commit private keys or expose them in frontend environment variables.
- No deployment or transaction is submitted without the user's explicit approval of the final details.

## Production indexer implementation

- `GET /api/indexer` is a server endpoint protected by the server-only `CRON_SECRET` bearer token. Supabase `pg_cron` + `pg_net` will invoke it every five minutes; Vercel Cron is not used.
- The indexer reads Base Mainnet JSON-RPC using `BASE_RPC_URL`, waits 20 blocks before indexing, and scans at most 500 blocks per invocation.
- It decodes the `GMRecorded(address,uint256,uint256,uint256,uint256)` event and stores logs idempotently using the database unique key `(chain_id, contract_address, tx_hash, log_index)`.
- Per-wallet lifetime totals are upserted from each event's on-chain `totalUserGMs` value. A checkpoint stores the last scanned block and its hash.
- If the checkpoint block hash changes, the indexer rewinds 64 blocks, removes orphaned event rows, and rebuilds affected wallet totals from the remaining canonical event history.
- `GET /api/leaderboard` returns `{ entries: [{ address, totalGMs }] }` from the server-side database connection. It does not expose the Supabase service-role key.
- Scheduling uses the existing Supabase project: `pg_cron` and `pg_net` are enabled, and the matching bearer token is stored in Supabase Vault as `basegm_cron_secret`. The production cron job is intentionally not active until the PR is merged and the indexer endpoint is live. After merge and Vercel production deployment, activate it with:

```sql
select cron.schedule(
  'basegm-indexer-every-five-minutes',
  '*/5 * * * *',
  $job$
    select net.http_get(
      url := 'https://gm-base-daily-ov39.vercel.app/api/indexer',
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'basegm_cron_secret')
      ),
      timeout_milliseconds := 55000
    );
  $job$
);
```

Check `cron.job` and `net._http_response` after activation. Do not activate before the production route exists and the contract address/deployment block are configured.

### Required Vercel environment variables

Server-only (never prefix these with `NEXT_PUBLIC_`):
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `BASE_RPC_URL` (production Base Mainnet RPC endpoint)
- `BASEGM_CONTRACT_ADDRESS`
- `BASEGM_DEPLOYMENT_BLOCK`
- `CRON_SECRET`

Public:
- `NEXT_PUBLIC_BASEGM_CONTRACT_ADDRESS` (same deployed address)
- `NEXT_PUBLIC_BASEGM_LEADERBOARD_API_URL` (set to `/api/leaderboard` on the production app origin)

The contract address and deployment block remain intentionally unset until the Base Mainnet deployment has been reviewed and approved. No contract deployment or production promotion is performed by adding this indexer code.
