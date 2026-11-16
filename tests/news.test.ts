import { describe, expect, it } from "vitest";
import { filterNews, getVaultNews, newsVault } from "../src/news";
import type { LlamaPool } from "../src/defillama";

const pool = (id: string, extra: Partial<LlamaPool> = {}): LlamaPool => ({ pool: id, project: "morpho-blue", chain: "Base", symbol: "USDC", tvlUsd: 2_000_000, apy: 5, apyPct1D: 2, apyPct7D: -3, ...extra });

describe("vault news", () => {
  it("uses the selected period and ranks absolute moves in either direction", async () => {
    const pools = [pool("rise"), pool("fall", { apyPct1D: -4, apyPct7D: 1 })];
    const daily = await getVaultNews("1d", pools), weekly = await getVaultNews("7d", pools);
    expect(daily.map(p => p.id)).toEqual(["fall", "rise"]);
    expect(daily[0]).toMatchObject({ direction: "down", name: "USDC", network: "Base", apyPct: 5, changePp: -4, tvlUsd: 2_000_000 });
    expect(weekly.map(p => p.id)).toEqual(["rise", "fall"]);
    expect(weekly[0].changePp).toBe(-3);
  });

  it("omits incomplete, invalid, small, and low-deposit changes", async () => {
    const invalid = [pool("missing", { apyPct1D: null }), pool("infinite", { apyPct1D: Infinity }), pool("bad-rate", { apy: NaN }), pool("bad-size", { tvlUsd: Infinity }), pool("small", { apyPct1D: .9 }), pool("dust", { tvlUsd: 999_999 })];
    expect(await getVaultNews("1d", invalid)).toEqual([]);
  });

  it("shows integrated vault and lending platforms rather than unrelated trading pools", async () => {
    const pools = [pool("trading", { project: "uniswap-v3", apyPct1D: 80 }), pool("morpho"), pool("yearn", { project: "yearn-finance" })];
    expect((await getVaultNews("1d", pools)).map(p => p.id)).toEqual(["morpho", "yearn"]);
  });

  it("filters before pagination, including networks outside the largest six moves", async () => {
    const many = Array.from({ length: 15 }, (_, i) => pool(String(i), { apyPct1D: i + 1, chain: i < 2 ? "Ethereum" : "Base" }));
    const news = await getVaultNews("1d", many);
    expect(news).toHaveLength(15);
    expect(filterNews(news, "all", "Ethereum").map(p => p.id)).toEqual(["1", "0"]);
    expect(filterNews([{ protocol: "morpho" as const, network: "base" }], "morpho", "Base")).toHaveLength(1);
    expect(filterNews(news, "yearn", "all")).toEqual([]);
  });

  it("opens only integrations with an exact shared pool identity as saved vault details", async () => {
    const items = await getVaultNews("1d", [pool("aave-pool", { project: "aave-v3" }), pool("morpho-pool"), pool("beefy-pool", { project: "beefy" })]);
    expect(newsVault(items[0], 100, true)).toMatchObject({ protocol: "aave", address: "aave-pool", chainId: 8453, stale: true, fetchedAt: 100, netApyPct: 5, liquidityUsd: null });
    expect(newsVault(items[1], 100, false)).toBeNull();
    expect(newsVault(items[2], 100, false)).toBeNull();
  });
});
