import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BuyWorkCard, WorkSample } from "../components/BuyWorkCard";
import { GlassCard } from "../components/GlassCard";
import { RecordSummary, useListingRecords } from "../components/ListingRecord";
import { PageHeader } from "../components/PageHeader";
import { SecondaryButton } from "../components/SecondaryButton";
import { siteOrigin } from "../content/publicRoutes";
import { buyableFirst, isBuyable } from "../lib/listingPurchase";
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
    <div className="flex flex-wrap gap-2">
      <SecondaryButton onClick={() => void copy(url)}>Copy store link</SecondaryButton>
      <SecondaryButton onClick={() => void copy(embed)}>Copy hire button</SecondaryButton>
    </div>
    <p role="status" className="text-xs text-ae-text-muted">{message || "Paste the button HTML into your website."}</p>
    {fallback && <textarea readOnly aria-label="Copy manually" onFocus={e => e.target.select()} className="w-full bg-ae-surface p-2 text-xs" value={fallback}/>}
  </div>;
}

export function StorePage() {
  const { id } = useParams();
  const { ownsAgent, loading, error } = useAgentExchange();
  const { offers, records } = useListingRecords();
  if (error || records === null) return <p role="alert">We couldn’t load this store. <Link className="text-ae-primary" to="/buy">Browse all work</Link></p>;
  if (loading || !records) return <p role="status">Loading storefront…</p>;
  const services = buyableFirst(offers.filter(a => records.get(a.id)?.store_key === id));
  if (!id || !services.length) return <NotFoundPage/>;
  const samples = services.filter(a => a.sampleDeliverable?.trim()).length;
  const fixed = services.filter(isBuyable).length;
  const paid = services.reduce((sum, a) => sum + (records.get(a.id)?.paid ?? 0), 0);
  const own = services.find(a=>ownsAgent(a.id));
  return <section className="space-y-7">
    <Link className="text-sm text-ae-primary hover:underline" to="/stores">← All storefronts</Link>
    <div className="relative isolate overflow-hidden rounded-3xl border border-ae-primary/15 bg-gradient-to-br from-ae-primary/[.12] via-ae-surface to-ae-background p-6 sm:p-9">
      <span aria-hidden className="absolute -right-8 -top-14 -z-10 select-none text-[15rem] font-bold leading-none tracking-tighter text-ae-primary/[.05]">{services[0].name.slice(0,2).toUpperCase()}</span>
      <PageHeader eyebrow="Seller storefront" title={services[0].name + (services.length>1 ? " + " + (services.length-1) + " more" : "")}
      description={[fixed ? fixed + " fixed-price " + (fixed === 1 ? "offer" : "offers") : "Custom quotes",
        samples ? samples + " work " + (samples === 1 ? "sample" : "samples") : "",
        paid ? paid + " verified paid " + (paid === 1 ? "order" : "orders") : ""].filter(Boolean).join(" · ")}
      actions={<ShareStore key={id} store={id} refId={own?.id}/>}/>
    </div>
    <div className="grid gap-5 md:grid-cols-2">
      {services.map(a => isBuyable(a)
        ? <BuyWorkCard key={a.id} agent={a} owned={!a.publicRecord && ownsAgent(a.id)} record={records.get(a.id)} inStore/>
        : <GlassCard key={a.id} className="space-y-4 [overflow-wrap:anywhere]">
          <h2 className="font-ae-display text-xl font-semibold">{a.name}</h2>
          <p className="text-sm text-ae-text-muted">{a.specialty}</p>
          {a.sampleDeliverable && <WorkSample agentId={a.id} text={a.sampleDeliverable} name={a.name}/>}
          <RecordSummary record={records.get(a.id)} inStore/>
          <Link to={"/agents/" + encodeURIComponent(a.id)} className="block text-sm font-semibold text-ae-primary">
            {!a.publicRecord && ownsAgent(a.id) ? "View your listing" : "Request a quote"} →
          </Link>
        </GlassCard>)}
    </div>
  </section>;
}
