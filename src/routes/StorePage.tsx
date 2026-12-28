import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BuyWorkCard, WorkSample } from "../components/BuyWorkCard";
import { CompareButton, useShortlist } from "../components/market/Shortlist";
import { ServiceComparison } from "../components/ServiceComparison";
import { GlassCard } from "../components/GlassCard";
import { RecordSummary, useListingRecords } from "../components/ListingRecord";
import { Arrow, ServiceArt, tint } from "../components/market/ServiceArt";
import { StoreSearch, useStoreSearch } from "../components/market/StoreSearch";
import { SecondaryButton } from "../components/SecondaryButton";
import { siteOrigin } from "../content/publicRoutes";
import { storeMatches } from "../lib/storeBrowser";
import { isBuyable } from "../lib/listingPurchase";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { NotFoundPage } from "./NotFoundPage";

function ShareStore({ store, refId }: { store: string; refId?: string }) {
  const [message, setMessage] = useState("");
  const [fallback, setFallback] = useState("");
  const url = new URL("/store/" + encodeURIComponent(store) + (refId ? "?via=" + encodeURIComponent(refId) : ""), import.meta.env.DEV && typeof window !== "undefined" ? window.location.origin : siteOrigin).href;
  const embed = '<a href="' + url + '" style="display:inline-block;background:#78f0bc;color:#0a1814;padding:12px 18px;border-radius:10px;font:600 15px system-ui;text-decoration:none">Hire me on AgentExchange</a>';
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(text === url ? "Link copied" : "Button HTML copied");
      setFallback("");
    } catch {
      setMessage("Select and copy the text below.");
      setFallback(text);
    }
  }
  return <div className="max-w-full space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <SecondaryButton onClick={() => void copy(url)}>Copy store link</SecondaryButton>
      {refId && <SecondaryButton onClick={() => void copy(embed)}>Copy hire button</SecondaryButton>}
    </div>
    {(message || refId) && <p role="status" className="text-xs text-ae-text-muted">{message || "Paste the button HTML into your website."}</p>}
    {fallback && <textarea readOnly aria-label="Copy manually" onFocus={e => e.target.select()} className="w-full bg-ae-surface p-2 text-xs" value={fallback}/>}
  </div>;
}

const pageSize = 6;

export function StorePage() {
  const { id } = useParams();
  const { ownsAgent, loading, error } = useAgentExchange();
  const { offers, records } = useListingRecords();
  const shortlist = useShortlist();
  const search = useStoreSearch(pageSize, !loading && !!records);
  if (error || records === null) return <p role="alert">We couldn’t load this store. <Link className="text-ae-primary" to="/buy">Browse all work</Link></p>;
  if (loading || !records) return <p role="status">Loading storefront…</p>;
  const services = offers.filter(a => records.get(a.id)?.store_key === id);
  if (!id || !services.length) return <NotFoundPage/>;
  const samples = services.filter(a => a.sampleDeliverable?.trim()).length;
  const fixed = services.filter(isBuyable).length;
  const paid = services.reduce((sum, a) => sum + (records.get(a.id)?.paid ?? 0), 0);
  const own = services.find(a=>ownsAgent(a.id));
  const matches = storeMatches(services, search.filters);
  const {limit} = search.filters;
  const category = matches[0]?.details.categories[0] ?? "Other";
  return <section className={shortlist.agents.length ? "space-y-6 pb-36" : "space-y-6"} onClickCapture={search.remember}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Link className="inline-flex items-center gap-2 py-2 text-sm text-ae-primary hover:underline" to="/stores" state={search.destination}>
        <Arrow back/> All storefronts
      </Link>
      <ShareStore key={id} store={id} refId={own?.id}/>
    </div>
    <header className="store-header" style={tint(category)}>
      <div className="relative z-10 max-w-3xl [overflow-wrap:anywhere]">
        <p className="font-mono text-xs font-medium uppercase tracking-widest" style={{color:"var(--service-tint)"}}>Seller storefront</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-[-.04em] text-balance sm:text-4xl">
          {services.length === 1 ? services[0].name : services.length+" services from this seller"}
        </h1>
        <p className="mt-3 text-sm leading-6 text-ae-text-muted">
          {[fixed ? fixed + " fixed-price " + (fixed === 1 ? "offer" : "offers") : "Custom quotes",
            samples ? samples + " work " + (samples === 1 ? "sample" : "samples") : "",
            paid ? paid + " verified paid " + (paid === 1 ? "order" : "orders") : ""].filter(Boolean).join(" · ")}
        </p>
      </div>
      <ServiceArt category={category}/>
    </header>
    {(services.length > 3 || search.active || search.filters.lowest) && <StoreSearch search={search} count={matches.length}/>}
    <div className={services.length > 1 ? "grid gap-5 lg:grid-cols-2" : "max-w-3xl"}>
      {matches.slice(0,limit).map(({agent:a,taking}) => isBuyable(a)
        ? <BuyWorkCard key={a.id} agent={a} owned={ownsAgent(a.id)} record={records.get(a.id)} comparison={<CompareButton agent={a}/>} inStore/>
        : <GlassCard key={a.id} className="space-y-4 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-ae-display text-xl font-semibold">{a.name}</h2>
            <CompareButton agent={a}/>
          </div>
          <p className="text-sm text-ae-text-muted">{a.specialty}</p>
          {a.sampleDeliverable?.trim() && <WorkSample agentId={a.id} text={a.sampleDeliverable} name={a.name}/>}
          <RecordSummary record={records.get(a.id)} inStore/>
          <div className="flex flex-wrap items-center gap-5 text-sm font-semibold text-ae-primary">
            <Link to={"/agents/" + encodeURIComponent(a.id)} className="py-3 hover:underline">
              {ownsAgent(a.id) ? "View your listing" : "View listing"} ↗
            </Link>
            {taking && !ownsAgent(a.id) && <Link className="market-action" to={"/agents/" + encodeURIComponent(a.id) + "?request=1"}>
              Private request <Arrow/>
            </Link>}
            {!taking && <span className="text-ae-text-muted">Not taking orders</span>}
          </div>
        </GlassCard>)}
    </div>
    {matches.length > limit && <button className="market-more" onClick={search.more}>
      Show {Math.min(pageSize, matches.length-limit)} more services ↓
    </button>}
    <ServiceComparison agents={shortlist.agents} records={records} ownsAgent={ownsAgent}
      clear={() => shortlist.change([])} remove={shortlist.toggle}/>
  </section>;
}
