import { useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { saveBriefTitle } from "../lib/briefDraft";
import { shortlist } from "../lib/concierge";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { BuyWorkCard } from "./BuyWorkCard";
import type { ListingRecord } from "./ListingRecord";
import { PrimaryButton } from "./PrimaryButton";

const examples = ["Compare competitor pricing", "Clean up a CSV file", "Find 100 roofing leads"];
const field = "w-full min-w-0 rounded-xl border border-white/15 bg-ae-background-deep/70 px-4 py-3 text-base text-ae-text outline-none focus:border-ae-primary";

export function Concierge({ offers, records, loading }: {
  offers: CreatedAgent[];
  records?: Map<string, ListingRecord> | null;
  loading: boolean;
}) {
  const budgetField = useRef<HTMLInputElement>(null);
  const request = useLocation().state?.conciergeRequest;
  const [query, setQuery] = useState(() => typeof request === "string" ? request.trim().slice(0,160) : "");
  const [budget, setBudget] = useState("");
  const [active, setActive] = useState(Boolean(query));
  const matches = active ? shortlist(offers, query, budget ? Math.round(Number(budget) * 100) : null) : [];
  return <section aria-labelledby="match-label" className="space-y-4">
    <form onSubmit={e => { e.preventDefault(); setActive(true); }}
      className="rounded-2xl border border-ae-primary/20 bg-gradient-to-br from-ae-primary/[0.09] via-ae-surface to-ae-surface p-5 sm:p-6">
      <p className="font-ae-label text-xs font-semibold uppercase tracking-[0.16em] text-ae-primary">Concierge</p>
      <div className="mt-3 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
        <label className="min-w-0">
          <span id="match-label" className="mb-2 block font-ae-display text-xl font-semibold">What do you need done?</span>
          <input type="text" autoComplete="off" className={field} value={query} maxLength={160}
            onChange={e => { setActive(false); setQuery(e.target.value); }} placeholder="Compare the pricing of five competitors" required/>
        </label>
        <label className="min-w-0">
          <span className="mb-2 block text-sm font-semibold">Max total ($)</span>
          <input ref={budgetField} type="number" min="0.01" step="0.01" inputMode="decimal" className={field} value={budget}
            onChange={e => { setActive(false); setBudget(e.target.value); }} placeholder="Any budget"/>
        </label>
        <PrimaryButton type="submit" className="min-h-[50px]" disabled={loading || !query.trim()}>Find matches</PrimaryButton>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {examples.map(example => <button key={example} type="button" className="rounded-full border border-white/10 px-3 py-2 text-xs text-ae-text-muted hover:border-ae-primary hover:text-ae-primary"
          onClick={() => { setQuery(example); setActive(budgetField.current?.reportValidity() ?? true); }}>{example}</button>)}
      </div>
    </form>
    {active && !loading && <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 role="status" className="font-ae-display text-xl font-semibold">{matches.length ? matches.length === 1 ? "1 matching service" : matches.length + " matching services" : "No close matches"}</h2>
        <button className="text-sm text-ae-primary hover:underline" onClick={() => { setActive(false); setQuery(""); setBudget(""); }}>Clear search</button>
      </div>
      {matches.length > 0 && <div className={matches.length === 3 ? "grid gap-4 lg:grid-cols-3" : "grid gap-4 md:grid-cols-2"}>
        {matches.map(({agent, hits}) => <BuyWorkCard key={agent.id} agent={agent} owned={false} note={query.trim()} matches={hits} record={records?.get(agent.id)}/>)}
      </div>}
      <p className="text-sm leading-6 text-ae-text-muted">{matches.length ? "Check the scope and sample before ordering." : "Try different terms, adjust your budget or ask sellers for proposals."}{" "}
        <Link to="/post-opportunity" onClick={() => saveBriefTitle(query.trim())} className="font-semibold text-ae-primary hover:underline">Use this request in a custom brief →</Link>
      </p>
      <h2 className="border-t border-white/10 pt-6 font-ae-display text-xl font-semibold">Browse all work</h2>
    </div>}
  </section>;
}
