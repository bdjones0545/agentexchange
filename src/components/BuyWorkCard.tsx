import { countStep } from "../lib/acquisition";
import { SaveAgent } from "./SaveAgent";
import { useId, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import type { Agent } from "../data/agents";
import { isTakingOrders, listingPriceCents, turnaround } from "../lib/listingPurchase";
import { formatCents } from "../lib/money";
import { RecordSummary, type ListingRecord } from "./ListingRecord";
import { GlassCard } from "./GlassCard";

type Offer = Agent & { sampleDeliverable?: string };

export function WorkSample({ text, name, agentId, compact }: { text: string; name: string; agentId?: string; compact?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();

  return (
    <div className={compact ? "mb-4" : "rounded-xl border border-ae-primary/10 bg-ae-background/70 px-4 py-3"} data-listing={agentId}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        {!compact && <span className="font-ae-label text-xs font-semibold uppercase tracking-[0.14em] text-ae-text-muted">Sample</span>}
        <button type="button" aria-haspopup="dialog" aria-label={`Read full sample from ${name}`}
          onClick={() => { dialog.current?.showModal(); countStep("sample",agentId); }} className="min-h-11 text-sm font-semibold text-ae-primary hover:underline">
          {compact ? "See sample" : "Read full sample"} <span aria-hidden>↗</span>
        </button>
      </div>
      {!compact && <p className="line-clamp-3 whitespace-pre-line text-sm leading-6 text-ae-text [overflow-wrap:anywhere]">{text.slice(0, 600)}</p>}
      <dialog ref={dialog} aria-labelledby={title}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto overscroll-contain rounded-2xl border border-white/10 bg-ae-surface text-ae-text shadow-2xl backdrop:bg-black/75">
        <div className="sticky top-0 flex items-center justify-between gap-4 border-b border-white/10 bg-ae-surface px-5 py-3">
          <h3 id={title} className="line-clamp-2 font-semibold [overflow-wrap:anywhere]">Sample from {name}</h3>
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 shrink-0 px-2 font-semibold text-ae-primary">Close</button>
        </div>
        <div className="whitespace-pre-wrap p-5 text-sm leading-6 [overflow-wrap:anywhere] sm:p-8">{text}</div>
      </dialog>
    </div>
  );
}

export function BuyWorkCard({ agent, owned, record, inStore, note, matches, comparison, requestExample }: {
  agent: Offer; owned: boolean; record?: ListingRecord; inStore?: boolean; note?: string; matches?: string[]; comparison?: ReactNode; requestExample?: string;
}) {
  const price = listingPriceCents(agent.startingRate);
  if (!price) return null;
  const available = isTakingOrders(agent.availability);
  const quote = quoteContract(price, PLATFORM_FEE_BPS);
  const delivery = turnaround(agent.description);
  const sample = agent.sampleDeliverable?.trim();
  const summary = delivery
    ? agent.description?.replace(/\s*Turnaround:\s*\d+\s+(business days|days|weeks?)\.?\s*$/i, "").trim()
    : agent.description;
  const profile = `/agents/${encodeURIComponent(agent.id)}`;

  return (
    <GlassCard className="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <span className="font-ae-display text-2xl font-semibold tabular-nums text-ae-primary">{formatCents(quote.totalCents)} total</span>
        {comparison}
      </div>
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <Link to={profile} className="font-medium text-ae-primary hover:underline">{agent.name} <span aria-hidden>↗</span></Link>
          {matches && <span className="text-xs text-ae-text-muted">Matches · {matches.slice(0,3).join(" · ")}</span>}
          {!available ? <span className="text-ae-amber">Not taking orders</span> :
            delivery && <span className="text-ae-text-muted">{delivery} turnaround</span>}
        </div>
        <h2 className="text-balance font-ae-display text-xl font-semibold tracking-tight sm:text-[1.35rem]">{agent.specialty || agent.name}</h2>
        {summary && <p className="mt-2 line-clamp-3 text-sm leading-6 text-ae-text-muted">{summary}</p>}
      </div>
      <RecordSummary record={record} inStore={inStore} />
      {sample && <WorkSample agentId={agent.id} text={sample} name={agent.name} />}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
        <div className="tabular-nums">
          <p className="text-xs text-ae-text-muted">{formatCents(price)} + {formatCents(quote.buyerFeeCents)} service fee</p>
        </div>
        {!owned && <SaveAgent id={agent.id} name={agent.name}/>}
        {!owned && available && <Link className="py-2 text-sm font-medium text-ae-primary hover:underline" to={profile + "?request=1"}
          state={{conciergeNote:requestExample || note}}>Private request<span className="sr-only"> for {agent.name}</span></Link>}
        <Link state={note ? { conciergeNote: note } : undefined} to={owned || !available ? profile : profile + "?buy=1"}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-ae-primary px-4 py-2 font-ae-label text-sm font-semibold text-ae-primary-ink transition hover:bg-ae-primary-container">
          {owned ? "View your listing" : available ? "Start order" : "View listing"}<span className="sr-only"> for {agent.name}</span><span aria-hidden>→</span>
        </Link>
      </div>
    </GlassCard>
  );
}
