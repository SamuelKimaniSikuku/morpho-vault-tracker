import type { Protocol, LiveState } from "./types";
import { newsNetwork, type NewsItem, type NewsWindow } from "./news";
import { Dialog, Icon, PROTOCOL_LABELS, formatMoney, formatRate, rateLabel, age } from "./ui";
import { poolLink } from "./sources";

export interface UpdateRow {
  id: string; name: string; context?: string | null; protocol: Protocol; network: string;
  apyPct: number | null; rateType: LiveState["rateType"]; changePp: number | null;
  tvlUsd: number | null; stale?: boolean; previousAt?: number | null; previousRate?: number | null;
  sourceUrl?: string; onOpen: () => void;
}
function changeLabel(value: number) {
  const amount = Math.abs(value);
  if (value === 0) return "No change";
  return `${value > 0 ? "↑" : "↓"} ${amount < .01 ? "<0.01" : amount.toFixed(2)} pp`;
}
export function VaultNewsUpdates({ rows, window }: { rows: UpdateRow[]; window: NewsWindow }) {
  const period = window === "1d" ? "24h" : "7 days";
  return <>
    <div className="news-update-columns" aria-hidden="true"><span>Vault / pool</span><span>Yearly rate</span><span>Change · {period}</span></div>
    <ul className="news-updates">{rows.map(row => <li key={row.id} className="news-update-row">
      <div className="news-update-identity">
        <button className="vault-name" onClick={row.onOpen} aria-label={`View details for ${row.name}`} title={row.name}>{row.name}</button>
        <p className="vault-meta">{PROTOCOL_LABELS[row.protocol]} · {newsNetwork(row.network)}{row.context ? ` · ${row.context}` : ""}</p>
        <p className="meta">Vault value {row.tvlUsd === null ? "not reported" : formatMoney(row.tvlUsd)}{row.stale ? " · Older reading" : ""}{row.sourceUrl && <a className="news-source" href={row.sourceUrl} target="_blank" rel="noopener noreferrer">Source <Icon name="arrow" /></a>}</p>
      </div>
      <div className="news-update-rate"><span className="mobile-metric-label">Yearly rate</span><strong>{formatRate(row.apyPct)}</strong><small>{rateLabel(row.rateType)}</small></div>
      <div className={`news-update-change ${row.changePp === null || row.changePp === 0 ? "" : row.changePp > 0 ? "up" : "down"}`}>
        <span className="mobile-metric-label">Change · {period}</span>
        {row.changePp === null ? <span className="not-reported">{row.stale ? "Awaiting fresh data" : "History not available"}</span> : <>
          <strong aria-label={`${row.changePp !== 0 && Math.abs(row.changePp) < .01 ? "Less than 0.01" : Math.abs(row.changePp).toFixed(2)} percentage points ${row.changePp < 0 ? "lower" : row.changePp > 0 ? "higher" : "change"}`}>{changeLabel(row.changePp)}</strong>
          <small>{row.previousAt && row.previousRate != null ? <span title={`Compared with ${new Date(row.previousAt).toLocaleString()}`}>From {formatRate(row.previousRate)} · {new Date(row.previousAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span> : `over ${period}`}</small>
        </>}
      </div>
    </li>)}</ul>
  </>;
}

export function NewsUpdateDetails({ item, fetchedAt, stale, window, now, onClose }: {
  item: NewsItem | null; fetchedAt: number; stale: boolean; window: NewsWindow; now: number; onClose: () => void;
}) {
  return <Dialog open={!!item} title={item?.name ?? "Rate update"} onClose={onClose} wide className="vault-details-dialog">
    {item && <div className="vault-glance">
      <p className="vault-meta">{PROTOCOL_LABELS[item.protocol]} · {newsNetwork(item.network)}{item.context ? ` · ${item.context}` : ""}</p>
      <div className="glance-metrics"><section><span>Yearly yield</span><strong>{formatRate(item.apyPct)}</strong><p>APY reported by DeFiLlama</p></section><section><span>Change · {window === "1d" ? "24h" : "7 days"}</span><strong className="news-detail-change">{changeLabel(item.changePp)}</strong><p>pp means percentage points</p></section></div>
      {stale && <p className="notice notice-warning">This is an older reading. Fresh data could not be loaded.</p>}
      <dl className="glance-controls"><div><dt>Vault value (TVL)</dt><dd>{formatMoney(item.tvlUsd)}</dd></div><div><dt>Withdrawal liquidity</dt><dd>Not reported in this feed</dd></div></dl>
      <p className="glance-note">Investment and curator details are not available for this feed entry. Open a saved vault or a vault in the rankings to see supported details.</p>
      <p className="glance-note">Vault value includes changes in asset prices and earnings. It is not the amount available to withdraw. A higher yield does not mean lower risk.</p>
      <p className="glance-received">DeFiLlama · Received {age(fetchedAt, now)}</p>
      <a className="button" href={poolLink(item.id)} target="_blank" rel="noopener noreferrer">View source on DeFiLlama <Icon name="arrow" /></a>
    </div>}
  </Dialog>;
}
