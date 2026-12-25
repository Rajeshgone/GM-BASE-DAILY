# BaseGM Base Mainnet deployment

This procedure deploys the existing `BaseGM.sol` contract to Base Mainnet (chain ID **8453**). It does not deploy automatically: a person must run the broadcast command and approve the transaction in the configured signer.

## Preconditions

- Review the exact source at `contracts/src/BaseGM.sol`.
- Run the Foundry tests from `contracts/`: `forge test -vv`.
- Confirm the deployer wallet has enough ETH on Base Mainnet for deployment gas.
- Install Foundry and configure a Base Mainnet RPC endpoint.
- Create/import a Foundry keystore locally. Do not put a private key in this repository, Vercel environment variables, frontend code, or chat.
- Obtain an independent contract review before production use. The existing automated checks are not an audit.

## Configure the local environment

From the repository's `contracts/` directory, set a Base Mainnet RPC URL and the public address corresponding to the Foundry keystore account:

```sh
export BASE_RPC_URL="https://YOUR_BASE_MAINNET_RPC"
export EXPECTED_DEPLOYER="0xYOUR_DEPLOYER_ADDRESS"
```

Use a trusted Base Mainnet RPC provider. Avoid relying on the public shared RPC for production deployment.

## Re-run tests

```sh
forge test -vv
```

## Simulate first (no broadcast)

```sh
forge script script/DeployBaseGM.s.sol:DeployBaseGM \
  --rpc-url "$BASE_RPC_URL" \
  --chain 8453 \
  --account basegm-deployer \
  --sender "$EXPECTED_DEPLOYER"
```

Replace `basegm-deployer` with the name of the keystore account you created. The script reads Foundry's active caller context after `startBroadcast()` and requires both the broadcast sender and transaction origin to match `EXPECTED_DEPLOYER`. Confirm the simulated sender and deployment details before proceeding.

## Broadcast (spends Base ETH)

Only after independently reviewing the simulation and explicitly deciding to deploy, run:

```sh
forge script script/DeployBaseGM.s.sol:DeployBaseGM \
  --rpc-url "$BASE_RPC_URL" \
  --chain 8453 \
  --account basegm-deployer \
  --sender "$EXPECTED_DEPLOYER" \
  --broadcast
```

Foundry prompts to unlock the local keystore as needed. This command broadcasts a real Base Mainnet transaction and spends gas. Do not run it until the deployer, chain, simulation, and gas estimate are confirmed.

## After deployment

1. Record the contract address, deployment transaction hash, and deployment block from the Foundry broadcast output.
2. Verify the deployed source on BaseScan using Solidity **0.8.24**, optimizer enabled, **200** optimizer runs, and the exact source.
3. Confirm the deployed address and bytecode on Base Mainnet.
4. Only then set these Vercel Production variables to the verified deployment:
   - `BASEGM_CONTRACT_ADDRESS`
   - `BASEGM_DEPLOYMENT_BLOCK`
   - `NEXT_PUBLIC_BASEGM_CONTRACT_ADDRESS`
5. Test a GM transaction and verify the event/indexer before enabling the scheduled indexer.

Do not activate the cron job until the production endpoint, contract address, deployment block, RPC, and secrets have all been verified.
