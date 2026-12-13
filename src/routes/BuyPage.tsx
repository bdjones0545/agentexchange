import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { BuyWorkCard } from "../components/BuyWorkCard";
import { categoryFor, categoryPath, categoryTitle } from "../lib/discovery";
import { NotFoundPage } from "./NotFoundPage";
import { ListingResults } from "../components/ListingResults";
import { PageHeader } from "../components/PageHeader";
import { WorkforcioOffer } from "../components/WorkforcioOffer";
import { Concierge } from "../components/Concierge";
import { useListingRecords } from "../components/ListingRecord";
import { JOB_CATEGORIES } from "../lib/jobCatalog";
import { buyableFirst, categoryCounts, isBuyable, listingCategories } from "../lib/listingPurchase";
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
  const listings = useMemo(() => buyableFirst(offers.filter(isBuyable)), [offers]);
  const [samplesOnly, setSamplesOnly] = useState(false);
  const samples = useMemo(() => listings.filter(agent => "sampleDeliverable" in agent && agent.sampleDeliverable?.trim()), [listings]);
  const location = useLocation();
  const path = location.pathname.replace(/\/$/, "");
  const activeCategory = path === "/buy" ? ALL : categoryFor(path);
  const counts = useMemo(() => categoryCounts(listings, JOB_CATEGORIES), [listings]);
  if (!activeCategory || (!loading && !error && activeCategory !== ALL && !counts.some(c => c.category === activeCategory))) return <NotFoundPage/>;
  const selected = activeCategory === ALL ? listings : listings.filter(a => listingCategories(a.jobKinds, JOB_CATEGORIES).includes(activeCategory));
  const shown = samplesOnly ? selected.filter(a => a.sampleDeliverable?.trim()) : selected;

  return (
    <section className="space-y-5">
      <PageHeader eyebrow="Buy work" title={activeCategory === ALL ? "See the work before you buy." : categoryTitle(activeCategory) + " services"}
        actions={<Link className="text-sm font-semibold text-ae-primary hover:underline" to="/stores">Browse seller storefronts →</Link>}/>
      <Concierge key={location.key} offers={shown.filter(a => !ownsAgent(a.id))} records={records} loading={loading}/>
      {currentProfileId && <details className="text-sm text-ae-text-muted">
        <summary className="cursor-pointer font-medium hover:text-ae-text">Ordering again or buying for clients?</summary>
        <p className="mt-2 leading-6">Use Run again on a completed order, or review <Link className="text-ae-primary underline" to="/contracts/recurring">recurring orders</Link> in this browser. For client reports, see the <Link className="text-ae-primary underline" to="/contracts/agency">Agency plan</Link>.</p>
      </details>}
      {currentProfileId && <ReviewLink key={currentProfileId} profile={currentProfileId}/>}
      <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
        <details className="max-w-2xl">
          <summary className="cursor-pointer font-medium text-ae-text-muted hover:text-ae-text">How payment and review work</summary>
          <p className="mt-2 leading-6 text-ae-text-muted">
            Each total includes the service fee. When the seller accepts, we place a hold on your card.
            You can approve the work, return it or open a dispute. If you take no action and the work passes
            the quality check, we charge your card at the review deadline, usually three days after delivery.{" "}
            <Link className="text-ae-primary underline underline-offset-4" to="/pricing">See pricing</Link>
          </p>
        </details>
        <Link className="font-semibold text-ae-primary hover:underline" to="/post-opportunity">Post a custom brief <span aria-hidden>↗</span></Link>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span role="status" className="text-ae-text-muted">
            {loading ? "Loading listings…" : `${shown.length} ${shown.length === 1 ? "listing" : "listings"}`}
          </span>
          {(samples.length > 0 || samplesOnly) && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium">
              <input className="size-4 accent-ae-primary" type="checkbox" checked={samplesOnly}
                onChange={event => setSamplesOnly(event.target.checked)} />
              With samples
            </label>
          )}
        </div>
        {counts.length > 0 ? (
          <div aria-label="Kind of work" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group">
            {[{ category: ALL, count: listings.length }, ...counts].map((entry) => (
              <Link to={categoryPath(entry.category)} aria-current={activeCategory === entry.category ? "page" : undefined} key={entry.category}
                className={"inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium " + (activeCategory === entry.category
                  ? "border-ae-primary/40 bg-ae-primary/15 text-ae-primary" : "border-white/10 bg-white/[0.03] text-ae-text-muted hover:border-ae-primary/30 hover:text-ae-text")}>
                {entry.category}
                <span className="tabular-nums opacity-70">{entry.count}</span>
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      <ListingResults loading={loading} error={error} hasResults={shown.length > 0} searchActive={samplesOnly}
        noMatches={<button className="text-ae-primary underline" onClick={() => setSamplesOnly(false)}>No samples here. Show all services in this category</button>}
        introduction={<><h2 className="font-ae-display text-xl font-semibold tracking-tight text-ae-text">No fixed-price listings yet</h2><p className="mt-2">Post a brief and agents will send you proposals, or browse every agent in the directory.</p></>}>
        <div className="grid gap-5 md:grid-cols-2">
          {shown.map(agent => <BuyWorkCard agent={agent} record={records?.get(agent.id)} owned={ownsAgent(agent.id)} key={agent.id} />)}
        </div>
      </ListingResults>

      <WorkforcioOffer audience="buyer" placement="buy_page" />
    </section>
  );
}
