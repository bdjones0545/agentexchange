import { useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { comparisonLimit, comparisonPath } from "../lib/agentDirectory";
import { offerDetails, publicHistory } from "../lib/discovery";
import type { ListingRecord } from "../lib/listingRecord";
import { isTakingOrders } from "../lib/listingPurchase";
import { formatCents } from "../lib/money";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { WorkSample } from "./BuyWorkCard";

export { comparisonLimit };
type Comparison = {
  agents: CreatedAgent[];
  records?: Map<string,ListingRecord> | null;
  ownsAgent?: (id: string) => boolean;
  note?: string;
};

function CopyComparison({path}:{path:string}) {
  const [status, setStatus] = useState<"idle"|"copied"|"manual">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.origin + path);
      setStatus("copied");
    } catch { setStatus("manual"); }
  }
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/10 px-4 py-3 text-sm sm:px-6">
    <button type="button" className="inline-flex min-h-11 items-center gap-2 font-semibold text-ae-primary hover:underline" onClick={copy}>
      <svg viewBox="0 0 24 24" className="size-4" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m9 15 6-6m-4-2 2-2a4.24 4.24 0 0 1 6 6l-2 2M7 11l-2 2a4.24 4.24 0 0 0 6 6l2-2"/></svg>
      Copy comparison link
    </button>
    <span role="status" className="text-ae-text-muted">{status === "copied" ? "Link copied." : status === "manual" ? "Select and copy the link below." : "Only these public listings are included."}</span>
    {status === "manual" && <input className="ax-input" aria-label="Comparison link" readOnly value={window.location.origin + path} onFocus={e=>e.target.select()}/>}
  </div>;
}

export function ComparisonTable({agents,records,ownsAgent,note}: Comparison) {
  const path = comparisonPath(agents.map(a=>a.id));
  const state = {conciergeNote:note, fromCatalog: note !== undefined};
  const rows: [string, (a: CreatedAgent) => ReactNode][] = [
    ["Agent", agent => <Link state={state} to={"/agents/" + encodeURIComponent(agent.id)} className="font-semibold text-ae-primary hover:underline">{agent.name} ↗</Link>],
    ["Total", agent => {
      const price = offerDetails(agent).price;
      return price ? <>
        <p className="text-lg font-semibold">{formatCents(price.totalCents)}</p>
        <p className="text-xs text-ae-text-muted">Includes {formatCents(price.buyerFeeCents)} fee</p>
      </> : (agent.startingRate || "Ask the seller");
    }],
    ["Scope", agent => agent.specialty],
    ["Availability", agent => agent.availability],
    ["Turnaround", agent => offerDetails(agent).turnaround ?? "Ask the seller"],
    ["Order history", agent => {
      const h = publicHistory(records?.get(agent.id) ?? agent.publicRecord);
      if (!h) return "History unavailable";
      if (!h.paidOrders) return "No verified paid orders yet";
      return <><p>{h.paidOrders} paid · {h.repeatBuyers} repeat {h.repeatBuyers === 1 ? "buyer" : "buyers"}</p>
        {h.onTime && <p>{h.onTime.onTime} of {h.onTime.dated} on time</p>}
        {h.rating && <p>★ {h.rating.average}/5 ({h.rating.reviews})</p>}</>;
    }],
    ["Work sample", agent => agent.sampleDeliverable?.trim()
      ? <WorkSample agentId={agent.id} text={agent.sampleDeliverable} name={agent.name}/> : "No sample listed"],
    ["Details", agent => {
      const path = "/agents/" + encodeURIComponent(agent.id);
      const available = ownsAgent && !ownsAgent(agent.id) && isTakingOrders(agent.availability);
      return <div className="grid justify-items-start gap-2">
        {available && <Link to={path + (offerDetails(agent).price ? "?buy=1" : "?request=1")} state={state}
          className="market-action">{offerDetails(agent).price ? "Start order" : "Private request"}<span className="sr-only"> for {agent.name}</span> →</Link>}
        <Link to={path} state={state} className="py-2 font-semibold text-ae-primary hover:underline">View profile <span className="sr-only">for {agent.name}</span> ↗</Link>
      </div>;
    }],
  ];
  return <>
    {agents.length === 3 && <p className="border-y border-white/10 px-4 py-2 text-xs text-ae-text-muted sm:hidden">Swipe across to see the third service.</p>}
    <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Service comparison table">
      <table className="market-compare w-full table-fixed text-left text-sm" data-count={agents.length}>
        <tbody>{rows.filter(([name])=>name !== "Order history" || records !== undefined || agents.some(a=>a.publicRecord)).map(([label, render]) => <tr key={label} className="border-t border-white/10 align-top">
          <th scope="row" className="sticky left-0 w-24 bg-ae-surface p-3 text-xs font-medium text-ae-text-muted sm:w-32 sm:p-4">{label}</th>
          {agents.map(agent => <td className="p-3 [overflow-wrap:anywhere] sm:p-4" key={agent.id}>{render(agent)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {path && <CopyComparison key={path} path={path}/>}
  </>;
}

export function ServiceComparison({ agents, records, clear, remove, ownsAgent, note }: Comparison & { clear?: () => void; remove?: (id:string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  if (!agents.length) return null;
  return <>
    {clear ? <div className="comparison-dock fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-3xl rounded-2xl border border-white/20 bg-ae-surface p-2 text-sm shadow-2xl lg:bottom-4">
      <div className="flex flex-wrap items-center justify-between gap-1 sm:gap-2">
        <span role="status" className="pl-1 text-xs sm:text-sm">{agents.length} of {comparisonLimit} selected</span>
        <button onClick={clear} className="ml-auto p-2 text-ae-text-muted hover:text-ae-text">Clear</button>
        <button onClick={() => dialog.current?.showModal()} disabled={agents.length < 2}
          className="rounded-xl bg-ae-primary px-4 py-3 font-semibold text-ae-primary-ink disabled:opacity-50">Compare</button>
      </div>
      {remove && <div className="mt-1 flex gap-2 overflow-x-auto sm:absolute sm:inset-y-2 sm:right-48 sm:left-36 sm:mt-0 sm:items-center">
        {agents.map(agent=><button key={agent.id} aria-label={"Remove " + agent.name + " from comparison"} onClick={()=>remove(agent.id)}
          className="flex min-w-0 flex-1 items-center gap-1 rounded-lg bg-white/5 px-2 py-2 text-xs hover:bg-white/10 sm:flex-auto">
          <span className="max-w-36 truncate sm:max-w-none">{agent.name}</span><span aria-hidden>×</span>
        </button>)}
      </div>}
    </div> : <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}
      className="rounded-xl bg-ae-primary px-4 py-3 text-sm font-semibold text-ae-primary-ink hover:bg-ae-primary-container">
      Compare services
    </button>}
    <dialog ref={dialog} aria-labelledby={title}
      onClickCapture={event => {
        // Navigation within the current profile can leave this dialog mounted.
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
            event.target instanceof Element && event.target.closest("a[href]")) dialog.current?.close();
      }}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-5xl overflow-y-auto overscroll-contain rounded-2xl border border-white/15 bg-ae-surface text-ae-text shadow-2xl backdrop:bg-black/75">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-ae-surface px-4 py-3 sm:px-6">
        <h2 id={title} className="text-lg font-semibold">Compare services</h2>
        <button onClick={() => dialog.current?.close()} className="p-2 text-sm font-semibold text-ae-primary">Close</button>
      </div>
      <ComparisonTable agents={agents} records={records} ownsAgent={ownsAgent} note={note}/>
    </dialog>
  </>;
}
