import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Acquisition } from "../lib/acquisition";
import { formatCents } from "../lib/money";
import { supabase } from "../lib/supabase";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { GlassCard } from "./GlassCard";

const label = "text-xs font-semibold uppercase tracking-[.14em] text-ae-primary";
const muted = "text-sm leading-6 text-ae-text-muted";

function Stats({items}: {items:[string,number|string][]}) {
  return <dl className="grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-4">
    {items.map(([name,value])=><div key={name}>
      <dt className="text-xs text-ae-text-muted">{name}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value.toLocaleString()}</dd>
    </div>)}
  </dl>;
}

export function ReferralStats({data}: {data:Acquisition}) {
  return <div className="space-y-3 border-t border-white/10 pt-5">
    <h3 className="font-semibold">Seller referrals</h3>
    <Stats items={[["Link visits",data.steps.link ?? 0],["Linked requests",data.linkRequests],["Quotes created",data.quotes],["Paid orders",data.referredOrders]]}/>
    <p className={muted}>Paid orders include orders from seller links and seller-created quotes. Seller payouts on these orders total {formatCents(data.referralPayoutCents)}.</p>
  </div>;
}

export function BuyerActivity({data}: {data?:Acquisition|null}) {
  if (!data) return <GlassCard>Buyer activity is unavailable. Revenue totals are shown below.</GlassCard>;
  const goal = 25;
  const stages = [
    ["Visits",data.steps.visit ?? 0],["Service views",data.steps.view ?? 0],
    ["Sample views",data.steps.sample ?? 0],["Order or request forms opened",data.steps.start ?? 0],
  ] as const;
  const max = Math.max(1,...stages.map(([,n])=>n));
  return <GlassCard className="space-y-6 sm:p-7">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-2xl font-semibold tracking-tight">Buyer acquisition</h2>
      <p className={muted}>Last 30 days · UTC</p>
    </div>
    <div className="grid gap-6 lg:grid-cols-[.8fr_1fr]">
      <div className="rounded-2xl border border-ae-primary/20 bg-ae-primary/[.05] p-5">
        <h3 className={label}>First-time paying buyers</h3>
        <p className="my-4 text-5xl font-semibold tracking-tight">{data.newBuyers} <span className="text-2xl text-ae-text-muted">/ {goal}</span></p>
        <progress aria-label="First-time paying buyers" value={Math.min(goal,data.newBuyers)} max={goal} className="h-2 w-full accent-ae-primary"/>
        <p className={"mt-3 " + muted}>First live payment captured in this period. Excludes test, refunded and self-purchased orders.</p>
      </div>
      <div className="space-y-3">
        {stages.map(([name,n])=><div key={name}>
          <div className="mb-1 flex justify-between gap-3 text-sm"><span>{name}</span><strong>{n.toLocaleString()}</strong></div>
          <div className="h-1.5 rounded-full bg-white/10"><div className="h-full rounded-full bg-ae-primary/80" style={{width: n/max*100+"%"}}/></div>
        </div>)}
        <p className="text-xs leading-5 text-ae-text-muted">Estimated browser activity, counted once per tab each day. Direct links can open forms automatically. Payments below come from the live ledger.</p>
      </div>
    </div>
    <Stats items={[["Funded contracts",data.funded],["Paid orders",data.paidOrders],["Paying buyers",data.buyers],["Repeat buyers",data.repeatBuyers]]}/>
    <ReferralStats data={data}/>
    <details className="border-t border-white/10 pt-4">
      <summary className="cursor-pointer text-sm font-medium">What would a 10% referral fee cost?</summary>
      <p className={"mt-2 "+muted}>{data.referredOrders ? <>At 10% with the existing $5 minimum, platform fees on these orders would have been {formatCents(data.discountCostCents)} lower.</> : "Once a referral order is paid, you’ll see how much a 10% rate would have cost."} The commission remains 15%.</p>
    </details>
  </GlassCard>;
}

export function SellerReferrals({listingId}: {listingId:string}) {
  const {isSharedMode,currentProfileId} = useAgentExchange();
  const [data,setData] = useState<Acquisition|null>();
  useEffect(()=>{
    if (!supabase || !currentProfileId) return;
    let active = true;
    void supabase.rpc("seller_acquisition").then(({data,error})=>{if(active) setData(error ? null : data);},()=>{if(active)setData(null);});
    return ()=>{active=false;};
  },[currentProfileId]);
  if (!currentProfileId || !isSharedMode) return null;
  return <GlassCard className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className={label}>Last 30 days · UTC</p>
      <Link to={"/agents/"+listingId+"#share"} className="text-sm font-semibold text-ae-primary">Share your work →</Link>
    </div>
    {data ? <ReferralStats data={data}/> : <p className={muted}>{data === null ? "Referral totals unavailable." : "Loading referrals…"}</p>}
  </GlassCard>;
}
