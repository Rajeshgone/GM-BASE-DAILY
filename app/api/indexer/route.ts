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

type Checkpoint = {
  last_scanned_block: number;
  last_scanned_block_hash: string | null;
};
type RpcLog = Record<string, unknown>;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function authOk(request: NextRequest) {
  const secret = requiredEnv("CRON_SECRET");
  const authorization = request.headers.get("authorization");
  const cronHeader = request.headers.get("x-vercel-cron");
  return authorization === `Bearer ${secret}` || cronHeader === "1" && authorization === `Bearer ${secret}`;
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

export async function GET(request: NextRequest) {
  try {
    if (!authOk(request)) return jsonError("Unauthorized.", 401);

    const contract = requiredEnv("BASEGM_CONTRACT_ADDRESS").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(contract)) return jsonError("BASEGM_CONTRACT_ADDRESS is invalid.", 500);
    const deploymentBlock = Number(requiredEnv("BASEGM_DEPLOYMENT_BLOCK"));
    if (!Number.isSafeInteger(deploymentBlock) || deploymentBlock < 0) {
      return jsonError("BASEGM_DEPLOYMENT_BLOCK must be a non-negative integer.", 500);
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

    if (checkpoint >= deploymentBlock && checkpointHash) {
      const actualHash = await getBlockHash(checkpoint);
      if (actualHash !== checkpointHash) {
        const rewindTo = Math.max(deploymentBlock - 1, checkpoint - 64);
        const removed = await supabaseRequest<Array<{ user_address: string }>>(
          `basegm_events?chain_id=eq.${CHAIN_ID}&contract_address=eq.${contract}&block_number=gt.${rewindTo}&select=user_address`,
          { method: "DELETE", headers: { Prefer: "return=representation" } }
        );
        const affected = [...new Set((removed ?? []).map((row) => row.user_address.toLowerCase()))];
        for (const address of affected) await rebuildWallet(address, contract);
        checkpoint = rewindTo;
        checkpointHash = checkpoint >= deploymentBlock ? await getBlockHash(checkpoint) : null;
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

    const endHash = await getBlockHash(toBlock);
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
      rolledBack,
    });
  } catch (error) {
    console.error("BaseGM indexer failed:", error);
    return jsonError(error instanceof Error ? error.message : "Indexer failed.", 500);
  }
}
