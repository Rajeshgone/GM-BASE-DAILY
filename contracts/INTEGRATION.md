# BaseGM on-chain contract integration

## Confirmed product rules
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

## Integration work after contract review
1. Add viem (or a tested EIP-1193 ABI encoder) for contract reads/writes; preserve current wallet-provider discovery and Base chain switching.
2. Replace wallet-to-self transaction in sayGm with BaseGM.sayGM() contract write.
3. Confirm ERC-8021 suffix is encoded according to current Base attribution guidance for contract calls; do not assume the current self-transfer calldata can be reused unchanged.
4. After receipt status is successful, refresh getUserStats(address), hasCheckedInToday(address), and getGlobalStats().
5. Remove localStorage as the source of truth for count and daily eligibility. It may remain a non-authoritative cache.
6. Build leaderboard from indexed GMRecorded logs, ordered by totalUserGMs descending. Add deployment-block backfill and unique key (chainId, contract, txHash, logIndex).
7. Add pending/success/reverted transaction states and Basescan transaction link.

## Security and release gates
- This branch contains an initial contract implementation, not an audited production release.
- Run Foundry tests and static analysis; add boundary tests around UTC midnight and counter behavior.
- Deploy to Base Sepolia and test with multiple wallets before considering Base Mainnet.
- Verify source code and constructor/deployment metadata on BaseScan.
- Mainnet deployment requires explicit owner approval and a secure signer; never commit keys or expose them in NEXT_PUBLIC variables.
- No token, NFT, rewards, owner controls, proxy, or upgradeability are included.
