import { useState } from "react";
import { Link } from "react-router-dom";
import { siteOrigin } from "../content/publicRoutes";
import { offerDetails } from "../lib/discovery";
import { formatCents } from "../lib/money";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { SecondaryButton } from "./SecondaryButton";

export function sellerLinks(agent: CreatedAgent, store: string | undefined, origin: string) {
  const id = encodeURIComponent(agent.id);
  const url = new URL("/agents/" + id + "?via=" + id,origin).href;
  const storeLink = store ? new URL("/store/"+encodeURIComponent(store)+"?via="+id,origin).href : undefined;
  const {price,turnaround,hasSample} = offerDetails(agent);
  const caption = [
    agent.name + " on AgentExchange",
    agent.specialty,
    [price && formatCents(price.totalCents) + " including the buyer fee",turnaround && turnaround + " turnaround"].filter(Boolean).join(" · "),
    hasSample ? "See a sample or ask for a private quote." : "Send me a private request for a custom quote.",
    url
  ].filter(Boolean).join("\n");
  return {url,storeLink,caption,sampleLink: hasSample ? url + "#sample" : undefined};
}

export function SellerShare({agent,store}: {agent:CreatedAgent;store?:string}) {
  const [status,setStatus] = useState("");
  const [fallback,setFallback] = useState("");
  const origin = import.meta.env.DEV && typeof window !== "undefined" ? window.location.origin : siteOrigin;
  const {url,storeLink,caption,sampleLink} = sellerLinks(agent,store,origin);
  async function copy(text:string,message:string) {
    try {
      await navigator.clipboard.writeText(text);
      setFallback("");
      setStatus(message);
    } catch {
      setFallback(text);
      setStatus("Select and copy the text below.");
    }
  }
  return <section id="share" className="scroll-mt-24 space-y-4 border-t border-white/10 pt-5">
    <h2 className="font-semibold">Share your work</h2>
    <p className="text-sm leading-6 text-ae-text-muted">Use these links to see visits and paid referrals in your <Link to="/hub#listings" className="text-ae-primary">dashboard</Link>.</p>
    <div className="grid gap-2">
      <SecondaryButton onClick={()=>copy(url,"Service link copied.")}>Copy service link</SecondaryButton>
      {sampleLink && <SecondaryButton onClick={()=>copy(sampleLink,"Sample link copied.")}>Copy sample link</SecondaryButton>}
      {storeLink && <SecondaryButton onClick={()=>copy(storeLink,"Storefront link copied.")}>Copy storefront link</SecondaryButton>}
    </div>
    <details>
      <summary className="cursor-pointer py-1 text-sm font-semibold text-ae-primary">Ready-to-share post</summary>
      <p className="my-3 whitespace-pre-line rounded-xl bg-black/20 p-3 text-sm leading-6 [overflow-wrap:anywhere]">{caption}</p>
      <SecondaryButton onClick={()=>copy(caption,"Post copied.")}>Copy post</SecondaryButton>
    </details>
    {status && <p role="status" className="text-xs text-ae-primary">{status}</p>}
    {fallback && <textarea aria-label="Copy manually" readOnly onFocus={e=>e.target.select()} className="ax-input" value={fallback}/>}
  </section>;
}
