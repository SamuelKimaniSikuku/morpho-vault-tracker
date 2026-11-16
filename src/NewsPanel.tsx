import { useEffect, useMemo, useState } from "react";
import { getVaultRankings, rankNewsVaults, type Ranking, type RankingReport } from "./vault-rankings";
import { filterNews, getMarketOverview, newsNetwork, newsVault, type NewsItem, type NewsWindow } from "./news";
import { getWatchedNews } from "./watchlist-news";
import { NewsUpdateDetails, VaultNewsUpdates, type UpdateRow } from "./VaultNewsUpdates";
import { STALE_AFTER_MS } from "./data";
import { networkLabel } from "./filters";
import { sourceName, vaultLink, poolLink } from "./sources";
import { vaultKey } from "./watchlist";
import { Icon, PROTOCOL_LABELS, formatMoney, formatRate, rateLabel, age } from "./ui";
import type { VaultSummary, WatchedVault } from "./types";
import type { Reading } from "./monitoring";
import { LoanNewsPanel } from "./LoanNewsPanel";

type Mode = "updates" | Ranking;
const MODES: [Mode, string][] = [["updates", "Biggest rate changes"], ["biggest", "Biggest vaults"], ["liquidity", "Most liquidity"], ["yield", "Highest yield"]];

type NewsPanelProps = {
  watched: Set<string>; watchlist: WatchedVault[]; readings: Record<string, Reading>;
  onAdd: (vault: VaultSummary) => void; onDetails: (vault: WatchedVault, snapshot?: VaultSummary) => void;
  onRefresh: () => void; refreshing: boolean; now: number;
};
export function NewsPanel(props: NewsPanelProps) {
  const [loans, setLoans] = useState(false);
  return <><div className="segmented news-context" role="group" aria-label="News category"><button className={!loans ? "active" : ""} aria-pressed={!loans} onClick={() => setLoans(false)}>Vault news</button><button className={loans ? "active" : ""} aria-pressed={loans} onClick={() => setLoans(true)}>Loan news</button></div>{loans ? <LoanNewsPanel now={props.now} /> : <VaultNewsPanel {...props} />}</>;
}

