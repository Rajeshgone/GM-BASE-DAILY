"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { sdk } from "@farcaster/miniapp-sdk";

type EthereumProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

const BASE_CHAIN_ID = "0x2105";
const BUILDER_CODE = "bc_snyv7frr";
const ERC_8021_MARKER = "80218021802180218021802180218021";
const CONTRACT_ADDRESS = process.env.NEXT_PUBLIC_BASEGM_CONTRACT_ADDRESS?.trim() ?? "";
const IS_CONFIGURED = /^0x[a-fA-F0-9]{40}$/.test(CONTRACT_ADDRESS);
const LEADERBOARD_API_URL = process.env.NEXT_PUBLIC_BASEGM_LEADERBOARD_API_URL?.trim() ?? "";
const SELECTORS = {
  sayGM: "0x25406903",
  getUserStats: "0x4e43603a",
  hasCheckedInToday: "0x3504f52b",
  getGlobalStats: "0x6b4169c3",
} as const;

type AppStatus = "idle" | "connecting" | "ready" | "confirming" | "pending" | "success" | "error";
type LeaderboardEntry = { address: string; totalGMs: string };
type LeaderboardPayloadEntry = { address: string; totalGMs: string | number };
type ChainStats = {
  totalGMs: string;
  streak: string;
  lastGMDay: string;
  checkedInToday: boolean;
  uniqueUsers: string;
  globalGMs: string;
};

const EMPTY_STATS: ChainStats = {
  totalGMs: "—",
  streak: "—",
  lastGMDay: "—",
  checkedInToday: false,
  uniqueUsers: "—",
  globalGMs: "—",
};

function attributionSuffix(code: string) {
  const bytes = new TextEncoder().encode(code);
  const codeHex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  // ERC-8021 schema 0: comma-separated codes, one-byte code length, schema ID, marker.
  return `0x${codeHex}${bytes.length.toString(16).padStart(2, "0")}00${ERC_8021_MARKER}`;
}

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function wordAt(data: string, index: number): bigint {
  const clean = data.startsWith("0x") ? data.slice(2) : data;
  const start = index * 64;
  const word = clean.slice(start, start + 64);
  if (word.length !== 64) throw new Error("The contract returned an incomplete response.");
  return BigInt(`0x${word}`);
}

