# BaseGM on-chain contract integration

## Confirmed product rules
- Production deployment target: **Base Mainnet (chain ID 8453)**.
- One successful check-in per wallet per UTC calendar day.
- Users submit transactions and pay their own Base gas.
- Consecutive UTC-day check-ins increment streaks; a missed day resets the streak to 1 on the next check-in.
- Leaderboard ranking is lifetime successful GM count, descending.
- Contract emits GMRecorded for off-chain indexing. It does not attempt an on-chain enumerable leaderboard.

## Current application findings
- Existing app is Next.js 16 / React 19 with a browser-injected EIP-1193 provider and Farcaster Mini App SDK.
- Existing sayGm sends a zero-value wallet self-transaction with ERC-8021 attribution.
- Existing counters/check-in status are localStorage-only.
- Current Builder Code in app/page.tsx is bc_snyv7frr. README still mentions older bc_mlswv7u2; preserve the current app value and reconcile documentation.
- Existing package has no viem/wagmi dependency.

## Mainnet integration work
1. Add viem (or a tested EIP-1193 ABI encoder) for contract reads/writes; preserve current wallet-provider discovery and Base chain switching.
2. Replace wallet-to-self transaction in sayGm with BaseGM.sayGM() contract write, targeting chain ID 8453 only.
3. Confirm ERC-8021 suffix is encoded according to current Base attribution guidance for contract calls; do not assume the current self-transfer calldata can be reused unchanged.
4. After receipt status is successful, refresh getUserStats(address), hasCheckedInToday(address), and getGlobalStats().
5. Remove localStorage as the source of truth for count and daily eligibility. It may remain a non-authoritative cache.
6. Build leaderboard from indexed GMRecorded logs, ordered by totalUserGMs descending. Add deployment-block backfill and unique key (chainId, contract, txHash, logIndex).
7. Add pending/success/reverted transaction states and Basescan transaction link.

## Mainnet release gates (no testnet deployment)
- Run Foundry unit tests locally against the in-memory EVM; add boundary tests around UTC midnight, same-day duplicate attempts, and counter behavior.
- Run static analysis and independent contract review before deploying funds or relying on production state.
- Use a production-grade Base Mainnet RPC provider; Base's public RPC is rate-limited and best-effort, not intended for production traffic.
- Deploy directly to Base Mainnet only after the final bytecode, constructor args, deployer address, estimated gas, and deployment transaction are reviewed.
- Verify source code and compiler/deployment metadata on BaseScan immediately after deployment.
- Deployment must be signed by the user's wallet or secure local signer. Never commit private keys, seed phrases, or expose them in NEXT_PUBLIC variables.
- Do not deploy or submit a transaction without the user's explicit approval of the final transaction details.
- No token, NFT, rewards, owner controls, proxy, or upgradeability are included.