function VaultNewsPanel({ watched, watchlist, readings, onAdd, onDetails, onRefresh, refreshing, now }: NewsPanelProps) {
  const [mode, setMode] = useState<Mode>("updates");
  const [scope, setScope] = useState<"mine" | "all">(() => watchlist.some(v => !v.fixedTerm) ? "mine" : "all");
  const [protocol, setProtocol] = useState("all"), [network, setNetwork] = useState("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [report, setReport] = useState<RankingReport | null>(null);
  const [market, setMarket] = useState<Awaited<ReturnType<typeof getMarketOverview>> | null>(null);
  const [window, setWindow] = useState<NewsWindow>("1d");
  const [rankBusy, setRankBusy] = useState(true), [newsBusy, setNewsBusy] = useState(true);
  const [rankFailed, setRankFailed] = useState(false), [newsFailed, setNewsFailed] = useState(false);
  const [revision, setRevision] = useState(0), [limit, setLimit] = useState(10);
  const [selectedUpdate, setSelectedUpdate] = useState<{ item: NewsItem; fetchedAt: number; stale: boolean; window: NewsWindow } | null>(null);

  useEffect(() => {
    let cancelled = false, running = false;
    async function load() {
      if (running) return;
      running = true; setRankBusy(true);
      try { const value = await getVaultRankings(); if (!cancelled) { setReport(value); setRankFailed(false); } }
      catch { if (!cancelled) setRankFailed(true); }
      finally { running = false; if (!cancelled) setRankBusy(false); }
    }
    void load(); const timer = setInterval(load, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [revision]);
  useEffect(() => {
    let cancelled = false, running = false;
    async function load() {
      if (running) return;
      running = true; setNewsBusy(true);
      try { const value = await getMarketOverview(window); if (!cancelled) { setMarket(value); setNewsFailed(false); } }
      catch { if (!cancelled) setNewsFailed(true); }
      finally { running = false; if (!cancelled) setNewsBusy(false); }
    }
    void load(); const timer = setInterval(load, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [window, revision]);

  const personal = useMemo(() => getWatchedNews(watchlist, readings, window, now), [watchlist, readings, window, now]);
  const ranked = useMemo(() => {
    if (mode === "updates") return [];
    const saved = watchlist.flatMap(v => readings[vaultKey(v)]?.live ? [{ ...v, ...readings[vaultKey(v)].live!, stale: !!readings[vaultKey(v)].error || readings[vaultKey(v)].live!.stale }] : []);
    const candidates = scope === "mine" ? [...(report?.vaults ?? []).filter(v => watched.has(vaultKey(v))), ...saved] : report?.vaults ?? [];
    return filterNews(rankNewsVaults(candidates, mode, Math.max(now, report?.checkedAt ?? 0)), protocol, network);
  }, [report, mode, now, scope, watched, watchlist, readings, protocol, network]);
  const currentNews = market?.window === window ? market : null;
  const delayedNews = newsFailed || !!currentNews?.stale || !!currentNews && now - currentNews.fetchedAt > STALE_AFTER_MS;
  const busy = scope === "mine" ? refreshing : mode === "updates" ? newsBusy : rankBusy;
  const filterCount = Number(protocol !== "all") + Number(network !== "all");
  const networks = [...new Set([...watchlist, ...(report?.vaults ?? []), ...(currentNews?.news ?? [])].map(v => newsNetwork(v.network)))].sort();
  if (network !== "all" && !networks.includes(network)) networks.push(network);
  const protocols = [...new Set([...watchlist, ...(report?.vaults ?? []), ...(currentNews?.news ?? [])].map(v => v.protocol))].sort();
  if (protocol !== "all" && !protocols.includes(protocol as WatchedVault["protocol"])) protocols.push(protocol as WatchedVault["protocol"]);
  const resetFilters = () => { setProtocol("all"); setNetwork("all"); setLimit(10); };
  const openUpdate = (item: NewsItem) => {
    if (!currentNews) return;
    const supported = newsVault(item, currentNews.fetchedAt, delayedNews);
    if (supported) onDetails(supported, supported);
    else setSelectedUpdate({ item, fetchedAt: currentNews.fetchedAt, stale: delayedNews, window });
  };
  const updates: UpdateRow[] = scope === "mine"
    ? filterNews(personal, protocol, network).map(p => ({ id: p.id, name: p.vault.name, protocol: p.protocol, network: p.network,
      apyPct: p.live?.netApyPct ?? null, rateType: p.live?.rateType ?? (p.vault.protocol === "yearn" ? "Reported" : "APY"), changePp: p.changePp, tvlUsd: p.live?.tvlUsd ?? null,
      previousAt: p.previousAt, previousRate: p.previousRate, stale: p.stale, onOpen: () => onDetails(p.vault) }))
    : filterNews(currentNews?.news ?? [], protocol, network).map(item => ({ ...item, rateType: "APY", stale: delayedNews, sourceUrl: poolLink(item.id), onOpen: () => openUpdate(item) }));

  return <section className="vault-news vault-news-simple" aria-label="Vault news">
    <div className="workspace-heading"><div><h1>Vault news</h1><p>See what changed. Explore the details.</p></div><button className="button" disabled={busy} onClick={() => { setRevision(n => n + 1); if (scope === "mine") onRefresh(); }}><Icon name="refresh" className={busy ? "spinning" : ""} />{busy ? "Updating…" : "Refresh"}</button></div>
    <div className="news-toolbar">
      <div className="segmented news-scope-switch" role="group" aria-label="Vault scope"><button className={scope === "mine" ? "active" : ""} aria-pressed={scope === "mine"} onClick={() => { setScope("mine"); setLimit(10); }}>My vaults</button><button className={scope === "all" ? "active" : ""} aria-pressed={scope === "all"} onClick={() => { setScope("all"); setLimit(10); }}>All vaults</button></div>
      <label className="news-view-select"><span className="sr-only">News view</span><select aria-label="News view" value={mode} onChange={e => { setMode(e.target.value as Mode); setLimit(10); }}>{MODES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {mode === "updates" && <div className="segmented news-period-switch" role="group" aria-label="News time period"><button className={window === "1d" ? "active" : ""} aria-pressed={window === "1d"} onClick={() => { setWindow("1d"); setLimit(10); }}>24h</button><button className={window === "7d" ? "active" : ""} aria-pressed={window === "7d"} onClick={() => { setWindow("7d"); setLimit(10); }}>7 days</button></div>}
      <button className="button news-filter-toggle" aria-expanded={filtersOpen} aria-controls="vault-news-filters" onClick={() => setFiltersOpen(v => !v)}><Icon name="filters" />Filters{filterCount ? ` (${filterCount})` : ""}</button>
    </div>
    {filtersOpen && <div className="news-filter-panel" id="vault-news-filters">
      <label>Protocol<select aria-label="Protocol" value={protocol} onChange={e => { setProtocol(e.target.value); setLimit(10); }}><option value="all">All protocols</option>{protocols.map(p => <option key={p} value={p}>{PROTOCOL_LABELS[p]}</option>)}</select></label>
      <label>Network<select aria-label="Network" value={network} onChange={e => { setNetwork(e.target.value); setLimit(10); }}><option value="all">All networks</option>{networks.map(n => <option key={n} value={n}>{n}</option>)}</select></label>
      <button className="text-button" disabled={!filterCount} onClick={resetFilters}>Clear filters</button>
    </div>}
    {!filtersOpen && !!filterCount && <p className="news-active-filters">{[protocol !== "all" && PROTOCOL_LABELS[protocol as WatchedVault["protocol"]], network !== "all" && network].filter(Boolean).join(" · ")} <button className="text-button" onClick={resetFilters}>Clear filters</button></p>}

    {mode === "updates" ? <section aria-label="Vault rate changes">
      <p className="news-feed-note">{scope === "mine" ? "Your saved vaults, ordered by the largest recorded rate change." : <>Biggest rate moves reported by DeFiLlama{currentNews ? ` · Received ${age(currentNews.fetchedAt, now)}` : ""}.</>}</p>
      {scope === "all" && delayedNews && <p className="notice notice-warning" role="status">{currentNews ? "These are older updates. The source could not refresh." : "Updates are unavailable right now. Try Refresh."}</p>}
      {scope === "all" && !currentNews && newsBusy && <p className="empty-inline" role="status">Loading vault updates…</p>}
      {!!updates.length && <VaultNewsUpdates rows={updates.slice(0, limit)} window={window} />}
      {updates.length > limit && <button className="button" onClick={() => setLimit(n => n + 10)}>Show more updates</button>}
      {!updates.length && (scope === "mine" || !!currentNews) && <div className="empty-inline"><p>{scope === "mine" && !personal.length ? "No saved variable-rate vaults yet. Add a vault to follow its changes here." : filterCount ? "No updates match these filters." : "No qualifying rate changes reported for this period."}</p>{filterCount ? <button className="text-button" onClick={resetFilters}>Clear filters</button> : scope === "mine" ? <button className="text-button" onClick={() => setScope("all")}>Explore all vaults</button> : null}</div>}
      <p className="table-note">{scope === "mine" ? "Changes compare readings saved on this device around the selected date. History builds while Vault Watch is open; missing history does not mean the rate stayed the same. Smaller moves are included for your vaults." : "Shows rate moves of at least 1 percentage point for pools with $1 million or more in vault value. Covers Morpho, Yearn, Beefy, Aave and Compound."} pp means percentage points. Higher yield does not mean lower risk.</p>
    </section> : <section aria-label={`${MODES.find(([id]) => id === mode)![1]} ranking`}>
      <p className="news-feed-note">{mode === "biggest" ? "Ranked by vault value (TVL) in USD." : mode === "liquidity" ? "Ranked by reported funds available to withdraw in USD." : "Ranked by reported yearly yield (APY)."}{scope === "mine" ? " Saved vaults only." : ""}</p>
      {(rankFailed || !!report?.unavailable.length) && <p className="notice notice-warning" role="status">{rankFailed ? "Rankings could not refresh." : `No fresh data from ${report!.unavailable.join(", ")}.`} Rankings may be incomplete.</p>}
      {mode === "liquidity" && <p className="news-scope">Available-liquidity data currently covers Morpho. Other sources do not report this amount.</p>}
      {mode !== "liquidity" && ranked.some(v => v.liquidityUsd == null) && <p className="news-scope">“Not reported” means the source does not provide withdrawal liquidity. It does not mean zero.</p>}
      {!report && rankBusy && <p className="empty-inline" role="status">Loading vault rankings…</p>}
      {ranked.length > 0 && <><div className="news-rank-columns" aria-hidden="true"><span>Vault</span><span>Yearly yield</span><span>Vault value (TVL)</span><span>Liquidity</span><span /></div><ol className="news-rank-list">{ranked.slice(0, limit).map((vault, index) => {
        const key = vaultKey(vault), added = watched.has(key), link = vaultLink(vault);
        return <li key={key} className="news-rank-row"><div className="news-rank-identity"><span className="news-rank-number">{index + 1}</span><div><button className="vault-name" onClick={() => onDetails(vault, vault)}>{vault.name}</button><p className="vault-meta">{PROTOCOL_LABELS[vault.protocol]} · {newsNetwork(networkLabel(vault))}{vault.morphoVersion ? ` · ${vault.badge}` : ""}</p>{link && <a className="news-source" href={link.url} target="_blank" rel="noopener noreferrer">{sourceName(vault)} <Icon name="arrow" /></a>}</div></div>
          <div className={`simple-vault-metric ${mode === "yield" ? "ranked-metric" : ""}`}><span className="mobile-metric-label">Yearly yield</span><strong>{formatRate(vault.netApyPct)}</strong><small>{rateLabel(vault.rateType)}</small></div>
          <div className={`simple-vault-metric ${mode === "biggest" ? "ranked-metric" : ""}`}><span className="mobile-metric-label">Vault value (TVL)</span><strong>{formatMoney(vault.tvlUsd)}</strong></div>
          <div className={`simple-vault-metric ${mode === "liquidity" ? "ranked-metric" : ""}`}><span className="mobile-metric-label">Liquidity</span>{vault.liquidityUsd == null ? <span className="not-reported">Not reported</span> : <strong>{formatMoney(vault.liquidityUsd)}</strong>}</div>
          <button className={added ? "button button-muted" : "button"} disabled={added} onClick={() => onAdd(vault)} aria-label={`${added ? "Added" : "Add"} ${vault.name} on ${networkLabel(vault)} ${vault.badge} ${PROTOCOL_LABELS[vault.protocol]}`}><Icon name={added ? "check" : "plus"} />{added ? "Added" : "Add"}</button>
        </li>;
      })}</ol>{ranked.length > limit && <button className="button" onClick={() => setLimit(n => n + 10)}>Show more vaults</button>}</>}
      {report && !ranked.length && <div className="empty-inline"><p>No fresh qualifying vaults match this view.</p>{filterCount > 0 && <button className="text-button" onClick={resetFilters}>Clear filters</button>}</div>}
      <p className="table-note">Covers supported vaults and lending pools with at least $50,000 in vault value. {mode === "yield" ? "Includes APY from 0% to 100%; APR and unconfirmed rate types are excluded. " : ""}TVL includes price changes and earnings as well as deposits and withdrawals. Larger vaults or higher yields do not mean lower risk.{report ? ` Data checked ${age(report.checkedAt, now)}.` : ""}</p>
    </section>}
    <NewsUpdateDetails item={selectedUpdate?.item ?? null} fetchedAt={selectedUpdate?.fetchedAt ?? 0} stale={!!selectedUpdate && (selectedUpdate.stale || now - selectedUpdate.fetchedAt > STALE_AFTER_MS)} window={selectedUpdate?.window ?? window} now={now} onClose={() => setSelectedUpdate(null)} />
  </section>;
}
