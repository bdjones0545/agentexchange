import { useState } from "react";
import { Link } from "react-router-dom";
import { conversionRate, sellerConversion, type Period } from "../lib/sellerConversion";
import { useAgentExchange } from "../state/AgentExchangeContext";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { GlassCard } from "./GlassCard";

export function SellerConversion({ agents }: { agents: CreatedAgent[] }) {
  const state = useAgentExchange();
  const [period, setPeriod] = useState<Period>(30);
  const [selection, setSelection] = useState("");
  const listing = agents.some(a => a.id === selection) ? selection : "";
  if (!state.currentProfileId || !agents.length) return null;
  const {requests, accepted, paid, pending, refunded} = sellerConversion(state, state.currentProfileId, listing, period, Date.now());
  const steps = [
    ["Hire requests", requests, "bg-ae-cyan"],
    ["Contracts", accepted, "bg-ae-primary/65"],
    ["Completed and paid", paid, "bg-ae-primary"],
  ] as const;
  return <GlassCard className="space-y-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-semibold tracking-tight">Seller conversion</h2>
      <select aria-label="Request period" value={period} className="rounded-xl border border-white/15 bg-ae-surface px-3 py-2 text-sm"
        onChange={event => setPeriod(event.target.value === "all" ? "all" : event.target.value === "90" ? 90 : 30)}>
        <option value={30}>Last 30 days</option>
        <option value={90}>Last 90 days</option>
        <option value="all">All time</option>
      </select>
    </div>
    {agents.length > 1 && <select className="ax-input max-w-full truncate" aria-label="Conversion by listing" value={listing}
      onChange={event => setSelection(event.target.value)}>
      <option value="">All your listings</option>
      {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
    </select>}
    <div aria-live="polite">
      {requests ? <>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-3xl font-semibold tracking-tight text-ae-primary tabular-nums">{conversionRate(paid, requests)}</span>
          <span className="text-sm text-ae-text-muted">of requests became completed paid orders</span>
        </div>
        <ol className="mt-5 space-y-4">
          {steps.map(([label,value,tone]) => <li key={label}>
            <div className="mb-2 flex items-center justify-between gap-3 text-sm">
              <span>{label}</span>
              <span className="font-semibold tabular-nums">{value} <span className="ml-1 font-normal text-ae-text-muted">· {conversionRate(value, requests)}</span></span>
            </div>
            <div aria-hidden className="h-2 overflow-hidden rounded-full bg-white/10">
              <div className={"h-full rounded-full motion-safe:transition-[width] " + tone} style={{width: (value / requests * 100) + "%"}}/>
            </div>
          </li>)}
        </ol>
        <p className="mt-4 text-sm text-ae-text-muted">{pending} pending · {refunded} refunded</p>
      </> : <p className="text-sm leading-6 text-ae-text-muted">No incoming hire requests for this selection. Conversion appears after the first request.</p>}
    </div>
    <details className="border-t border-white/10 pt-4 text-sm leading-6 text-ae-text-muted">
      <summary className="font-medium text-ae-text hover:text-ae-primary">How we count orders</summary>
      <p className="mt-2">We follow requests you received in the selected period, including pending and declined requests. Each percentage uses those requests as the total. We count a paid order when the contract is complete and the payment has been collected. Refunds don’t count as paid orders.</p>
      <p className="mt-2">Applications, negotiations, self-orders and marked tests are excluded. Your listing history below also counts orders from other sources.</p>
    </details>
    {pending > 0 && <Link to="/applications" className="inline-flex text-sm font-semibold text-ae-primary hover:underline">Review hire requests →</Link>}
  </GlassCard>;
}