function encodeAddressCall(selector: string, address: string) {
  return `${selector}${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
}

function formatDay(day: string) {
  if (day === "0" || day === "—") return "—";
  return new Date(Number(day) * 86_400_000).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function errorMessage(error: unknown) {
  const candidate = error as { shortMessage?: string; message?: string; code?: number };
  if (candidate?.code === 4001) return "Transaction cancelled in your wallet.";
  return candidate?.shortMessage || candidate?.message || "Something went wrong. Please try again.";
}

export default function Home() {
  const [address, setAddress] = useState("");
  const [status, setStatus] = useState<AppStatus>("idle");
  const [message, setMessage] = useState(
    IS_CONFIGURED ? "Connect your wallet to check your onchain status." : "The BaseGM contract address will be configured after Mainnet deployment."
  );
  const [txHash, setTxHash] = useState("");
  const [stats, setStats] = useState<ChainStats>(EMPTY_STATS);
  const [refreshing, setRefreshing] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardStatus, setLeaderboardStatus] = useState<"disabled" | "loading" | "ready" | "error">("disabled");

  const providerLabel = useMemo(() => {
    if (!address) return "";
    return shortAddress(address);
  }, [address]);

  const getProvider = useCallback(async (): Promise<EthereumProvider> => {
    if (window.ethereum) return window.ethereum;
    const isMiniApp = new URLSearchParams(window.location.search).get("miniApp") === "true";
    if (isMiniApp) {
      const miniAppProvider = await sdk.wallet.getEthereumProvider();
      if (miniAppProvider) return miniAppProvider as EthereumProvider;
    }
    throw new Error("Open BaseGM in Farcaster or install Coinbase Wallet, MetaMask, or Rabby.");
  }, []);

  const ensureBase = useCallback(async (provider: EthereumProvider) => {
    const chainId = await provider.request({ method: "eth_chainId" }) as string;
    if (chainId.toLowerCase() === BASE_CHAIN_ID) return;
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: BASE_CHAIN_ID }],
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 4902) throw error;
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: BASE_CHAIN_ID,
          chainName: "Base",
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: ["https://mainnet.base.org"],
          blockExplorerUrls: ["https://basescan.org"],
        }],
      });
    }
    const verifiedChain = await provider.request({ method: "eth_chainId" }) as string;
    if (verifiedChain.toLowerCase() !== BASE_CHAIN_ID) {
      throw new Error("Please switch your wallet to Base Mainnet before continuing.");
    }
  }, []);

  const refreshStats = useCallback(async (walletAddress: string, walletProvider?: EthereumProvider) => {
    if (!IS_CONFIGURED) {
      setStats(EMPTY_STATS);
      return;
    }
    const provider = walletProvider ?? await getProvider();
    setRefreshing(true);
    try {
      const [userResult, checkedResult, globalResult] = await Promise.all([
        provider.request({
          method: "eth_call",
          params: [{ to: CONTRACT_ADDRESS, data: encodeAddressCall(SELECTORS.getUserStats, walletAddress) }, "latest"],
        }) as Promise<string>,
        provider.request({
          method: "eth_call",
          params: [{ to: CONTRACT_ADDRESS, data: encodeAddressCall(SELECTORS.hasCheckedInToday, walletAddress) }, "latest"],
        }) as Promise<string>,
        provider.request({
          method: "eth_call",
          params: [{ to: CONTRACT_ADDRESS, data: SELECTORS.getGlobalStats }, "latest"],
        }) as Promise<string>,
      ]);
      const checked = wordAt(checkedResult, 0) !== 0n;
      setStats({
        totalGMs: wordAt(userResult, 0).toString(),
        streak: wordAt(userResult, 1).toString(),
        lastGMDay: wordAt(userResult, 2).toString(),
        checkedInToday: checked,
        uniqueUsers: wordAt(globalResult, 0).toString(),
        globalGMs: wordAt(globalResult, 1).toString(),
      });
    } finally {
      setRefreshing(false);
    }
  }, [getProvider]);

  useEffect(() => {
    const isMiniApp = new URLSearchParams(window.location.search).get("miniApp") === "true";
    if (isMiniApp) {
      sdk.actions.ready().catch(() => {
        // Keep the web experience usable outside Farcaster.
      });
    }
  }, []);

  useEffect(() => {
    if (!address || !IS_CONFIGURED) return;
    getProvider()
      .then((provider) => refreshStats(address, provider))
      .catch((error) => setMessage(errorMessage(error)));
  }, [address, getProvider, refreshStats]);

  useEffect(() => {
    let provider: EthereumProvider | undefined;
    const handleAccounts = (...args: unknown[]) => {
      const accounts = args[0] as string[];
      setAddress(accounts?.[0] ?? "");
      setStats(EMPTY_STATS);
      setTxHash("");
      setStatus("ready");
    };
    const handleChain = () => {
      setStats(EMPTY_STATS);
      setMessage("Wallet network changed. Reconnect on Base Mainnet.");
      setStatus("idle");
    };
    getProvider().then((found) => {
      provider = found;
      provider.on?.("accountsChanged", handleAccounts);
      provider.on?.("chainChanged", handleChain);
    }).catch(() => undefined);
    return () => {
      provider?.removeListener?.("accountsChanged", handleAccounts);
      provider?.removeListener?.("chainChanged", handleChain);
    };
  }, [getProvider]);

  useEffect(() => {
    if (!IS_CONFIGURED || !LEADERBOARD_API_URL) {
      setLeaderboardStatus("disabled");
      return;
    }
    let cancelled = false;
    setLeaderboardStatus("loading");
    fetch(LEADERBOARD_API_URL, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Leaderboard service returned HTTP ${response.status}.`);
        return response.json() as Promise<{ entries?: unknown }>;
      })
      .then((payload) => {
        if (!Array.isArray(payload.entries)) throw new Error("Leaderboard response must contain an entries array.");
        const entries = payload.entries.filter((item): item is LeaderboardPayloadEntry => {
          if (!item || typeof item !== "object") return false;
          const candidate = item as { address?: unknown; totalGMs?: unknown };
          return typeof candidate.address === "string"
            && /^0x[a-fA-F0-9]{40}$/.test(candidate.address)
            && (typeof candidate.totalGMs === "string" || typeof candidate.totalGMs === "number")
            && /^\d+$/.test(String(candidate.totalGMs));
        }).map((entry) => ({ address: entry.address, totalGMs: String(entry.totalGMs) }));
        entries.sort((a, b) => {
          const left = BigInt(a.totalGMs);
          const right = BigInt(b.totalGMs);
          return left === right ? 0 : left > right ? -1 : 1;
        });
        if (!cancelled) {
          setLeaderboard(entries.slice(0, 10));
          setLeaderboardStatus("ready");
        }
      })
      .catch(() => {
        if (!cancelled) setLeaderboardStatus("error");
      });
    return () => { cancelled = true; };
  }, []);

  async function connectWallet() {
    if (!IS_CONFIGURED) {
      setStatus("error");
      setMessage("The contract has not been deployed/configured yet. No transaction will be sent.");
      return;
    }
    setStatus("connecting");
    setMessage("Opening your wallet…");
    try {
      const provider = await getProvider();
      await ensureBase(provider);
      const accounts = await provider.request({ method: "eth_requestAccounts" }) as string[];
      if (!accounts[0] || !/^0x[a-fA-F0-9]{40}$/.test(accounts[0])) {
        throw new Error("No valid wallet account was selected.");
      }
      setAddress(accounts[0]);
      setStatus("ready");
      setMessage("Connected to Base Mainnet. Loading your onchain stats…");
      await refreshStats(accounts[0], provider);
      setMessage("Connected. Your check-in status is read directly from the BaseGM contract.");
    } catch (error) {
      setStatus("error");
      setMessage(errorMessage(error));
    }
  }

  async function sayGm() {
    if (!address) return connectWallet();
    if (!IS_CONFIGURED || stats.checkedInToday || status === "pending") return;
    setStatus("confirming");
    setMessage("Review the BaseGM contract call in your wallet. You pay the Base network gas.");
    setTxHash("");
    try {
      const provider = await getProvider();
      await ensureBase(provider);
      const currentAccounts = await provider.request({ method: "eth_accounts" }) as string[];
      if (!currentAccounts.some((account) => account.toLowerCase() === address.toLowerCase())) {
        throw new Error("The connected wallet account changed. Reconnect before submitting.");
      }
      const calldata = `${SELECTORS.sayGM}${attributionSuffix(BUILDER_CODE).slice(2)}`;
      const hash = await provider.request({
        method: "eth_sendTransaction",
        params: [{
          from: address,
          to: CONTRACT_ADDRESS,
          value: "0x0",
          data: calldata,
        }],
      }) as string;
      if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) throw new Error("Wallet returned an invalid transaction hash.");
      setTxHash(hash);
      setStatus("pending");
      setMessage("Transaction submitted. Waiting for Base Mainnet confirmation…");

      let receipt: { status?: string } | null = null;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        receipt = await provider.request({
          method: "eth_getTransactionReceipt",
          params: [hash],
        }) as { status?: string } | null;
        if (receipt) break;
      }

      if (!receipt) {
        setMessage("Still pending. Your transaction may confirm shortly; check the Basescan link before retrying.");
        setStatus("pending");
        return;
      }
      if (receipt.status?.toLowerCase() !== "0x1") {
        await refreshStats(address, provider);
        throw new Error("The transaction reverted on Base. Your daily GM was not recorded.");
      }

      await refreshStats(address, provider);
      setStatus("success");
      setMessage("GM confirmed on Base. Your onchain stats are up to date. See you tomorrow!");
    } catch (error) {
      setStatus("error");
      setMessage(errorMessage(error));
    }
  }

  async function checkPendingReceipt() {
    if (!txHash || !address) return;
    try {
      const provider = await getProvider();
      const receipt = await provider.request({
        method: "eth_getTransactionReceipt",
        params: [txHash],
      }) as { status?: string } | null;
      if (!receipt) {
        setMessage("Still pending on Base. Check the transaction link again shortly.");
        return;
      }
      if (receipt.status?.toLowerCase() !== "0x1") {
        await refreshStats(address, provider);
        setStatus("error");
        setMessage("The transaction reverted on Base. Your daily GM was not recorded.");
        return;
      }
      await refreshStats(address, provider);
      setStatus("success");
      setMessage("GM confirmed on Base. Your onchain stats are up to date.");
    } catch (error) {
      setMessage(errorMessage(error));
    }
  }

  const busy = ["connecting", "confirming", "pending"].includes(status);
  const checkedIn = stats.checkedInToday;
  const buttonLabel = !IS_CONFIGURED
    ? "Contract not deployed"
    : status === "connecting" ? "Connecting…"
    : status === "confirming" ? "Confirm in wallet"
    : status === "pending" ? "Waiting for Base"
    : checkedIn ? "GM recorded for today"
    : address ? "Say GM on Base" : "Connect wallet";

  return (
    <main className="app-shell">
      <div className="orb orb-one" /><div className="orb orb-two" />
      <header className="topbar">
        <a className="brand" href="#top" aria-label="BaseGM home"><span className="brand-mark">GM</span><span>BaseGM</span></a>
        <span className="network-pill"><i /> Base Mainnet · 8453</span>
      </header>

      <section className="hero" id="top">
        <div className="eyebrow"><span>☀</span> Your daily onchain hello</div>
        <h1>Say GM.<br /><em>Make it onchain.</em></h1>
        <p className="hero-copy">A tiny daily ritual on Base. One check-in per wallet per UTC day, recorded by the BaseGM smart contract. You pay your own network gas.</p>

        <div className="gm-card">
          <div className="sun-wrap" aria-hidden="true"><div className="sun">☀</div></div>
          <div className="card-heading">
            <span className="label">TODAY’S CHECK-IN</span>
            <h2>{checkedIn ? "GM, legend!" : "Ready to say GM?"}</h2>
          </div>
          {address ? <div className="wallet-row"><span className="wallet-dot" /><span>Connected</span><strong>{providerLabel}</strong></div> : null}
          <button className="gm-button" onClick={address ? sayGm : connectWallet} disabled={busy || checkedIn || !IS_CONFIGURED}>
            {busy ? <span className="spinner" /> : <span>{checkedIn ? "✓" : address ? "☀" : "↗"}</span>}
            {buttonLabel}
          </button>
          <p className={`status ${status === "error" ? "is-error" : ""}`} aria-live="polite">{message}</p>
          {txHash ? <a className="tx-link" href={`https://basescan.org/tx/${txHash}`} target="_blank" rel="noreferrer">View transaction on Basescan ↗</a> : null}
          {status === "pending" && txHash ? <button className="check-tx-button" onClick={checkPendingReceipt}>Check confirmation</button> : null}
          <div className="stats-row">
            <div><strong>{stats.totalGMs}</strong><span>Your lifetime GMs</span></div>
            <div><strong>{stats.streak}</strong><span>Current streak</span></div>
            <div><strong>{stats.globalGMs}</strong><span>Total GMs</span></div>
          </div>
          {address ? <div className="last-checkin">Last check-in (UTC): <strong>{formatDay(stats.lastGMDay)}</strong>{refreshing ? " · Updating…" : ""}</div> : null}
        </div>
        <p className="trust-note"><span>✓</span> Contract-enforced daily limit &nbsp;·&nbsp; No token approvals &nbsp;·&nbsp; You pay gas</p>
      </section>

      <section className="leaderboard-note" aria-label="Leaderboard status">
        <div><span className="label">LIFETIME LEADERBOARD</span><h2>Ranked by total onchain GMs</h2></div>
        {!IS_CONFIGURED
          ? <p>The leaderboard will become available after the Base Mainnet contract is deployed.</p>
          : leaderboardStatus === "disabled"
            ? <p>Contract events are ready for indexing. Configure the leaderboard API URL after connecting a production event indexer.</p>
            : leaderboardStatus === "loading"
              ? <p>Loading lifetime rankings…</p>
              : leaderboardStatus === "error"
                ? <p>Leaderboard data is temporarily unavailable. Check the indexer service configuration.</p>
                : leaderboard.length === 0
                  ? <p>No indexed GM check-ins yet.</p>
                  : <ol className="leaderboard-list">{leaderboard.map((entry, index) => (
                      <li key={entry.address}>
                        <span className="rank">{index + 1}</span>
                        <span className="leader-address">{shortAddress(entry.address)}</span>
                        <strong>{entry.totalGMs} GMs</strong>
                      </li>
                    ))}</ol>}
      </section>

      <footer><span>Built for Base · UTC daily reset</span><span className="builder-code">ERC-8021 · {BUILDER_CODE}</span></footer>
    </main>
  );
}
