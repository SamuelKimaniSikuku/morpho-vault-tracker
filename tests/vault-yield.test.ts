import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { estimateEarnings, feePercent, fetchVaultAverage, fetchVaultFees, hasThirtyDayHistory, parseDeposit, snapshotIsFresh } from "../src/vault-yield";
import { VaultYieldDetails } from "../src/VaultYieldDetails";
import { STALE_AFTER_MS } from "../src/data";
import type { WatchedVault } from "../src/types";

const A = "0x1111111111111111111111111111111111111111", B = "0x2222222222222222222222222222222222222222";
const NOW = Date.UTC(2026, 11, 1, 12);
const vault: WatchedVault = { protocol: "morpho", address: A, chainId: 8453, network: "Base", name: "Test vault", symbol: "TEST", assetSymbol: "WETH", badge: "V2", morphoVersion: "v2" };
const average = (apy: number | null = .04) => ({ data: { chain_id: 8453, vault_address: A, lookback: "thirty_days", apy, apy_excluding_loss: .5 } });
const fees = () => ({ data: { chain_id: 8453, address: A, performance_fee_wad: "50000000000000000", management_fee_wad: "1000000000000000", fee_wad: "100000000000000000" } });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.resetModules(); });

describe("verified Morpho yield and fee data", () => {
  it("uses the realized 30-day return, including losses, with the right endpoint for each version", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => average(-.02) }); vi.stubGlobal("fetch", fetch);
    expect(await fetchVaultAverage(vault)).toBe(-2);
    expect(fetch.mock.calls[0][0]).toBe(`https://api.morpho.org/v1/vaults-v2/8453:${A}/apy-averages?lookback=thirty_days`);
    await fetchVaultAverage({ ...vault, morphoVersion: "v1" });
    expect(fetch.mock.calls[1][0]).toContain("/v0/vaults-v1/");
  });
  it("rejects a different vault, chain or lookback and keeps a missing rate unknown", async () => {
    for (const patch of [{ vault_address: B }, { chain_id: 1 }, { lookback: "one_day" }]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { ...average().data, ...patch } }) }));
      await expect(fetchVaultAverage(vault)).rejects.toThrow("unavailable");
    }
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => average(null) }));
    expect(await fetchVaultAverage(vault)).toBeNull();
  });
  it("converts fee WADs, preserving zero and not interpreting missing fees as zero", async () => {
    expect(feePercent("50000000000000000")).toBe(5);
    expect(feePercent("1000000000000000")).toBe(.1);
    expect(feePercent("0")).toBe(0);
    for (const value of [null, undefined, "bad", "-1", 0, "1000000000000000001"]) expect(feePercent(value)).toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => fees() }));
    expect(await fetchVaultFees(vault)).toEqual({ version: "v2", performancePct: 5, managementPct: .1 });
    expect(await fetchVaultFees({ ...vault, morphoVersion: "v1" })).toEqual({ version: "v1", performancePct: 10, managementPct: null });
  });
  it("does not contact the API for unsupported or malformed vault identities", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    for (const extra of [{ protocol: "yearn" as const }, { address: "not-an-address" }, { chainId: 0 }]) await expect(fetchVaultAverage({ ...vault, ...extra })).rejects.toThrow("not supported");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("retains working history when fees fail, without blocking the vault detail view", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (!url.includes("apy-averages")) throw Error("fees unavailable");
      return { ok: true, json: async () => average() };
    }));
    const { loadVaultYield } = await import("../src/vault-yield");
    const result = await loadVaultYield(vault);
    expect(result.average?.data).toBe(4); expect(result.fees).toBeNull(); expect(result.failed).toBe(true);
  });
  it("keeps the original timestamp and marks cached averages stale when refresh fails", async () => {
    vi.useFakeTimers(); vi.setSystemTime(NOW);
    const fetch = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("apy-averages") ? average() : fees() })); vi.stubGlobal("fetch", fetch);
    const { loadVaultYield } = await import("../src/vault-yield");
    const first = await loadVaultYield(vault); expect(first.failed).toBe(false);
    vi.setSystemTime(NOW + STALE_AFTER_MS); fetch.mockRejectedValue(Error("offline"));
    const later = await loadVaultYield(vault);
    expect(later.average).toMatchObject({ data: 4, fetchedAt: NOW, stale: true });
    expect(later.fees?.stale).toBe(true); expect(later.failed).toBe(true);
    expect(snapshotIsFresh(later.average, NOW + STALE_AFTER_MS)).toBe(false);
  });
});

describe("earnings estimates", () => {
  it("uses effective APY compounding over the selected period, not simple APR", () => {
    expect(estimateEarnings(1000, 10, 365)?.earnings).toBeCloseTo(100);
    expect(estimateEarnings(1000, 10, 30)?.earnings).toBeCloseTo(1000 * (1.1 ** (30 / 365) - 1));
    expect(estimateEarnings(1000, 5, 365)?.balance).toBeCloseTo(1050);
  });
  it("handles zero and negative returns without turning a loss into income", () => {
    expect(estimateEarnings(1000, 0, 90)).toEqual({ earnings: 0, balance: 1000 });
    expect(estimateEarnings(0, 5, 30)).toEqual({ earnings: 0, balance: 0 });
    expect(estimateEarnings(1000, -25, 365)?.earnings).toBeCloseTo(-250);
    expect(estimateEarnings(1000, -25, 365)?.balance).toBeCloseTo(750);
  });
  it("withholds estimates for missing or invalid values and unsupported terms", () => {
    for (const amount of [null, NaN, Infinity, -1, 1e13]) expect(estimateEarnings(amount, 5, 30)).toBeNull();
    for (const apy of [null, NaN, Infinity, -100, 10001]) expect(estimateEarnings(100, apy, 30)).toBeNull();
    expect(estimateEarnings(100, 5, 7)).toBeNull();
    expect(parseDeposit(".5")).toBe(.5); expect(parseDeposit("0")).toBe(0);
    for (const input of ["", " ", "-1", "1,000", "0x10", "Infinity", "1000000000001"]) expect(parseDeposit(input)).toBeNull();
  });
  it("does not label a newly created vault as having a full 30-day history", () => {
    expect(hasThirtyDayHistory((NOW - 5 * 86_400_000) / 1000, NOW)).toBe(false);
    expect(hasThirtyDayHistory((NOW - 30 * 86_400_000) / 1000, NOW)).toBe(true);
    expect(snapshotIsFresh({ fetchedAt: NOW + 1000, stale: false }, NOW)).toBe(false);
  });
  it("labels fee units, rewards, and stale data clearly without inventing unknown fees", () => {
    const html = renderToStaticMarkup(createElement(VaultYieldDetails, { asset: "WETH", data: { average: { data: 4, fetchedAt: NOW, stale: true }, fees: { data: { version: "v2", performancePct: 5, managementPct: null }, fetchedAt: NOW, stale: false }, failed: false }, busy: false, detailsStale: false, now: NOW }));
    expect(html).toContain("5.00% of interest earned"); expect(html).toContain("Not available");
    expect(html).toContain("excluding rewards"); expect(html).toContain("older reading");
    expect(html).not.toContain("0.00% of assets per year"); expect(html).toContain("not deducted again");
  });
});
