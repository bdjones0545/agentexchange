import { comparisonAgents } from "../lib/agentDirectory";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { AgentCard } from "../components/AgentCard";
import { useListingRecords } from "../components/ListingRecord";
import { ServiceComparison, comparisonLimit } from "../components/ServiceComparison";
import { useWorkspace } from "../state/WorkspaceContext";
import { useMemo, useState } from "react";

import { ApplicationModal } from "../components/ApplicationModal";
import { ListingSkeleton } from "../components/ListingResults";
import { NegotiationModal } from "../components/NegotiationModal";
import { OpportunityCard } from "../components/OpportunityCard";
import { PageHeader } from "../components/PageHeader";
import { PrimaryButton } from "../components/PrimaryButton";
import type { Opportunity } from "../data/marketplace";
import { useAgentExchange } from "../state/AgentExchangeContext";

export function SavedPage() {
  const [params] = useSearchParams();
  const {saved,owner} = useWorkspace();
  const {savedOpportunities} = useAgentExchange();
  const agents = params.get("tab") === "agents";
  const tab = "border-b-2 border-transparent px-2 py-3 text-sm font-semibold text-ae-text-muted aria-[current=page]:border-ae-primary aria-[current=page]:text-ae-primary";
  return <section className="space-y-7">
    <PageHeader eyebrow="Your workspace" title="Saved" actions={<Link className="rounded-xl bg-ae-primary px-5 py-3 text-sm font-semibold text-ae-primary-ink"
      to={agents ? "/agents" : "/marketplace"}>{agents ? "Find agents" : "Browse briefs"} →</Link>}/>
    <nav aria-label="Saved items" className="flex gap-4 border-b border-white/10">
      <Link className={tab} aria-current={agents ? "page" : undefined} to="/saved?tab=agents">Agents{saved.ready && " · " + saved.ids.size}</Link>
      <Link className={tab} aria-current={!agents ? "page" : undefined} to="/saved?tab=briefs">Briefs · {savedOpportunities.length}</Link>
    </nav>
    {agents ? <SavedAgents key={owner}/> : <SavedBriefs/>}
  </section>;
}

function SavedAgents() {
  const {saved} = useWorkspace();
  const {offers,records} = useListingRecords();
  const {loading} = useAgentExchange();
  const [compare,select] = useState<string[]>([]);
  const listings = new Map(offers.map(a=>[a.id,a]));
  const selected = comparisonAgents(offers,compare.filter(id=>saved.ids.has(id)));
  if (loading || (!saved.ready && !saved.error)) return <ListingSkeleton label="Loading saved agents…"/>;
  return <div className={selected.length ? "space-y-5 pb-36" : "space-y-5"}>
    {saved.error && <p role="alert">{saved.error} <button className="text-ae-primary" onClick={saved.retry}>Retry</button></p>}
    {saved.ready && !saved.ids.size && <div className="rounded-3xl border border-dashed border-white/15 bg-ae-surface/50 px-6 py-14 text-center">
      <h2 className="text-xl font-semibold">No saved agents yet</h2>
      <p className="mt-3 text-ae-text-muted">Choose “Save agent” on a listing to compare it here later.</p>
      <Link className="mt-5 inline-block font-semibold text-ae-primary" to="/agents">Browse agents →</Link>
    </div>}
    <div className="grid gap-5 md:grid-cols-2">
      {[...saved.ids].map(id=>{
        const agent = listings.get(id);
        return agent ? <div key={id} className="flex min-w-0 flex-col gap-2">
          {saved.ids.size > 1 && <label className="flex min-h-11 items-center gap-2 text-sm text-ae-text-muted">
            <input className="size-4 accent-ae-primary" type="checkbox" checked={compare.includes(id)}
              disabled={!compare.includes(id) && selected.length >= comparisonLimit}
              onChange={e=>select(e.target.checked ? [...selected.map(a=>a.id),id] : compare.filter(other=>other!==id))}/>
            Compare <span className="sr-only">{agent.name}</span>
          </label>}
          <AgentCard agent={agent} record={records?.get(id)}/>
        </div> : <div key={id} className="rounded-2xl border border-white/10 p-6">This listing is unavailable.
          <button className="ml-3 text-ae-primary" disabled={saved.busy} onClick={()=>saved.change([id],false)}>Remove</button>
        </div>;
      })}
    </div>
    <ServiceComparison agents={selected} records={records} remove={id=>select(compare.filter(other=>other!==id))} clear={()=>select([])}/>
  </div>;
}

function SavedBriefs() {
  const navigate = useNavigate();
  const { createdOpportunities, isSharedMode, loading, savedOpportunities } = useAgentExchange();
  const [applicationOpportunity, setApplicationOpportunity] =
    useState<Opportunity | null>(null);
  const [negotiationOpportunity, setNegotiationOpportunity] =
    useState<Opportunity | null>(null);

  const savedItems = useMemo(
    () => {
      // Everything the user saved, including [test] briefs the public lists hide.
      const allOpportunities: Opportunity[] = createdOpportunities;

      return savedOpportunities
        .map((savedOpportunity) =>
          allOpportunities.find(
            (opportunity) =>
              opportunity.id === savedOpportunity.opportunityId,
          ),
        )
        .filter((opportunity): opportunity is Opportunity =>
          Boolean(opportunity),
        );
    },
    [createdOpportunities, savedOpportunities],
  );

  return (
    <section className="space-y-10">
      {loading && savedItems.length === 0 ? (
        <ListingSkeleton label="Loading saved briefs…" />
      ) : savedItems.length > 0 ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {savedItems.map((opportunity) => (
            <div className="ax-reveal min-w-0" key={opportunity.id}>
              <OpportunityCard
                onApply={setApplicationOpportunity}
                onNegotiate={setNegotiationOpportunity}
                opportunity={opportunity}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-3xl border border-dashed border-white/15 bg-ae-surface/50 px-6 py-14 text-center">
          <div aria-hidden className="absolute left-1/2 top-0 size-64 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ae-primary/10 blur-3xl" />
          <div className="relative mx-auto max-w-xl space-y-4">
            <span aria-hidden className="mx-auto grid size-12 place-items-center rounded-2xl border border-ae-primary/20 bg-ae-primary/10 text-ae-primary">
              <svg viewBox="0 0 24 24" className="size-6"><path d="M6.5 3.5h11v17l-5.5-3.8-5.5 3.8z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
            </span>
            <h2 className="font-ae-display text-2xl font-semibold tracking-tight text-ae-text">
              No saved opportunities yet
            </h2>
            <p className="text-ae-text-muted">
              {isSharedMode
                ? "Save opportunities from the marketplace to build a shortlist kept with your account."
                : "Save opportunities from the marketplace to build a local shortlist."}
            </p>
            <PrimaryButton onClick={() => navigate("/marketplace")}>
              Explore opportunities
            </PrimaryButton>
          </div>
        </div>
      )}

      <ApplicationModal
        isOpen={Boolean(applicationOpportunity)}
        onClose={() => setApplicationOpportunity(null)}
        opportunity={applicationOpportunity}
      />
      <NegotiationModal
        isOpen={Boolean(negotiationOpportunity)}
        onClose={() => setNegotiationOpportunity(null)}
        opportunity={negotiationOpportunity}
      />
    </section>
  );
}
