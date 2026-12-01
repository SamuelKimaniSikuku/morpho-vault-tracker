import { useId, useState } from "react";
import type { VaultInsights } from "./vault-insights";
import { age, formatRate } from "./ui";
import { estimateEarnings, hasThirtyDayHistory, parseDeposit, snapshotIsFresh, type VaultYieldData } from "./vault-yield";

function tokenAmount(value: number, asset: string) {
  if (value !== 0 && Math.abs(value) < 1e-8) return `${value < 0 ? "−" : ""}<0.00000001 ${asset}`;
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 }).format(value)} ${asset}`;
}
function feeLabel(value: number) { return value > 0 && value < .01 ? "<0.01%" : formatRate(value); }

export function EarningsCalculator({ asset, currentApy, averageApy }: { asset: string; currentApy: number | null; averageApy: number | null }) {
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState(30);
  const [basis, setBasis] = useState("current");
  const id = useId(), deposit = parseDeposit(amount), apy = basis === "current" ? currentApy : averageApy;
  const estimate = estimateEarnings(deposit, apy, days);
  return <section className="earnings-calculator" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>Estimate earnings</h3>
    <div className="earnings-inputs">
      <label htmlFor={`${id}-amount`}>Amount in {asset}<input id={`${id}-amount`} type="number" inputMode="decimal" min="0" max="1000000000000" step="any" placeholder="Enter an amount" value={amount} onChange={e => setAmount(e.target.value)} aria-invalid={!!amount && deposit === null} /></label>
      <label htmlFor={`${id}-days`}>Time period<select id={`${id}-days`} aria-label="Time period" value={days} onChange={e => setDays(Number(e.target.value))}><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>1 year</option></select></label>
      <label htmlFor={`${id}-basis`}>Rate to use<select id={`${id}-basis`} aria-label="Rate to use" value={basis} onChange={e => setBasis(e.target.value)}><option value="current">Current APY</option><option value="average">30-day APY</option></select></label>
    </div>
    <p className="glance-note">{apy === null ? "A fresh rate is not available for this option. Try the other rate or refresh the details." : `Using ${formatRate(apy)} APY, after fees and excluding rewards.`}</p>
    <div className="earnings-output" aria-live="polite" aria-atomic="true">
      {estimate ? <><div><span>Estimated gain / loss</span><strong>{estimate.earnings > 0 ? "+" : ""}{tokenAmount(estimate.earnings, asset)}</strong></div><div><span>Estimated balance</span><strong>{tokenAmount(estimate.balance, asset)}</strong></div></> : <p className="glance-note">{!amount ? "Enter an amount to see an estimate." : deposit === null ? "Enter a valid, non-negative amount within the supported range." : "An estimate is not available for this rate."}</p>}
    </div>
    <p className="glance-note">Assumes the selected APY stays constant and earnings compound. Vault fees are already included and are not deducted again. Excludes rewards, gas, taxes and changes in token price. Rates can change and losses are possible.</p>
  </section>;
}

export function VaultYieldDetails({ asset, insights, data, busy, detailsStale, now, onRetry }: {
  asset: string; insights?: VaultInsights; data?: VaultYieldData; busy: boolean; detailsStale: boolean; now: number; onRetry?: () => void;
}) {
  const average = data?.average, fees = data?.fees;
  const enoughHistory = hasThirtyDayHistory(insights?.createdAt, now);
  const averageValue = enoughHistory ? average?.data ?? null : null;
  // The parent clock ticks periodically; newly received snapshots may be newer than that tick.
  const checkAt = Math.max(now, average?.fetchedAt ?? 0, fees?.fetchedAt ?? 0, insights?.live.fetchedAt ?? 0);
  const currentFresh = !detailsStale && snapshotIsFresh(insights?.live, checkAt);
  const averageFresh = snapshotIsFresh(average, checkAt);
  const currentBase = insights?.live.baseApyPct ?? null;
  const oldData = (!!average && !averageFresh) || (!!fees && !snapshotIsFresh(fees, checkAt));
  return <details className="simple-disclosure yield-details"><summary>Yield, fees &amp; earnings</summary>
    {busy && !data && <p className="glance-note" role="status">Checking yield history and fees…</p>}
    {oldData && <p className="notice notice-warning">Some yield history or fee information is from an older reading.</p>}
    {detailsStale && <p className="notice notice-warning">The current yield breakdown is from an older reading.</p>}
    <h3>Understand the yield</h3>
    <dl className="glance-controls">
      <div><dt>Current net APY, including rewards</dt><dd>{insights?.live.netApyPct == null ? "Not available" : formatRate(insights.live.netApyPct)}</dd></div>
      <div><dt>Current net APY, excluding rewards</dt><dd>{currentBase === null ? "Not available" : formatRate(currentBase)}</dd></div>
      <div><dt>30-day net APY, excluding rewards</dt><dd>{!enoughHistory ? "Not enough history yet" : averageValue === null ? "Not available" : formatRate(averageValue)}</dd></div>
    </dl>
    <p className="glance-note">The 30-day rate annualizes the vault’s share-price return over the past month, after fees. Compare it with the current rate excluding rewards. Extra token rewards may need to be claimed and can end.</p>
    <h3>Vault fees</h3>
    <dl className="glance-controls">
      <div><dt>Performance fee</dt><dd>{fees?.data.performancePct == null ? "Not available" : `${feeLabel(fees.data.performancePct)} of interest earned`}</dd></div>
      <div><dt>Management fee</dt><dd>{fees?.data.version === "v1" ? "Not charged at V1 vault level" : fees?.data.managementPct == null ? "Not available" : `${feeLabel(fees.data.managementPct)} of assets per year`}</dd></div>
    </dl>
    <p className="glance-note">These are the vault’s own fees. Underlying investments can have their own charges. Net APY already reflects the fees used in Morpho’s calculation.</p>
    {!!data?.failed && <p className="glance-note">Some yield or fee data could not refresh. <button className="text-button" onClick={onRetry} disabled={busy}>{busy ? "Checking…" : "Try again"}</button></p>}
    <EarningsCalculator asset={asset} currentApy={currentFresh ? currentBase : null} averageApy={averageFresh ? averageValue : null} />
    <p className="glance-received">Morpho · Current breakdown received {age(insights?.live.fetchedAt, now)} · 30-day data received {age(average?.fetchedAt, now)} · Fees received {age(fees?.fetchedAt, now)}</p>
  </details>;
}
