import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWatchedNews, recordNewsHistory } from "../src/watchlist-news";
import { recordMetricHistory } from "../src/metric-history";
import { vaultKey } from "../src/watchlist";
import type { LiveState, WatchedVault } from "../src/types";
import type { Reading } from "../src/monitoring";
import { STALE_AFTER_MS } from "../src/data";

const NOW = Date.UTC(2026, 10, 16, 12), DAY = 86_400_000;
const storage = new Map<string, string>();
const vault = (extra: Partial<WatchedVault> = {}): WatchedVault => ({ protocol: "morpho", address: "0x1111111111111111111111111111111111111111", chainId: 8453, network: "base", name: "My vault", symbol: "USDC", badge: "V2", morphoVersion: "v2", ...extra });
const live = (extra: Partial<LiveState> = {}): LiveState => ({ netApyPct: 5, tvlUsd: 100_000, rateType: "APY", fetchedAt: NOW, stale: false, ...extra });
const rows = (v: WatchedVault, l: LiveState | null = live()): Record<string, Reading> => ({ [vaultKey(v)]: { vault: v, live: l, checkedAt: NOW, error: false } });
beforeEach(() => { storage.clear(); vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) }); });
afterEach(() => vi.unstubAllGlobals());

describe("personal news comparisons", () => {
  it("compares actual readings near the chosen day and week without mixing vaults or chains", () => {
    const v = vault(), otherChain = vault({ chainId: 1 });
    recordNewsHistory(vaultKey(v), live({ fetchedAt: NOW - 7 * DAY, netApyPct: 3 }), NOW - 7 * DAY);
    recordNewsHistory(vaultKey(v), live({ fetchedAt: NOW - DAY, netApyPct: 7 }), NOW - DAY);
    expect(getWatchedNews([v], rows(v), "1d", NOW)[0]).toMatchObject({ changePp: -2, previousAt: NOW - DAY, previousRate: 7 });
    expect(getWatchedNews([v], rows(v), "7d", NOW)[0].changePp).toBe(2);
    expect(getWatchedNews([otherChain], rows(otherChain), "1d", NOW)[0].changePp).toBeNull();
  });

  it("keeps current rates visible when history is missing, too short, or on another rate basis", () => {
    const v = vault();
    recordNewsHistory(vaultKey(v), live({ fetchedAt: NOW - 60_000, netApyPct: 7 }), NOW);
    recordNewsHistory(vaultKey(v), live({ fetchedAt: NOW - DAY, rateType: "APR" }), NOW - DAY);
    expect(getWatchedNews([v], rows(v), "1d", NOW)[0]).toMatchObject({ changePp: null, previousAt: null, live: { netApyPct: 5 } });
    expect(getWatchedNews([v], {}, "1d", NOW)[0].live).toBeNull();
  });

  it("reuses existing APY history, retaining zero changes and excluding stale readings", () => {
    const v = vault();
    recordMetricHistory(vaultKey(v), live({ fetchedAt: NOW - DAY, netApyPct: 0 }), NOW - DAY);
    expect(getWatchedNews([v], rows(v, live({ netApyPct: 0 })), "1d", NOW)[0].changePp).toBe(0);
    expect(getWatchedNews([v], rows(v, live({ stale: true })), "1d", NOW)[0]).toMatchObject({ stale: true, changePp: null });
    expect(getWatchedNews([v], rows(v, live({ fetchedAt: NOW - STALE_AFTER_MS - 1 })), "1d", NOW)[0].changePp).toBeNull();
  });

  it("orders known absolute moves first and excludes fixed-term positions", () => {
    const a = vault({ address: "a", name: "A" }), b = vault({ address: "b", name: "B" }), c = vault({ address: "c", name: "C" });
    recordNewsHistory(vaultKey(a), live({ fetchedAt: NOW - DAY, netApyPct: 6 }), NOW - DAY);
    recordNewsHistory(vaultKey(b), live({ fetchedAt: NOW - DAY, netApyPct: 1 }), NOW - DAY);
    const fixed = vault({ fixedTerm: { maturity: NOW / 1000 + 100, loanToken: "USDC", collaterals: [] } });
    expect(getWatchedNews([c, a, fixed, b], { ...rows(a), ...rows(b), ...rows(c) }, "1d", NOW).map(p => p.vault.name)).toEqual(["B", "A", "C"]);
  });
});

describe("bounded personal news history", () => {
  it("retains a week, coalesces quarter-hour readings, and rejects invalid or stale samples", () => {
    const key = vaultKey(vault());
    recordNewsHistory(key, live({ fetchedAt: NOW - 7 * DAY }), NOW - 7 * DAY);
    recordNewsHistory(key, live({ fetchedAt: NOW - 60_000 }), NOW);
    recordNewsHistory(key, live(), NOW);
    const before = storage.get(`vaultwatch:news-history:${key}`)!;
    expect(JSON.parse(before).length).toBeLessThanOrEqual(3);
    expect(JSON.parse(before)[0].ts).toBe(NOW - 7 * DAY);
    for (const extra of [{ stale: true }, { fetchedAt: NOW + 1 }, { netApyPct: null }, { netApyPct: Infinity }, { rateType: "Reported" as const }]) recordNewsHistory(key, live(extra), NOW);
    expect(storage.get(`vaultwatch:news-history:${key}`)).toBe(before);
  });

  it("tolerates corrupt and unavailable storage", () => {
    const v = vault(); storage.set(`vaultwatch:news-history:${vaultKey(v)}`, "not-json");
    expect(getWatchedNews([v], rows(v), "1d", NOW)[0].changePp).toBeNull();
    vi.stubGlobal("localStorage", { getItem: () => { throw Error("disabled"); }, setItem: () => { throw Error("full"); } });
    expect(() => recordNewsHistory(vaultKey(v), live(), NOW)).not.toThrow();
    expect(getWatchedNews([v], rows(v), "7d", NOW)[0].changePp).toBeNull();
  });
});
