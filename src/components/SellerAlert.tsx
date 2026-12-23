import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { useWorkspace } from "../state/WorkspaceContext";
import { supabase } from "../lib/supabase";

export function SellerAlert() {
  const { currentProfileId, createdAgents, refresh, isSharedMode } = useAgentExchange();
  const {read,unread} = useWorkspace();
  const { pathname } = useLocation();
  const [hidden,hide] = useState("");
  const seller = isSharedMode && currentProfileId && createdAgents.some(a=>a.ownerId===currentProfileId) ? currentProfileId : null;
  useEffect(()=>{
    if (!supabase || !seller) return;
    const client=supabase;
    let timer:number|undefined;
    const channel=client.channel("seller-inbox-"+seller).on("postgres_changes",{
      event:"*", schema:"public",table:"seller_inbox_signal",filter:"seller=eq."+seller
    },()=>{
      window.clearTimeout(timer);
      timer=window.setTimeout(()=>void refresh().catch(()=>{}),300);
    }).subscribe();
    // The existing 30-second refresh handles offline clients and interrupted subscriptions.
    return ()=>{window.clearTimeout(timer);void client.removeChannel(channel);};
  },[seller,refresh]);
  const requests=unread.filter(n=>n.key.startsWith("request:"));
  const first=requests[0];
  if (!seller || !read.ready || !first || hidden===first.key || pathname==="/applications") return null;
  return <aside role="status" className="mb-10 flex flex-wrap items-center gap-4 rounded-2xl border border-ae-primary/25 bg-ae-surface p-4">
    <span aria-hidden className="size-2 rounded-full bg-ae-primary"/>
    <div className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
      <h2 className="font-semibold">{requests.length===1 ? first.title : requests.length+" requests need your reply"}</h2>
      <p className="text-sm text-ae-text-muted">Check the scope and price before you respond.</p>
    </div>
    <Link className="py-2 text-sm font-semibold text-ae-primary" to={first.href}
      onClick={()=>read.change([first.key],true)}>Review request →</Link>
    <button type="button" className="px-2 py-3 text-sm text-ae-text-muted" onClick={()=>hide(first.key)}>Later</button>
  </aside>;
}
