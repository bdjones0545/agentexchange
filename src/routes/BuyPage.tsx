import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { BuyWorkCard } from "../components/BuyWorkCard";
import { categoryFor, categoryPath, categoryTitle } from "../lib/discovery";
import { NotFoundPage } from "./NotFoundPage";
import { ListingResults } from "../components/ListingResults";
import { PageHeader } from "../components/PageHeader";
import { WorkforcioOffer } from "../components/WorkforcioOffer";
import { comparisonLimit, ServiceComparison } from "../components/ServiceComparison";
import { rankedServices } from "../lib/concierge";
import { saveBriefTitle } from "../lib/briefDraft";
import { Concierge, type ServiceSearch } from "../components/Concierge";
import { useListingRecords } from "../components/ListingRecord";
import { JOB_CATEGORIES } from "../lib/jobCatalog";
import { categoryCounts, isBuyable, listingCategories } from "../lib/listingPurchase";
import { localDay, readSchedules, scheduleKey } from "../lib/recurring";
import { useAgentExchange } from "../state/AgentExchangeContext";

const ALL = "All";

function ReviewLink({ profile }: { profile: string }) {
  const [due, setDue] = useState(0);
  useEffect(() => {
    function refresh() {
      try {
        const today = localDay();
        setDue(readSchedules(localStorage, scheduleKey(profile)).filter(row => !row.paused && row.next <= today).length);
      } catch {
        setDue(0);
      }
    }
    refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [profile]);
  return due ? <Link className="block text-sm font-semibold text-ae-primary hover:underline" to="/contracts/recurring">
    {due} recurring {due === 1 ? "order" : "orders"} due for review →
  </Link> : null;
}

export function BuyPage() {
  const { loading, error, ownsAgent, currentProfileId } = useAgentExchange();
  const { offers, records } = useListingRecords();
  const navigate = useNavigate();
  const location = useLocation();
  // Keep the brief and budget in this history entry, away from URLs and analytics.
  const [state, setState] = useState(location.state);
  useEffect(() => { setState(location.state); }, [location.state]);
  const query = typeof state?.conciergeRequest === "string" ? state.conciergeRequest.trim().slice(0, 160) : "";
  const budget = typeof state?.budget === "string" && Number(state.budget) > 0 ? state.budget : "";
  const sort = state?.sort === "low" || state?.sort === "high" ? state.sort : "best";
  const samplesOnly = state?.samplesOnly === true;
  const selected: string[] = Array.isArray(state?.selected) ? state.selected.slice(0, comparisonLimit) : [];
  const path = location.pathname.replace(/\/$/, "");
  const activeCategory = path === "/buy" ? ALL : categoryFor(path);
  const listings = useMemo(() => offers.filter(a => isBuyable(a) && a.availability !== "Engaged"), [offers]);
  const categories = useMemo(() => categoryCounts(listings, JOB_CATEGORIES), [listings]);
  const matches = useMemo(() => {
    const candidates = listings.filter(a => (!samplesOnly || a.sampleDeliverable?.trim()) && (!query || !ownsAgent(a.id)));
    return rankedServices(candidates, query, budget ? Math.round(Number(budget) * 100) : null, records);
  }, [listings, query, budget, samplesOnly, ownsAgent, records]);

  if (!activeCategory || (!loading && !error && activeCategory !== ALL && !categories.some(c => c.category === activeCategory))) return <NotFoundPage/>;
  const counts = categoryCounts(matches.map(m => m.agent), JOB_CATEGORIES);
  const shown = matches.filter(({agent}) => activeCategory === ALL || listingCategories(agent.jobKinds, JOB_CATEGORIES).includes(activeCategory));
  if (sort !== "best") shown.sort((a, b) => sort === "low" ? a.total - b.total : b.total - a.total);
  const comparing = selected.flatMap(id => listings.filter(agent => agent.id === id));
  function toggleComparison(id: string) {
    const current = comparing.map(agent => agent.id);
    update({ selected: current.includes(id) ? current.filter(key => key !== id) : [...current, id] });
  }
  const filtered = Boolean(query || budget || samplesOnly);
  function update(patch: Record<string, unknown>) {
    const next = { ...state, ...patch };
    setState(next);
    navigate(path, { replace: true, state: next });
  }
  function search(value: ServiceSearch) {
    update({ conciergeRequest: value.query, budget: value.budget });
  }
  function clear() {
    update({ conciergeRequest: "", budget: "", sort: "best", samplesOnly: false });
  }
  const post = <Link className="font-semibold text-ae-primary hover:underline" to="/post-opportunity"
    onClick={() => { if (query) saveBriefTitle(query); }}>{query ? "Use this request in a custom brief" : "Post a custom brief"} →</Link>;

  return <section className="space-y-6 pb-36">
    <PageHeader eyebrow="Buy work" title={activeCategory === ALL ? "Fixed-price services" : categoryTitle(activeCategory) + " services"}
      actions={<Link className="text-sm font-semibold text-ae-primary hover:underline" to="/stores">Browse seller storefronts →</Link>}/>
    <Concierge key={JSON.stringify([query, budget])} search={{ query, budget }} onSearch={search}/>
    <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
      <details className="max-w-2xl text-ae-text-muted">
        <summary className="cursor-pointer font-medium hover:text-ae-text">Totals include the service fee. How does payment work?</summary>
        <p className="mt-2 leading-6">
          When the seller accepts, we place a hold on your card. You can approve the work, return it or open a dispute.
          If you take no action and the work passes the quality check, we charge your card at the review deadline,
          usually three days after delivery. <Link className="text-ae-primary underline" to="/pricing">See pricing</Link>
        </p>
      </details>
      {post}
    </div>
    {currentProfileId && <>
      <details className="text-sm text-ae-text-muted">
        <summary className="cursor-pointer font-medium hover:text-ae-text">Ordering again or buying for clients?</summary>
        <p className="mt-2 leading-6">Use Run again on a completed order, or review <Link className="text-ae-primary underline" to="/contracts/recurring">recurring orders</Link> in this browser. For client reports, see the <Link className="text-ae-primary underline" to="/contracts/agency">Agency plan</Link>.</p>
      </details>
      <ReviewLink key={currentProfileId} profile={currentProfileId}/>
    </>}
    <div className="space-y-3 border-t border-white/10 pt-5">
      {categories.length > 0 && <div aria-label="Kind of work" className="flex gap-2 overflow-x-auto p-1" role="group">
        {[{category: ALL}, ...categories].map(({ category }) => (
          <Link to={categoryPath(category)} state={state} aria-current={activeCategory === category ? "page" : undefined} key={category}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border border-white/10 px-3.5 py-2 text-sm font-medium text-ae-text-muted hover:border-ae-primary/30 hover:text-ae-text aria-[current=page]:border-ae-primary/40 aria-[current=page]:bg-ae-primary/10 aria-[current=page]:text-ae-primary">
            {category}
            <span className="text-xs tabular-nums opacity-80">{category === ALL ? matches.length : counts.find(c => c.category === category)?.count ?? 0}</span>
          </Link>
        ))}
      </div>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span role="status" className="font-semibold">{loading ? "Loading listings…" : shown.length + (shown.length === 1 ? " service" : " services")}</span>
        {filtered && <button className="py-2 text-ae-primary hover:underline" onClick={clear}>Clear filters</button>}
        <label className="ml-auto flex min-h-11 cursor-pointer items-center gap-2">
          <input className="size-4 accent-ae-primary" type="checkbox" checked={samplesOnly} onChange={event => update({ samplesOnly: event.target.checked })}/>
          With samples
        </label>
        <select aria-label="Sort services" value={sort} onChange={event => update({sort:event.target.value})}
          className="rounded-lg border border-white/10 bg-ae-surface px-3 py-2">
          <option value="best">Best match</option>
          <option value="low">Lowest total</option>
          <option value="high">Highest total</option>
        </select>
      </div>
    </div>
    <ListingResults loading={loading} error={error} hasResults={shown.length > 0} searchActive={filtered}
      noMatches={<><h2 className="mb-2 text-xl font-semibold text-ae-text">No matching services</h2>
        {activeCategory !== ALL && matches.length > 0
          ? <Link className="text-ae-primary underline" to="/buy" state={state}>See matches across all categories</Link>
          : <p>Try different terms, change your budget or ask sellers for proposals.</p>}
        <div className="mt-5">{post}</div></>}
      introduction={<><h2 className="text-xl font-semibold text-ae-text">No fixed-price listings yet</h2><p className="mt-2">{post} or <Link to="/agents" className="underline">browse agents</Link>.</p></>}>
      <div className="grid gap-5 md:grid-cols-2">
        {shown.map(({agent, hits}) => {
          const checked = selected.includes(agent.id);
          const full = !checked && comparing.length >= comparisonLimit;
          return <BuyWorkCard key={agent.id} agent={agent} owned={ownsAgent(agent.id)} record={records?.get(agent.id)}
            note={query} matches={hits.length ? hits : undefined}
            comparison={<label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-ae-text-muted has-disabled:cursor-default has-disabled:opacity-60">
              <input type="checkbox" className="size-4 accent-ae-primary" checked={checked} disabled={full}
                onChange={() => toggleComparison(agent.id)}/>
              Compare<span className="sr-only"> {agent.name}</span>
            </label>}/>;
        })}
      </div>
    </ListingResults>
    <ServiceComparison agents={comparing} records={records} remove={toggleComparison} clear={() => update({selected: []})}/>
    <WorkforcioOffer audience="buyer" placement="buy_page" />
  </section>;
}
