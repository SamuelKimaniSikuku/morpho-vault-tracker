import { cachedLoader, rate, requestJson, STALE_AFTER_MS, type Snapshot } from "./data";
import type { WatchedVault } from "./types";

const API = "https://api.morpho.org";
export interface VaultFees { performancePct: number | null; managementPct: number | null; version: "v1" | "v2" }
export interface VaultYieldData { average: Snapshot<number | null> | null; fees: Snapshot<VaultFees> | null; failed: boolean }
function identity(vault: WatchedVault) {
  if (vault.protocol !== "morpho" || vault.fixedTerm || !/^0x[\da-f]{40}$/i.test(vault.address)
    || !Number.isSafeInteger(vault.chainId) || vault.chainId <= 0) throw new Error("Yield details are not supported");
  return `${vault.chainId}:${vault.address.toLowerCase()}`;
}
function matches(raw: any, vault: WatchedVault, field: "address" | "vault_address") {
  return raw?.chain_id === vault.chainId && typeof raw[field] === "string" && raw[field].toLowerCase() === vault.address.toLowerCase();
}
export function feePercent(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d{1,19}$/.test(raw)) return null;
  const wad = BigInt(raw);
  return wad <= 10n ** 18n ? Number(wad) / 1e16 : null;
}
export async function fetchVaultAverage(vault: WatchedVault): Promise<number | null> {
  const selector = identity(vault), v2 = vault.morphoVersion === "v2";
  const json = await requestJson(`${API}/${v2 ? "v1/vaults-v2" : "v0/vaults-v1"}/${selector}/apy-averages?lookback=thirty_days`);
  const raw = json?.data;
  if (!matches(raw, vault, "vault_address") || raw.lookback !== "thirty_days") throw new Error("Yield history is unavailable");
  // Use realized APY including losses, never the alternative apy_excluding_loss.
  return rate(raw.apy, 100);
}
export async function fetchVaultFees(vault: WatchedVault): Promise<VaultFees> {
  const selector = identity(vault), version = vault.morphoVersion === "v2" ? "v2" : "v1";
  const json = await requestJson(`${API}/v0/vaults-${version}/${selector}`), raw = json?.data;
  if (!matches(raw, vault, "address")) throw new Error("Vault fees are unavailable");
  return { version, performancePct: feePercent(version === "v2" ? raw.performance_fee_wad : raw.fee_wad), managementPct: version === "v2" ? feePercent(raw.management_fee_wad) : null };
}

const loaders = new Map<string, { average: () => Promise<Snapshot<number | null>>; fees: () => Promise<Snapshot<VaultFees>> }>();
export async function loadVaultYield(vault: WatchedVault): Promise<VaultYieldData> {
  const key = `${identity(vault)}:${vault.morphoVersion ?? "v1"}`;
  let loader = loaders.get(key);
  if (!loader) {
    if (loaders.size >= 100) loaders.delete(loaders.keys().next().value!);
    loader = { average: cachedLoader(() => fetchVaultAverage(vault)), fees: cachedLoader(() => fetchVaultFees(vault)) };
    loaders.set(key, loader);
  }
  const [average, fees] = await Promise.allSettled([loader.average(), loader.fees()]);
  return { average: average.status === "fulfilled" ? average.value : null, fees: fees.status === "fulfilled" ? fees.value : null,
    failed: average.status === "rejected" || fees.status === "rejected" || (average.status === "fulfilled" && average.value.stale) || (fees.status === "fulfilled" && fees.value.stale) };
}
export function snapshotIsFresh(snapshot: Pick<Snapshot<unknown>, "fetchedAt" | "stale"> | null | undefined, now: number) {
  return !!snapshot && !snapshot.stale && Number.isFinite(snapshot.fetchedAt) && snapshot.fetchedAt > 0 && snapshot.fetchedAt <= now && now - snapshot.fetchedAt < STALE_AFTER_MS;
}
export function hasThirtyDayHistory(createdAt: number | null | undefined, now: number): boolean {
  // The endpoint's stated window is used when creation time is not reported.
  return createdAt == null || (Number.isFinite(createdAt) && createdAt > 0 && createdAt * 1000 <= now - 30 * 86_400_000);
}
export function parseDeposit(value: string): number | null {
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 1e12 ? number : null;
}
export function estimateEarnings(amount: number | null, apyPct: number | null, days: number) {
  if (amount === null || apyPct === null || !Number.isFinite(amount) || !Number.isFinite(apyPct)
    || amount < 0 || amount > 1e12 || apyPct <= -100 || apyPct > 10_000 || ![30, 90, 365].includes(days)) return null;
  // APY is already compounded and net of vault fees. Do not divide it as APR or deduct fees again.
  const earnings = amount * Math.expm1(Math.log1p(apyPct / 100) * days / 365);
  const balance = amount + earnings;
  return Number.isFinite(earnings) && Number.isFinite(balance) ? { earnings, balance } : null;
}
