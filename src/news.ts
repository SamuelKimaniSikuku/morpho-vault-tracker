import { loadAllPools, loadPoolSnapshot, llamaChainId, type LlamaPool } from "./defillama";
import { prettyProject } from "./defi";
import type { Protocol, VaultSummary } from "./types";

// "Vault news" is derived, not editorial: the biggest genuine yield moves
// of the last 24h across the protocols this site covers, computed from
// DeFiLlama's change data. No server, no curation - just what the numbers
// say is happening right now.

const PROJECT_TO_PROTOCOL: Record<string, Protocol> = {
  "morpho-blue": "morpho",
  "yearn-finance": "yearn",
  beefy: "beefy",
  "aave-v3": "aave",
  "aave-v4": "aave",
  "compound-v2": "compound",
  "compound-v3": "compound",
};

const MIN_TVL_USD = 1_000_000; // ignore dust - a 5pp move on $50k is noise, on $1M+ it's news
const MIN_MOVE_PP = 1.0; // only report moves of at least 1 percentage point
const MAX_SANE_APY_PCT = 100;

export interface NewsItem {
  id: string;
  protocol: Protocol;
  direction: "up" | "down";
  name: string;
  context: string | null;
  network: string;
  chainId: number;
  apyPct: number;
  changePp: number;
  tvlUsd: number;
  project: string;
}

function fmtTvl(tvlUsd: number): string {
  if (tvlUsd >= 1e9) return `$${(tvlUsd / 1e9).toFixed(1)}B`;
  if (tvlUsd >= 1e6) return `$${(tvlUsd / 1e6).toFixed(1)}M`;
  return `$${Math.round(tvlUsd / 1e3)}k`;
}

export type NewsWindow = "1d" | "7d";

function toItem(p: LlamaPool, window: NewsWindow): NewsItem {
  const protocol = PROJECT_TO_PROTOCOL[p.project] ?? "defi";
  const move = (window === "7d" ? p.apyPct7D : p.apyPct1D)!;
  const up = move > 0;
  let name = p.symbol;
  // Outside the first-class protocols the badge just says "Other DeFi",
  // so the headline has to carry which project this actually is.
  if (protocol === "defi") name = `${prettyProject(p.project)} ${name}`;
  return {
    id: p.pool,
    protocol,
    direction: up ? "up" : "down",
    name, context: p.poolMeta ?? null, network: p.chain, chainId: llamaChainId(p.chain),
    apyPct: p.apy!, changePp: move, tvlUsd: p.tvlUsd, project: p.project,
  };
}

export interface BiggestVault {
  poolId: string;
  protocol: Protocol;
  name: string;
  chain: string;
  tvlUsd: number;
  tvlLabel: string;
  apyPct: number | null;
}

/** Largest eligible tracked pool by deposits. TVL does not establish
 * withdrawal liquidity or safety. */
export async function getBiggestVaults(pools = undefined as LlamaPool[] | undefined): Promise<Partial<Record<Protocol, BiggestVault>>> {
  pools ??= await loadAllPools();
  const best: Partial<Record<Protocol, LlamaPool>> = {};
  for (const p of pools) {
    const protocol = PROJECT_TO_PROTOCOL[p.project] ?? "defi";
    if (!(p.tvlUsd > 0)) continue;
    // Only pools that actually pay depositors: the raw biggest pools are often
    // 0%-APY collateral markets (e.g. cbBTC/weETH), which aren't yield vaults.
    if (p.apy == null || p.apy < 0.1 || p.apy > MAX_SANE_APY_PCT) continue;
    if (!best[protocol] || p.tvlUsd > best[protocol]!.tvlUsd) best[protocol] = p;
  }
  const out: Partial<Record<Protocol, BiggestVault>> = {};
  for (const [protocol, p] of Object.entries(best) as [Protocol, LlamaPool][]) {
    const saneApy = p.apy != null && p.apy >= 0 && p.apy <= MAX_SANE_APY_PCT ? p.apy : null;
    const baseName = p.poolMeta ? `${p.symbol} (${p.poolMeta})` : p.symbol;
    out[protocol] = {
      poolId: p.pool,
      protocol,
      name: protocol === "defi" ? `${prettyProject(p.project)} ${baseName}` : baseName,
      chain: p.chain,
      tvlUsd: p.tvlUsd,
      tvlLabel: fmtTvl(p.tvlUsd),
      apyPct: saneApy,
    };
  }
  return out;
}

export async function getVaultNews(window: NewsWindow = "1d", pools = undefined as LlamaPool[] | undefined): Promise<NewsItem[]> {
  pools ??= await loadAllPools();
  const moveOf = (p: LlamaPool) => (window === "7d" ? p.apyPct7D : p.apyPct1D);
  const eligible = pools.filter(
    (p) =>
      Object.hasOwn(PROJECT_TO_PROTOCOL, p.project) &&
      typeof p.pool === "string" && !!p.pool.trim() && typeof p.symbol === "string" && !!p.symbol.trim() &&
      typeof p.chain === "string" && !!p.chain.trim() &&
      Number.isFinite(p.tvlUsd) && (p.tvlUsd ?? 0) >= MIN_TVL_USD &&
      p.apy != null && Number.isFinite(p.apy) &&
      p.apy >= 0 &&
      p.apy <= MAX_SANE_APY_PCT &&
      moveOf(p) != null && Number.isFinite(moveOf(p)) &&
      Math.abs(moveOf(p)!) >= MIN_MOVE_PP
  );
  return eligible
    .sort((a, b) => Math.abs(moveOf(b)!) - Math.abs(moveOf(a)!))
    .map((p) => toItem(p, window));
}

// These integrations use the same DeFiLlama pool ID as their saved identity.
// Contract-address integrations cannot be matched safely by name or symbol.
export function newsVault(item: NewsItem, fetchedAt: number, stale: boolean): VaultSummary | null {
  if (item.protocol !== "aave" && item.protocol !== "compound") return null;
  return { protocol: item.protocol, address: item.id, chainId: item.chainId, network: item.network,
    name: `${item.protocol === "aave" ? "Aave" : "Compound"} ${item.name}${item.context ? ` (${item.context})` : ""}`,
    symbol: item.name, badge: item.project.split("-").at(-1)!.toUpperCase(),
    netApyPct: item.apyPct, tvlUsd: item.tvlUsd, liquidityUsd: null, fetchedAt, stale, rateType: "APY" };
}

export function newsNetwork(value: string): string {
  const aliases: Record<string, string> = { ethereum: "Ethereum", base: "Base", arbitrum: "Arbitrum One", "arbitrum one": "Arbitrum One", optimism: "Optimism", "op mainnet": "Optimism", bsc: "BNB Chain", "bnb chain": "BNB Chain" };
  return aliases[value.toLowerCase()] ?? value;
}

export function filterNews<T extends { protocol: Protocol; network: string }>(items: T[], protocol: string, network: string): T[] {
  return items.filter(item => (protocol === "all" || item.protocol === protocol) && (network === "all" || newsNetwork(item.network) === network));
}

export async function getMarketOverview(window: NewsWindow) {
  const snapshot = await loadPoolSnapshot();
  const [news, biggest] = await Promise.all([getVaultNews(window, snapshot.data), getBiggestVaults(snapshot.data)]);
  return { window, news, biggest, fetchedAt: snapshot.fetchedAt, stale: snapshot.stale };
}
