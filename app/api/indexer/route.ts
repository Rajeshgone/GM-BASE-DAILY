import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  decodeGMLog,
  GM_RECORDED_TOPIC,
  requiredEnv,
  rpc,
  supabaseRequest,
} from "@/lib/basegm-indexer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CHAIN_ID = 8453;
const CONFIRMATION_DEPTH = 20;
const MAX_BLOCK_RANGE = 500;
const HASH_CHECKPOINT_INTERVAL = 20;

type Checkpoint = {
  last_scanned_block: number;
  last_scanned_block_hash: string | null;
};
type StoredBlockHash = { block_number: number; block_hash: string };
type RpcLog = Record<string, unknown>;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function authOk(request: NextRequest) {
  const secret = requiredEnv("CRON_SECRET");
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

async function getBlockHash(blockNumber: number): Promise<string> {
  const block = await rpc<{ hash: string } | null>("eth_getBlockByNumber", [
    `0x${blockNumber.toString(16)}`, false,
  ]);
  if (!block?.hash) throw new Error(`Unable to read Base block ${blockNumber}.`);
  return block.hash.toLowerCase();
}

async function rebuildWallet(address: string, contract: string) {
  const rows = await supabaseRequest<Array<{ total_user_gms: string; block_number: number }>>(
    `basegm_events?select=total_user_gms,block_number&chain_id=eq.${CHAIN_ID}&contract_address=eq.${contract}&user_address=eq.${address}&order=block_number.desc,transaction_index.desc,log_index.desc&limit=1`
  );
  if (rows.length === 0) {
    await supabaseRequest(
      `basegm_leaderboard?wallet_address=eq.${address}`,
      { method: "DELETE" }
    );
    return;
  }
  await supabaseRequest("basegm_leaderboard?on_conflict=wallet_address", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      wallet_address: address,
      total_gms: rows[0].total_user_gms,
      last_gm_block: rows[0].block_number,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function acquireLock(contract: string, token: string): Promise<boolean> {
  return supabaseRequest<boolean>("rpc/try_acquire_basegm_indexer_lock", {
    method: "POST",
    body: JSON.stringify({
      p_chain_id: CHAIN_ID,
      p_contract_address: contract,
      p_lock_token: token,
      p_lease_seconds: 120,
    }),
  });
}

async function releaseLock(contract: string, token: string) {
  await supabaseRequest("rpc/release_basegm_indexer_lock", {
    method: "POST",
    body: JSON.stringify({
      p_chain_id: CHAIN_ID,
      p_contract_address: contract,
      p_lock_token: token,
    }),
  });
}

async function findCommonAncestor(
  contract: string,
  deploymentBlock: number,
  checkpoint: number,
  checkpointHash: string | null,
): Promise<{ block: number; hash: string | null }> {
  if (checkpoint < deploymentBlock) return { block: deploymentBlock - 1, hash: null };

  if (checkpointHash && await getBlockHash(checkpoint) === checkpointHash) {
    return { block: checkpoint, hash: checkpointHash };
  }

  let cursor = checkpoint + 1;
  while (cursor > deploymentBlock) {
    const rows = await supabaseRequest<StoredBlockHash[]>(
      `basegm_indexer_block_hashes?select=block_number,block_hash&chain_id=eq.${CHAIN_ID}&contract_address=eq.${contract}&block_number=lt.${cursor}&order=block_number.desc&limit=500`
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      if (await getBlockHash(row.block_number) === row.block_hash.toLowerCase()) {
        return { block: row.block_number, hash: row.block_hash.toLowerCase() };
      }
    }
    cursor = rows[rows.length - 1].block_number;
  }
  return { block: deploymentBlock - 1, hash: null };
}

export async function GET(request: NextRequest) {
  let contract = "";
  let lockToken = "";
  let lockAcquired = false;

  try {
    if (!authOk(request)) return jsonError("Unauthorized.", 401);

    // Fail closed if BASE_RPC_URL points to a chain other than Base Mainnet.
    const chainIdHex = await rpc<string>("eth_chainId", []);
    if (BigInt(chainIdHex) !== BigInt(CHAIN_ID)) {
      console.error("BaseGM indexer refused an RPC endpoint with an unexpected chain ID.");
      return jsonError("Configured RPC endpoint is not connected to Base Mainnet (chain ID 8453).", 503);
    }

    contract = requiredEnv("BASEGM_CONTRACT_ADDRESS").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(contract)) return jsonError("BASEGM_CONTRACT_ADDRESS is invalid.", 500);
    const deploymentBlock = Number(requiredEnv("BASEGM_DEPLOYMENT_BLOCK"));
    if (!Number.isSafeInteger(deploymentBlock) || deploymentBlock < 0) {
      return jsonError("BASEGM_DEPLOYMENT_BLOCK must be a non-negative integer.", 500);
    }

    lockToken = randomUUID();
    lockAcquired = await acquireLock(contract, lockToken);
    if (!lockAcquired) {
      return NextResponse.json(
        { ok: true, skipped: true, reason: "Another indexer run holds the lock." },
        { status: 202, headers: { "Retry-After": "30" } }
      );
    }

    const latestHex = await rpc<string>("eth_blockNumber", []);
    const latest = Number(BigInt(latestHex));
    const safeHead = latest - CONFIRMATION_DEPTH;
    if (safeHead < deploymentBlock) {
      return NextResponse.json({ ok: true, message: "Waiting for Base confirmations.", latest, safeHead, indexedThrough: null });
    }

    const checkpointRows = await supabaseRequest<Checkpoint[]>(
      `basegm_indexer_checkpoints?select=last_scanned_block,last_scanned_block_hash&chain_id=eq.${CHAIN_ID}&contract_address=eq.${contract}&limit=1`
    );
    let checkpoint = checkpointRows[0]?.last_scanned_block ?? deploymentBlock - 1;
    let checkpointHash = checkpointRows[0]?.last_scanned_block_hash ?? null;
    let rolledBack = false;

    if (checkpoint >= deploymentBlock) {
      const ancestor = await findCommonAncestor(contract, deploymentBlock, checkpoint, checkpointHash);
      if (ancestor.block < checkpoint) {
        const removed = await supabaseRequest<Array<{ user_address: string }>>(
          `basegm_events?chain_id=eq.${CHAIN_ID}&contract_address=eq.${contract}&block_number=gt.${ancestor.block}&select=user_address`,
          { method: "DELETE", headers: { Prefer: "return=representation" } }
        );
        const affected = [...new Set((removed ?? []).map((row) => row.user_address.toLowerCase()))];
        await supabaseRequest(
          `basegm_indexer_block_hashes?chain_id=eq.${CHAIN_ID}&contract_address=eq.${contract}&block_number=gt.${ancestor.block}`,
          { method: "DELETE" }
        );
        for (const address of affected) await rebuildWallet(address, contract);
        checkpoint = ancestor.block;
        checkpointHash = ancestor.hash;
        rolledBack = true;
      }
    }

    const fromBlock = Math.max(deploymentBlock, checkpoint + 1);
    if (fromBlock > safeHead) {
      return NextResponse.json({ ok: true, indexedThrough: checkpoint, safeHead, rolledBack, events: 0 });
    }

    const toBlock = Math.min(safeHead, fromBlock + MAX_BLOCK_RANGE - 1);
    const logs = await rpc<RpcLog[]>("eth_getLogs", [{
      address: contract,
      fromBlock: `0x${fromBlock.toString(16)}`,
      toBlock: `0x${toBlock.toString(16)}`,
      topics: [GM_RECORDED_TOPIC],
    }]);
    logs.sort((a, b) => Number(BigInt(String(a.blockNumber)) - BigInt(String(b.blockNumber)))
      || Number(BigInt(String(a.transactionIndex)) - BigInt(String(b.transactionIndex)))
      || Number(BigInt(String(a.logIndex)) - BigInt(String(b.logIndex))));

    const decoded = logs.map((log) => decodeGMLog(log, contract));
    for (const event of decoded) {
      await supabaseRequest("basegm_events?on_conflict=chain_id,contract_address,tx_hash,log_index", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(event),
      });
      await supabaseRequest("basegm_leaderboard?on_conflict=wallet_address", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          wallet_address: event.user_address,
          total_gms: event.total_user_gms,
          last_gm_block: event.block_number,
          updated_at: new Date().toISOString(),
        }),
      });
    }

    // Persist periodic canonical block hashes so even a deep reorg can walk
    // backwards to a known common ancestor instead of assuming a fixed depth.
    const hashBlocks = new Set<number>();
    for (let block = fromBlock; block <= toBlock; block += HASH_CHECKPOINT_INTERVAL) hashBlocks.add(block);
    hashBlocks.add(toBlock);
    const blockHashRows: StoredBlockHash[] = [];
    for (const blockNumber of hashBlocks) {
      blockHashRows.push({ block_number: blockNumber, block_hash: await getBlockHash(blockNumber) });
    }
    await supabaseRequest(
      "basegm_indexer_block_hashes?on_conflict=chain_id,contract_address,block_number",
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(blockHashRows.map((row) => ({
          chain_id: CHAIN_ID,
          contract_address: contract,
          ...row,
        }))),
      }
    );

    const endHash = blockHashRows.find((row) => row.block_number === toBlock)?.block_hash
      ?? await getBlockHash(toBlock);
    await supabaseRequest("basegm_indexer_checkpoints?on_conflict=chain_id,contract_address", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        chain_id: CHAIN_ID,
        contract_address: contract,
        last_scanned_block: toBlock,
        last_scanned_block_hash: endHash,
        updated_at: new Date().toISOString(),
      }),
    });

    return NextResponse.json({
      ok: true,
      fromBlock,
      indexedThrough: toBlock,
      safeHead,
      events: decoded.length,
      hashCheckpoints: blockHashRows.length,
      rolledBack,
    });
  } catch (error) {
    console.error("BaseGM indexer failed:", error);
    // Keep provider URLs, database responses, and configuration details out of public responses.
    return jsonError("Indexer temporarily unavailable. Check server logs for details.", 500);
  } finally {
    if (lockAcquired && contract && lockToken) {
      try {
        await releaseLock(contract, lockToken);
      } catch (error) {
        console.error("BaseGM indexer lock release failed:", error);
      }
    }
  }
}
