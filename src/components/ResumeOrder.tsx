import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { trackChannel } from "../lib/acquisition";
import { changed, forget, progress, restore } from "../lib/recovery";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { listingPriceCents } from "../lib/listingPurchase";

const tips = {
  details:"Review the service and your instructions.",
  offer:"Check the scope and offer before sending privately.",
  card:"Check your payment method. Saving a card doesn’t place an order.",
  retry:"Check your requests before trying again.",
};

export function ResumeOrder() {
  const {pathname} = useLocation();
  const {currentProfileId:buyer,createdAgents,hireRequests,loading,isSharedMode} = useAgentExchange();
  const [,refresh] = useState(0);
  useEffect(()=>{
    const update=()=>refresh(n=>n+1);
    window.addEventListener(changed,update);
    window.addEventListener("storage",update);
    return ()=>{window.removeEventListener(changed,update);window.removeEventListener("storage",update);};
  },[]);
  if (!buyer || !isSharedMode || loading || !["/","/buy","/hub","/applications"].includes(pathname)) return null;
  const item=progress(buyer);
  if (!item) return null;
  const agent=createdAgents.find(a=>a.id===item.listing && a.ownerId!==buyer && a.listed!==false &&
    a.moderationStatus==="approved" && !["Unavailable","Engaged"].includes(a.availability));
  if (!agent || (item.kind==="buy" && !listingPriceCents(agent.startingRate))) return null;
  const sent=hireRequests.some(r=>r.ownerId===buyer && r.agentId===item.listing &&
    (r.status==="pending" || Date.parse(r.createdAt)>=item.updated));
  if (sent) return null;
  const draft=restore(buyer,agent.id,item.kind);
  return <aside aria-label="Unfinished order" className="mb-10 flex flex-wrap items-center gap-4 rounded-2xl border border-ae-primary/25 bg-ae-surface p-5 sm:p-6">
    <div className="min-w-0 flex-1 basis-72 space-y-1 [overflow-wrap:anywhere]">
      <p className="text-xs font-semibold uppercase tracking-widest text-ae-primary">Continue where you left off</p>
      <h2 className="text-xl font-semibold">{agent.name}</h2>
      <p className="text-sm leading-6 text-ae-text-muted">{tips[item.stage]} {draft ? "Your draft is in this tab." : "Review the current terms."} <Link to="/contact" className="underline">Get help</Link></p>
    </div>
    <Link onClick={()=>trackChannel("resume")} className="rounded-xl bg-ae-primary px-4 py-3 text-sm font-semibold text-ae-primary-ink"
      to={"/agents/"+agent.id+"?"+item.kind+"=1&continue=1"}>{item.kind==="buy"?"Review order":"Resume request"} →</Link>
    <button className="py-3 text-sm text-ae-text-muted hover:text-ae-text" onClick={()=>forget(buyer)}>Dismiss</button>
  </aside>;
}
