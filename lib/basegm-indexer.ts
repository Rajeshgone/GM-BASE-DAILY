const CHAIN_ID = 8453;
const EVENT_SIGNATURE = "GMRecorded(address,uint256,uint256,uint256,uint256)";
const MASK_64 = (1n << 64n) - 1n;
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const RC = [
  0x0000000000000001n,0x0000000000008082n,0x800000000000808an,0x8000000080008000n,
  0x000000000000808bn,0x0000000080000001n,0x8000000080008081n,0x8000000000008009n,
  0x000000000000008an,0x0000000000000088n,0x0000000080008009n,0x000000008000000an,
  0x000000008000808bn,0x800000000000008bn,0x8000000000008089n,0x8000000000008003n,
  0x8000000000008002n,0x8000000000000080n,0x000000000000800an,0x800000008000000an,
  0x8000000080008081n,0x8000000000008080n,0x0000000080000001n,0x8000000080008008n,
];
const rotl = (x: bigint, n: number) => n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK_64;

function keccak256(input: string): string {
  const bytes = Array.from(new TextEncoder().encode(input));
  bytes.push(0x01);
  while (bytes.length % 136 !== 135) bytes.push(0);
  bytes.push(0x80);
  const state = Array<bigint>(25).fill(0n);
  for (let offset = 0; offset < bytes.length; offset += 136) {
    for (let i = 0; i < 136; i += 1) {
      state[Math.floor(i / 8)] ^= BigInt(bytes[offset + i]) << BigInt((i % 8) * 8);
    }
    for (const round of RC) {
      const c = Array<bigint>(5);
      const d = Array<bigint>(5);
      for (let x = 0; x < 5; x += 1) c[x] = state[x] ^ state[x+5] ^ state[x+10] ^ state[x+15] ^ state[x+20];
      for (let x = 0; x < 5; x += 1) d[x] = c[(x+4)%5] ^ rotl(c[(x+1)%5], 1);
      for (let y = 0; y < 5; y += 1) for (let x = 0; x < 5; x += 1) state[x+5*y] ^= d[x];
      const b = Array<bigint>(25).fill(0n);
      for (let y = 0; y < 5; y += 1) for (let x = 0; x < 5; x += 1) {
        const i = x + 5*y;
        const nx = y;
        const ny = (2*x + 3*y) % 5;
        b[nx + 5*ny] = rotl(state[i], ROT[i]);
      }
      for (let y = 0; y < 5; y += 1) for (let x = 0; x < 5; x += 1) {
        state[x+5*y] = b[x+5*y] ^ ((~b[(x+1)%5+5*y]) & b[(x+2)%5+5*y]);
      }
      state[0] ^= round;
    }
  }
  const output: number[] = [];
  for (let i = 0; i < 32; i += 1) output.push(Number((state[Math.floor(i/8)] >> BigInt((i%8)*8)) & 0xffn));
  return "0x" + output.map((v) => v.toString(16).padStart(2, "0")).join("");
}

export const GM_RECORDED_TOPIC = keccak256(EVENT_SIGNATURE);

export type DecodedGMEvent = {
  chain_id: number;
  contract_address: string;
  tx_hash: string;
  log_index: number;
  block_number: number;
  block_hash: string;
  transaction_index: number;
  user_address: string;
  utc_day: string;
  current_streak: string;
  total_user_gms: string;
  global_total_gms: string;
};

function quantity(value: string): number {
  const parsed = Number(BigInt(value));
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error("RPC returned an unsafe block or log index.");
  return parsed;
}

function dataWord(data: string, index: number): string {
  const clean = data.startsWith("0x") ? data.slice(2) : data;
  const word = clean.slice(index * 64, (index + 1) * 64);
  if (word.length !== 64) throw new Error("GMRecorded log data is incomplete.");
  return BigInt("0x" + word).toString();
}

export function decodeGMLog(log: Record<string, unknown>, contract: string): DecodedGMEvent {
  const topics = log.topics as string[];
  if (!Array.isArray(topics) || topics.length !== 3 || topics[0].toLowerCase() !== GM_RECORDED_TOPIC.toLowerCase()) {
    throw new Error("Unexpected GMRecorded log topics.");
  }
  const user = "0x" + topics[1].slice(-40).toLowerCase();
  return {
    chain_id: CHAIN_ID,
    contract_address: contract.toLowerCase(),
    tx_hash: String(log.transactionHash).toLowerCase(),
    log_index: quantity(String(log.logIndex)),
    block_number: quantity(String(log.blockNumber)),
    block_hash: String(log.blockHash).toLowerCase(),
    transaction_index: quantity(String(log.transactionIndex)),
    user_address: user,
    utc_day: BigInt(topics[2]).toString(),
    current_streak: dataWord(String(log.data), 0),
    total_user_gms: dataWord(String(log.data), 1),
    global_total_gms: dataWord(String(log.data), 2),
  };
}

export function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing server environment variable: ${name}`);
  return value;
}

export async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch(requiredEnv("BASE_RPC_URL"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
  });

  const responseText = await response.text();

  if (!response.ok) {
    throw new Error(
      `Base RPC HTTP ${response.status} for ${method}: ${responseText.slice(0, 500)}`
    );
  }

  const body = JSON.parse(responseText) as {
    result?: T;
    error?: { message?: string };
  };

  if (body.error) {
    throw new Error(`Base RPC error for ${method}: ${body.error.message ?? "unknown error"}`);
  }

  if (body.result === undefined) {
    throw new Error(`Base RPC response missing result for ${method}.`);
  }

  return body.result;
}

export function supabaseUrl(path: string): string {
  const base = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
  return `${base}/rest/v1/${path}`;
}

export async function supabaseRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  const response = await fetch(supabaseUrl(path), {
    ...init,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Supabase REST HTTP ${response.status}: ${body.slice(0, 500)}`);
  return (body ? JSON.parse(body) : null) as T;
}
