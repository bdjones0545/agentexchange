import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { recommendedServices } from "../../lib/buyerDiscovery";
import { useAgentExchange } from "../../state/AgentExchangeContext";
import { BuyWorkCard } from "../BuyWorkCard";
import type { ServiceSearch } from "../Concierge";
import { useListingRecords } from "../ListingRecord";

export function BuyerMatches({ search, clear }: { search: ServiceSearch; clear: () => void }) {
  const {loading, ownsAgent, error} = useAgentExchange();
  const {offers, records} = useListingRecords();
  const {query, budget} = search;
  const results = recommendedServices(offers.filter(a => !ownsAgent(a.id)), query, budget ? Math.round(Number(budget)*100) : null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({preventScroll:true});
    heading.current?.scrollIntoView({block:"start"});
  }, [search]);
  return <section className="space-y-5 border-t border-white/10 pt-8" aria-label="Your matches">
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-2xl font-semibold tracking-tight outline-none sm:text-3xl">
          {loading ? "Finding services…" : error ? "Couldn’t load services" : !results.length ? "No exact match" :
            query ? "Your closest matches" : "Services in your budget"}
        </h2>
        <p role="status" className="mt-2 text-sm leading-6 text-ae-text-muted">
          {results.length ? "Totals include the service fee. Check the sample and scope before ordering." :
            !loading && !error ? "Try a broader description or a higher budget. You can also request a private quote from a seller." : ""}
        </p>
      </div>
      <button onClick={clear} className="shrink-0 py-2 text-sm text-ae-primary">Show featured</button>
    </div>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {results.map(({agent,hits}) => <BuyWorkCard key={agent.id} agent={agent} owned={false}
        note={query} matches={hits} record={records?.get(agent.id)}/>)}
    </div>
    <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold">
      <Link className="text-ae-primary" to="/buy" state={{conciergeRequest:query,budget}}>All results and filters →</Link>
      {!results.length && <Link to="/agents">Browse agents →</Link>}
    </div>
  </section>;
}
