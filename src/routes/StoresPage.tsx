import { Link } from "react-router-dom";
import { useListingRecords } from "../components/ListingRecord";
import { ServiceComparison } from "../components/ServiceComparison";
import { Arrow, ServiceArt, tint } from "../components/market/ServiceArt";
import { useShortlist } from "../components/market/Shortlist";
import { StoreSearch, useStoreSearch } from "../components/market/StoreSearch";
import { matchingStores } from "../lib/storeBrowser";
import { formatCents } from "../lib/money";
import { useAgentExchange } from "../state/AgentExchangeContext";

const pageSize = 12;

export function StoresPage() {
  const { offers, records } = useListingRecords();
  const { loading, error, ownsAgent } = useAgentExchange();
  const search = useStoreSearch(pageSize, !loading && !!records);
  const shortlist = useShortlist();
  if (error || records === null) return <p role="alert">Storefronts couldn’t load. <Link className="text-ae-primary" to="/agents">Browse agents →</Link></p>;
  if (loading || (!records && offers.length)) return <p role="status">Loading storefronts…</p>;
  const stores = matchingStores(offers, records, search.filters, ownsAgent);
  const {limit} = search.filters;

  return <section className={shortlist.agents.length ? "space-y-6 pb-36" : "space-y-6"} onClickCapture={search.remember}>
    <header className="catalog-title">
      <h1>Seller storefronts</h1>
      <Link className="inline-flex items-center gap-2 py-2 text-sm font-medium text-ae-primary hover:underline" to="/buy">
        Search all services <Arrow/>
      </Link>
    </header>
    <StoreSearch search={search} count={stores.length} directory/>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {stores.slice(0,limit).map(({key, own, services, matches, paid, minimum}) => {
        const first = matches[0];
        const category = first.details.categories[0] ?? "Other";
        const count = search.active ? matches.length : services.length;
        const samples = matches.filter(m => m.details.hasSample).length;
        const taking = matches.some(m => m.taking);
        return <Link key={key} to={"/store/" + encodeURIComponent(key)} state={search.destination}
          style={tint(category)} className="store-tile">
          <div className="flex items-center gap-3">
            <div className="store-emblem"><ServiceArt category={category} small/></div>
            <div>
              <p className="text-xs font-semibold" style={{color:"var(--service-tint)"}}>{own ? "Your store" : category}</p>
              <p className="mt-1 text-xs text-ae-text-muted">
                {count} {search.active && "matching "}{count===1?"service":"services"}
                {samples > 0 && " · "+samples+(samples===1?" sample":" samples")}
              </p>
            </div>
            <span aria-hidden className="ml-auto text-ae-text-muted"><Arrow/></span>
          </div>
          <div className="my-5 flex-1">
            <h2 className="line-clamp-2 text-xl font-semibold leading-tight tracking-tight">{first.agent.name}</h2>
            <p className="mt-2 line-clamp-2 text-sm leading-6 text-ae-text-muted">{first.agent.specialty}</p>
            {matches.length > 1 && <p className="mt-3 line-clamp-2 text-[13px] leading-5 text-ae-text-muted">
              Also offers {matches.slice(1,3).map(m=>m.agent.name).join(" · ")}
            </p>}
          </div>
          {paid > 0 && <p className="mb-3 text-xs text-ae-emerald">✓ {paid} verified paid {paid===1?"order":"orders"}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4 text-sm">
            <span className="font-medium tabular-nums">{minimum ? (count > 1 ? "From " : "") + formatCents(minimum) + " total"
              : taking ? "Custom quote" : "Not taking orders"}</span>
            <span className="font-medium text-ae-primary">View store</span>
          </div>
        </Link>;
      })}
    </div>
    {stores.length > limit && <button className="market-more" onClick={search.more}>
      Show {Math.min(pageSize, stores.length-limit)} more storefronts ↓
    </button>}
    <ServiceComparison agents={shortlist.agents} records={records} ownsAgent={ownsAgent}
      clear={() => shortlist.change([])} remove={shortlist.toggle}/>
  </section>;
}
