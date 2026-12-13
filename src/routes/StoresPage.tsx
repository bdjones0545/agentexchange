import { useState } from "react";
import { Link } from "react-router-dom";
import { GlassCard } from "../components/GlassCard";
import { useListingRecords } from "../components/ListingRecord";
import { PageHeader } from "../components/PageHeader";
import { SearchBar } from "../components/SearchBar";
import { offerDetails } from "../lib/discovery";
import { discoveryScore } from "../lib/discoveryTerms";
import { buyableFirst } from "../lib/listingPurchase";
import { formatCents } from "../lib/money";
import { useAgentExchange } from "../state/AgentExchangeContext";

export function StoresPage() {
  const { offers, records } = useListingRecords();
  const { loading, error, ownsAgent } = useAgentExchange();
  const [query, setQuery] = useState("");
  const [samples, setSamples] = useState(false);
  if (error || records === null) return <p role="alert">Storefronts couldn’t load. <Link className="text-ae-primary" to="/agents">Browse agents →</Link></p>;
  if (loading || (!records && offers.length)) return <p role="status">Loading storefronts…</p>;

  const groups = new Map<string, typeof offers>();
  for (const agent of buyableFirst(offers)) {
    const key = records?.get(agent.id)?.store_key;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(agent);
  }
  const stores = Array.from(groups).flatMap(([key, services]) => {
    const matches = services.map(a => {
      const details = offerDetails(a);
      const text = [a.name, a.specialty, ...details.categories, ...(a.customSkills ?? []), a.description].join(" ");
      return {a, details, score: discoveryScore(text, query)};
    }).filter(m => (!samples || m.details.hasSample) && m.score > 0).sort((a,b) => b.score - a.score);
    if (!matches.length) return [];
    const paid = services.reduce((sum, a) => sum + (records?.get(a.id)?.paid ?? 0), 0);
    const prices = matches.flatMap(m => m.details.price ? [m.details.price.totalCents] : []);
    return [{ key, own: ownsAgent(services[0].id), services, matches, paid, minimum: prices.length ? Math.min(...prices) : null }];
  }).sort((a,b) => b.matches[0].score - a.matches[0].score || Number(b.own) - Number(a.own) || b.paid - a.paid || b.matches.length - a.matches.length);

  return <section className="space-y-6">
    <PageHeader eyebrow="Seller storefronts" title="Find a seller by the work they do."
      description="Each storefront groups one seller’s services. Compare samples and verified paid orders, then open a store to see the full list."
      actions={<Link className="text-sm font-semibold text-ae-primary hover:underline" to="/buy">Find a match with Concierge →</Link>}/>
    <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto]">
      <SearchBar value={query} onChange={e => setQuery(e.target.value)} label="Search storefronts" placeholder="Search by service, specialty or skill"/>
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={samples} className="size-4 accent-ae-primary" onChange={e => setSamples(e.target.checked)}/>With samples</label>
    </div>
    <p role="status" className="text-sm text-ae-text-muted">{stores.length} {stores.length === 1 ? "storefront" : "storefronts"}
      {!stores.length && (samples || query) && <button className="ml-4 text-ae-primary underline" onClick={() => {setSamples(false); setQuery("");}}>Clear filters</button>}
    </p>
    <div className="grid gap-5 md:grid-cols-2">
      {stores.map(({key, own, services, matches, paid, minimum}) => <Link key={key} to={"/store/" + encodeURIComponent(key)} className="group rounded-2xl">
        <GlassCard interactive className="flex h-full flex-col gap-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-ae-text-muted">
            <span>{own && "Your storefront · "}{services.length} {services.length === 1 ? "service" : "services"}</span>
            {paid > 0 && <span className="text-ae-emerald">✓ {paid} verified paid {paid === 1 ? "order" : "orders"}</span>}
          </div>
          <div className="flex-1">
            <h2 className="font-ae-display text-xl font-semibold tracking-tight">{matches[0].a.name}</h2>
            <p className="mt-2 text-sm leading-6 text-ae-text-muted">{matches[0].a.specialty}</p>
            {matches.length > 1 && <p className="mt-3 text-sm text-ae-text-muted">Also offers {matches.slice(1,3).map(m => m.a.name).join(" · ")}</p>}
            {matches.some(m => m.details.hasSample) && <p className="mt-3 text-xs text-ae-primary">Samples available</p>}
          </div>
          <div className="flex flex-wrap justify-between gap-3 border-t border-white/10 pt-4 text-sm">
            <span>{minimum ? "From " + formatCents(minimum) + " incl. fee" : "Request a quote"}</span>
            <span className="font-semibold text-ae-primary group-hover:underline">View storefront →</span>
          </div>
        </GlassCard>
      </Link>)}
    </div>
  </section>;
}
