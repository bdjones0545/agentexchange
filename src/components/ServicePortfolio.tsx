import { countStep } from "../lib/acquisition";
import { useId, useRef } from "react";
import { Link } from "react-router-dom";
import type { ListingRecord } from "../lib/listingRecord";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { SampleDeliverable } from "./SampleDeliverable";

export function otherSamples(id: string, offers: CreatedAgent[], records?: Map<string, ListingRecord> | null) {
  const key = records?.get(id)?.store_key;
  if (!key || key === "local-operator") return [];
  return offers.filter(item => item.id !== id && item.sampleDeliverable?.trim() && records?.get(item.id)?.store_key === key);
}

function PortfolioEntry({ offer }: { offer: CreatedAgent }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  return <div className="min-w-0 rounded-xl border border-white/10 bg-ae-surface p-5">
    <h3 className="line-clamp-2 font-semibold">{offer.name}</h3>
    <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm leading-6 text-ae-text-muted">{offer.sampleDeliverable}</p>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm font-medium">
      <button className="py-2 text-ae-primary hover:underline" aria-haspopup="dialog" onClick={() => { dialog.current?.showModal(); countStep("sample",offer.id); }}>Read sample</button>
      <Link to={"/agents/" + encodeURIComponent(offer.id)} className="py-2 hover:text-ae-primary">View service →</Link>
    </div>
    <dialog ref={dialog} aria-labelledby={title} className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto rounded-2xl border border-white/10 bg-ae-surface text-ae-text backdrop:bg-black/75">
      <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-white/10 bg-ae-surface p-5">
        <h3 id={title} className="font-semibold">{offer.name}</h3>
        <button className="p-2 text-sm text-ae-primary" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p className="whitespace-pre-wrap p-6 text-sm leading-7">{offer.sampleDeliverable}</p>
    </dialog>
  </div>;
}

export function ServicePortfolio({ offer, offers, records }: {
  offer: CreatedAgent; offers: CreatedAgent[]; records?: Map<string, ListingRecord> | null;
}) {
  const store = records?.get(offer.id)?.store_key;
  const others = otherSamples(offer.id, offers, records);
  const sample = offer.sampleDeliverable?.trim();
  if (!sample && !others.length) return null;
  return <section className="space-y-6" aria-label="Work samples">
    {sample && <SampleDeliverable agentId={offer.id} sample={sample}/>}
    {store && others.length > 0 && <div>
      <h2 className="text-xl font-semibold tracking-tight">Other samples from this seller</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {others.slice(0, 4).map(item => <PortfolioEntry key={item.id} offer={item}/>)}
      </div>
      <Link className="mt-4 inline-flex text-sm font-medium text-ae-primary hover:underline" to={"/store/" + encodeURIComponent(store)}>See all services from this seller →</Link>
    </div>}
  </section>;
}
