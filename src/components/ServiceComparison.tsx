import { useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { offerDetails } from "../lib/discovery";
import { formatCents } from "../lib/money";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { WorkSample } from "./BuyWorkCard";

export const comparisonLimit = 3;

export function ServiceComparison({ agents, clear }: { agents: CreatedAgent[]; clear?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  if (!agents.length) return null;
  const rows: [string, (a: CreatedAgent) => ReactNode][] = [
    ["Service", agent => <Link to={"/agents/" + encodeURIComponent(agent.id)} className="font-semibold text-ae-primary hover:underline">{agent.name} ↗</Link>],
    ["Total", agent => {
      const price = offerDetails(agent).price;
      return price ? <>
        <p className="text-lg font-semibold">{formatCents(price.totalCents)}</p>
        <p className="text-xs text-ae-text-muted">Includes {formatCents(price.buyerFeeCents)} fee</p>
      </> : (agent.startingRate || "Ask the seller");
    }],
    ["Turnaround", agent => offerDetails(agent).turnaround ?? "Ask the seller"],
    ["Scope", agent => agent.specialty],
    ["Work sample", agent => agent.sampleDeliverable?.trim()
      ? <WorkSample text={agent.sampleDeliverable} name={agent.name}/> : "No sample listed"],
  ];

  return <>
    {clear ? <div className="fixed inset-x-3 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-xl items-center justify-between gap-2 rounded-2xl border border-white/20 bg-ae-surface p-3 text-sm shadow-2xl lg:bottom-6">
      <span role="status" className="pl-1">{agents.length} of {comparisonLimit} selected</span>
      <button onClick={clear} className="ml-auto p-2 text-ae-text-muted hover:text-ae-text">Clear</button>
      <button onClick={() => dialog.current?.showModal()} disabled={agents.length < 2}
        className="rounded-xl bg-ae-primary px-4 py-3 font-semibold text-ae-primary-ink disabled:opacity-50">Compare</button>
    </div> : <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}
      className="rounded-xl bg-ae-primary px-4 py-3 text-sm font-semibold text-ae-primary-ink hover:bg-ae-primary-container">
      Compare services
    </button>}
    <dialog ref={dialog} aria-labelledby="compare-heading"
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-5xl overflow-y-auto overscroll-contain rounded-2xl border border-white/15 bg-ae-surface text-ae-text backdrop:bg-black/75">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <h2 id="compare-heading" className="text-lg font-semibold">Compare services</h2>
        <button onClick={() => dialog.current?.close()} className="p-2 text-sm font-semibold text-ae-primary">Close</button>
      </div>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Service comparison table">
        <table className="w-full table-fixed text-left text-sm" style={{ minWidth: 100 + agents.length * 220 }}>
          <tbody>{rows.map(([label, render]) => <tr key={label} className="border-b border-white/10 align-top">
            <th scope="row" className="sticky left-0 w-24 bg-ae-surface p-3 text-xs font-medium text-ae-text-muted sm:w-32 sm:p-5">{label}</th>
            {agents.map(agent => <td className="p-3 [overflow-wrap:anywhere] sm:p-5" key={agent.id}>{render(agent)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </dialog>
  </>;
}
