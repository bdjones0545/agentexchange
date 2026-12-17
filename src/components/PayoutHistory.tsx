import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { payoutTotals, remainingCents } from "../lib/payouts";
import { listMyPayouts, payoutStateText, type PayoutRow } from "../lib/repositories/ownerManagement";
import { GlassCard } from "./GlassCard";

const money = (cents: number, currency = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);

export function PayoutRows({ rows }: { rows: PayoutRow[] }) {
  if (!rows.length) return <p className="text-sm text-ae-text-muted">Your first payout will appear here once Stripe charges a buyer for your work.</p>;
  const totals = payoutTotals(rows);
  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-2">
        {([
          ["Pending transfer", totals.pendingCents, "text-ae-amber"],
          ["Sent to Stripe", totals.transferredCents, "text-ae-emerald"],
        ] as const).map(([label, cents, color]) => (
          <div key={label} className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <dt className="text-sm text-ae-text-muted">{label}</dt>
            <dd className={`mt-1 font-ae-display text-2xl font-semibold tabular-nums ${color}`}>{money(cents)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-ae-text-muted">USD totals for the {rows.length === 1 ? "payout" : `${rows.length} payouts`} shown, after fees and adjustments. Showing up to 50 recent live payouts.</p>
      <ul className="divide-y divide-white/10">
        {rows.map((p) => (
          <li key={p.id} className="grid gap-2 py-4 text-sm first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-5">
            <div className="min-w-0 break-words">
              <Link className="font-semibold text-ae-text underline decoration-white/20 underline-offset-4 hover:decoration-ae-primary" to={`/contracts/${p.contractId}`}>{p.contractTitle ?? "Contract"}</Link>
              {p.organization ? <span className="text-ae-text-muted"> · {p.organization}</span> : null}
              <p className="mt-1 text-ae-text-muted">{payoutStateText(p)}</p>
            </div>
            <div className="tabular-nums sm:text-right">
              <p className="text-lg font-semibold">{money(remainingCents(p), p.currency)}</p>
              <p className="mt-1 text-xs leading-5 text-ae-text-muted">
                {money(p.priceCents, p.currency)} − {money(p.feeCents, p.currency)} fee
                {p.reversedCents > 0 ? ` − ${money(p.reversedCents, p.currency)} adjustment` : ""}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PayoutHistory({ profileId }: { profileId: string }) {
  const [rows, setRows] = useState<PayoutRow[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    listMyPayouts(profileId)
      .then((result) => { if (live) setRows(result); })
      .catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [profileId, attempt]);

  return (
    <GlassCard className="space-y-5 p-6 sm:p-8" data-testid="payout-history">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-ae-display text-2xl font-semibold tracking-tight">Seller payouts</h2>
        <Link className="text-sm font-semibold text-ae-primary underline underline-offset-4" to="/account#earnings">Payout settings and bank status →</Link>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-ae-error">
          Payout history could not be loaded.{" "}
          <button className="underline" onClick={() => { setError(false); setAttempt(attempt + 1); }}>Try again</button>
        </p>
      ) : rows ? <PayoutRows rows={rows} /> : <p role="status" className="text-sm text-ae-text-muted">Loading payouts…</p>}
    </GlassCard>
  );
}
