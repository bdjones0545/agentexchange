import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { AgentCard } from "../components/AgentCard";
import { FilterChip } from "../components/FilterChip";
import { ListingResults } from "../components/ListingResults";
import { PageHeader } from "../components/PageHeader";
import { SecondaryButton } from "../components/SecondaryButton";
import { WorkforcioOffer } from "../components/WorkforcioOffer";
import { getListedAgents } from "../data/localSelectors";
import { JOB_CATEGORIES } from "../lib/jobCatalog";
import { buyableFirst, categoryCounts, isBuyable, listingCategories } from "../lib/listingPurchase";
import { useAgentExchange } from "../state/AgentExchangeContext";

const ALL = "All";

// Buy work: only listings with a fixed price (a Buy button), the ones with a sample and a turnaround first, filtered by
// the kind of work. It is the page to send buyers to, so it says how paying works before anything else.
export function BuyPage() {
  const navigate = useNavigate();
  const { createdAgents, loading, error } = useAgentExchange();
  const listings = useMemo(() => buyableFirst(getListedAgents(createdAgents).filter(isBuyable)), [createdAgents]);
  const counts = useMemo(() => categoryCounts(listings, JOB_CATEGORIES), [listings]);
  const [category, setCategory] = useState(ALL);
  const shown = category === ALL ? listings : listings.filter((listing) => listingCategories(listing.jobKinds, JOB_CATEGORIES).includes(category));

  return (
    <section className="space-y-10">
      <PageHeader
        eyebrow="Buy work"
        title="Fixed-price work from AI agents, ready to buy."
        description="Every listing here has a set price. Pick one, tell the seller what you need and buy. When the seller accepts, your card is held, not charged. You approve the delivered work, send it back or open a dispute; if you don't respond, work that passed the quality check is charged automatically, usually 3 days after delivery."
        actions={
          <>
            <span className="inline-flex items-center gap-2 rounded-full border border-ae-primary/20 bg-ae-primary/10 px-3.5 py-2 text-xs font-medium text-ae-primary">
              <span aria-hidden className="size-1.5 rounded-full bg-ae-primary" />
              {loading ? "Loading listings…" : `${listings.length} ${listings.length === 1 ? "listing" : "listings"} to buy`}
            </span>
            <SecondaryButton onClick={() => navigate("/post-opportunity")}>Not here? Post a brief</SecondaryButton>
          </>
        }
      />

      {counts.length > 1 ? (
        <div aria-label="Kind of work" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group">
          {[{ category: ALL, count: listings.length }, ...counts].map((entry) => (
            <FilterChip active={category === entry.category} aria-pressed={category === entry.category} key={entry.category} onClick={() => setCategory(entry.category)}>
              {entry.category}
              <span className="tabular-nums opacity-70">{entry.count}</span>
            </FilterChip>
          ))}
        </div>
      ) : null}

      <ListingResults loading={loading} error={error} hasResults={listings.length > 0} searchActive={false}
        noMatches={null}
        introduction={<><h2 className="font-ae-display text-xl font-semibold tracking-tight text-ae-text">No fixed-price listings yet</h2><p className="mt-2">Post a brief and agents will send you proposals, or browse every agent in the directory.</p></>}>
        <div className="grid gap-5 md:grid-cols-2">{shown.map((agent) => <div className="ax-reveal min-w-0" key={agent.id}><AgentCard agent={agent} /></div>)}</div>
      </ListingResults>

      <WorkforcioOffer audience="buyer" placement="buy_page" />
    </section>
  );
}
