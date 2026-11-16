import { STALE_AFTER_MS } from "./data";
import { getMetricHistory } from "./metric-history";
import type { Reading } from "./monitoring";
import type { NewsWindow } from "./news";
import type { LiveState, WatchedVault } from "./types";
import { vaultKey } from "./watchlist";

const DAY = 86_400_000;
const RETENTION = 8 * DAY;
const storageKey = (key: string) => `vaultwatch:news-history:${key}`;
interface RatePoint { ts: number; value: number; rateType: LiveState["rateType"] }
export interface WatchedNews {
  id: string;
  protocol: WatchedVault["protocol"];
  network: string;
  vault: WatchedVault;
  live: LiveState | null;
  changePp: number | null;
  previousAt: number | null;
  previousRate: number | null;
  stale: boolean;
}

function validPoint(p: RatePoint, now: number): boolean {
  return !!p && Number.isFinite(p.ts) && p.ts > 0 && p.ts <= now && p.ts >= now - RETENTION
    && typeof p.value === "number" && Number.isFinite(p.value)
    && ["APY", "APR"].includes(p.rateType);
}
function readHistory(key: string, now: number): RatePoint[] {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(key)) ?? "[]");
    return Array.isArray(raw) ? raw.filter(p => validPoint(p, now)) : [];
  } catch { return []; }
}

/** Bounded device history; keep actual observations, never interpolated values. */
export function recordNewsHistory(key: string, live: LiveState | null, now = Date.now()) {
  if (!live || live.stale || now - live.fetchedAt > STALE_AFTER_MS) return;
  const point = { ts: live.fetchedAt, value: live.netApyPct!, rateType: live.rateType };
  if (!validPoint(point, now)) return;
  const buckets = new Map<number, RatePoint>();
  for (const p of [...readHistory(key, now), point].sort((a, b) => a.ts - b.ts)) {
    // One reading per quarter-hour keeps a week of comparisons small on this device.
    buckets.set(Math.floor(p.ts / 900_000), p);
  }
  try { localStorage.setItem(storageKey(key), JSON.stringify([...buckets.values()].slice(-770))); }
  catch { /* Current rates remain usable when device storage is unavailable. */ }
}

export function getWatchedNews(vaults: WatchedVault[], readings: Record<string, Reading>, window: NewsWindow, now: number): WatchedNews[] {
  return vaults.filter(v => !v.fixedTerm).map(vault => {
    const id = vaultKey(vault), reading = readings[id], live = reading?.live ?? null;
    const stale = !!live && (live.stale || !!reading?.error || now - live.fetchedAt > STALE_AFTER_MS || live.fetchedAt > now || !Number.isFinite(live.fetchedAt));
    const history = readHistory(id, now);
    // Older APY readings from these integrations have the same rate basis.
    if (live?.rateType === "APY" && ["morpho", "beefy", "aave", "compound"].includes(vault.protocol)) {
      history.push(...getMetricHistory(id, "rate", now).map(p => ({ ...p, rateType: "APY" as const })));
    }
    const target = (live?.fetchedAt ?? now) - (window === "7d" ? 7 : 1) * DAY;
    // No observation near the requested date means unknown, not unchanged.
    const previous = history.filter(p => validPoint(p, now) && p.rateType === live?.rateType
      && p.ts < (live?.fetchedAt ?? 0) && Math.abs(p.ts - target) <= 3_600_000)
      .sort((a, b) => Math.abs(a.ts - target) - Math.abs(b.ts - target))[0];
    const comparable = !stale && previous && live?.netApyPct != null && Number.isFinite(live.netApyPct);
    return { id, protocol: vault.protocol, network: vault.network, vault, live,
      changePp: comparable ? live.netApyPct! - previous.value : null,
      previousAt: comparable ? previous.ts : null, previousRate: comparable ? previous.value : null, stale };
  }).sort((a, b) => (a.changePp === null && b.changePp === null ? 0 : a.changePp === null ? 1 : b.changePp === null ? -1 : Math.abs(b.changePp) - Math.abs(a.changePp)) || a.vault.name.localeCompare(b.vault.name));
}
