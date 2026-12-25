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

## Frontend integration
- Existing browser-injected EIP-1193 provider and Farcaster Mini App SDK are preserved.
- Base chain ID is checked and switched to 8453 before sending.
- Contract calls use the verified ABI selectors from Foundry:
  - `sayGM()`: `0x25406903`
  - `getUserStats(address)`: `0x4e43603a`
  - `hasCheckedInToday(address)`: `0x3504f52b`
  - `getGlobalStats()`: `0x6b4169c3`
- The GM transaction targets `NEXT_PUBLIC_BASEGM_CONTRACT_ADDRESS`, uses `sayGM()` calldata, and appends the current Builder Code `bc_snyv7frr` ERC-8021 suffix.
- A missing receipt remains pending; only a mined receipt with status `0x1` is treated as successful. A reverted receipt is not counted as a GM.
- Personal and global totals, streak, last check-in day, and today's eligibility are read from contract state. localStorage is not authoritative.
- Configure `NEXT_PUBLIC_BASEGM_CONTRACT_ADDRESS` only after Base Mainnet deployment and source verification.
- If no valid contract address is configured, the app disables transaction submission and explains why.

## Leaderboard
- Lifetime ranking is built from indexed `GMRecorded` events.
- The indexer backfills from the deployment block, uses idempotent event key `(chainId, contract, txHash, logIndex)`, stores canonical block-hash checkpoints, and rebuilds affected wallets after reorg rollback.
- The frontend supports `NEXT_PUBLIC_BASEGM_LEADERBOARD_API_URL`, returning `{ entries: [{ address, totalGMs }] }`; it validates wallet addresses and decimal totals, sorts by lifetime GM count, and displays the top 10.
- The indexer uses a database-backed lease lock so overlapping scheduled invocations cannot race checkpoint or leaderboard updates.

## Verification and release gates
- Foundry suite: 9 tests, including UTC-midnight boundary and global counter consistency.
- Slither is run in CI with `--fail-high`. Its expected warnings for strict equality and block timestamp relate to the deliberate exact UTC-day comparisons; see the security review.
- Frontend CI runs ESLint and a Next.js production build.
- Apply `supabase/migrations/20261225000000_basegm_production_indexer.sql` to the existing Supabase project before enabling the indexer. It creates the version-controlled schema, block-hash history, and atomic lock functions. Existing tables are preserved by `IF NOT EXISTS`.
- The indexer tables remain server-only: RLS is enabled and no `anon` or `authenticated` policies/grants are added. Only the service role is granted access.
- Obtain an independent smart-contract review/audit before relying on production state.
- Use a production-grade Base Mainnet RPC provider for production traffic; the public Base RPC is rate-limited/best-effort.
- Deploy directly to Base Mainnet only after final bytecode, deployer address, gas estimate, and transaction details are reviewed.
- Verify source and compiler metadata on BaseScan after deployment.
- Deployment must be signed by the user's wallet or secure local signer. Never commit private keys or expose them in frontend environment variables.
- No deployment or transaction is submitted without the user's explicit approval of the final details.

## Production indexer implementation
- `GET /api/indexer` is a server endpoint protected by the server-only `CRON_SECRET` bearer token. Supabase `pg_cron` + `pg_net` will invoke it every five minutes; Vercel Cron is not used.
- The indexer reads Base Mainnet JSON-RPC using `BASE_RPC_URL`, waits 20 blocks before indexing, and scans at most 500 blocks per invocation.
- It decodes `GMRecorded(address,uint256,uint256,uint256,uint256)` and stores logs idempotently using the database unique key `(chain_id, contract_address, tx_hash, log_index)`.
- Per-wallet lifetime totals are upserted from each event's on-chain `totalUserGMs` value.
- A checkpoint stores the last scanned block and hash. Additional canonical block hashes are stored every 20 blocks and at each scan boundary. If a checkpoint hash changes, the indexer walks the stored history backwards to find a common ancestor, removes orphaned events and hashes after that ancestor, and rebuilds affected wallet totals. There is no fixed 64-block rollback limit.
- A database lease lock is acquired atomically through `try_acquire_basegm_indexer_lock` and released in `finally`; an overlapping run exits with HTTP 202 rather than racing the checkpoint.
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
