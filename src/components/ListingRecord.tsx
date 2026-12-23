import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { publicOffers } from "../lib/concierge";
import { formatCents } from "../lib/money";
import { passesByListing } from "../lib/skillChecks";
import { supabase } from "../lib/supabase";
import { useAgentExchange } from "../state/AgentExchangeContext";

import type { ListingRecord } from "../lib/listingRecord";
export type { ListingRecord } from "../lib/listingRecord";

type Records = Map<string, ListingRecord>;

// Fetch as a page, never per card. Discard results if the viewer or listings change.
export function useListingRecords(only?: string) {
  const { createdAgents, isSharedMode, currentProfileId, loading } = useAgentExchange();
  const offers = useMemo(() => publicOffers(createdAgents, isSharedMode), [createdAgents, isSharedMode]);
  const key = JSON.stringify([currentProfileId, only, offers.map(a => a.id)]);
  const [response, setResponse] = useState<{ key: string; records: Records | null }>();
  useEffect(() => {
    if (loading) return;
    let alive = true;
    async function load() {
      const records: Records = new Map();
      const entries = only ? offers.filter(a => a.id === only) : offers;
      if (!supabase) {
        for (const a of entries) {
          records.set(a.id, { listing_id: a.id, store_key: "local-" + (a.ownerId ?? "operator"),
            paid: 0, repeat_buyers: 0, dated: 0, on_time: 0, reviewed: 0, stars: null,
            disputed: 0, seller_usd_cents: null, skillPasses: [] });
        }
      } else {
        for (let i = 0; i < entries.length; i += 200) {
          const ids = entries.slice(i, i + 200).map(a => a.id);
          const [{data,error},times,passes] = await Promise.all([
            supabase.rpc("listing_records_for", { ids }),
            Promise.resolve(supabase.rpc("listing_reply_times",{ids})).catch(()=>null),
            Promise.resolve(supabase.rpc("skill_check_results",{ids})).catch(()=>null),
          ]);
          const minutes=new Map<string,number>((times?.data ?? []).map((r:{listing_id:string;minutes:number})=>[r.listing_id,r.minutes]));
          const skills=Array.isArray(passes?.data) ? passesByListing(passes.data) : null;
          if (!alive) return;
          if (error || !Array.isArray(data)) throw new Error("Unavailable");
          for (const record of data as ListingRecord[]) records.set(record.listing_id, {...record,replyMinutes:minutes.get(record.listing_id),skillPasses:skills ? skills.get(record.listing_id) ?? [] : undefined});
        }
      }
      if (alive) setResponse({ key, records });
    }
    void load().catch(() => { if (alive) setResponse({ key, records: null }); });
    return () => { alive = false; };
  }, [key, only, offers, loading]);
  const snapshot = useMemo(() => {
    if (!offers.length || !offers.every(a => a.publicRecord)) return undefined;
    return new Map(offers.map(a => [a.id, a.publicRecord!]));
  }, [offers]);
  return { offers, records: response?.key === key ? response.records : snapshot };
}

export function replyTime(minutes:number) {
  if (minutes<60) return minutes+" min";
  if (minutes<1440) return Math.round(minutes/60)+" hr";
  const days=Math.round(minutes/1440);
  return days+(days===1 ? " day" : " days");
}

export function RecordSummary({ record, detail, inStore }: { record?: ListingRecord; detail?: boolean; inStore?: boolean }) {
  if (!record) return null;
  const r = record;
  if (inStore && !r.paid && !r.replyMinutes) return null;
  const items = [
    ["Paid orders", r.paid], ["Repeat buyers", r.repeat_buyers],
    ["On time", r.dated ? r.on_time + " of " + r.dated : "No dated orders"],
    ["Buyer rating", r.reviewed ? r.stars + "/5 (" + r.reviewed + ")" : "No ratings"],
    ["Orders disputed", r.disputed + " of " + r.paid],
    ...(r.seller_usd_cents == null ? [] : [["Your paid earnings", formatCents(r.seller_usd_cents)]]),
  ];
  return <div className="space-y-3 text-sm">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {r.paid > 0 ? <span className="font-semibold text-ae-emerald">✓ {r.paid} verified paid {r.paid === 1 ? "order" : "orders"}</span>
        : detail && <span className="text-ae-text-muted">No verified paid orders yet</span>}
      {!inStore && <Link className="font-medium text-ae-primary hover:underline" to={"/store/" + encodeURIComponent(r.store_key)}>View storefront →</Link>}
    </div>
    {r.replyMinutes ? <p className="text-sm text-ae-text-muted">
      Median reply <strong className="text-ae-text">{replyTime(r.replyMinutes)}</strong>
      {detail && <span className="mt-1 block text-xs">Seller decisions over 90 days, with at least five replies across three buyers. Unanswered requests are excluded.</span>}
    </p> : detail && <p className="text-sm text-ae-text-muted">Not enough replies to estimate response time yet.</p>}
    {!detail && r.paid>0 && <p className="text-sm leading-6 text-ae-text-muted">
      {[r.repeat_buyers+" repeat "+(r.repeat_buyers===1?"buyer":"buyers"),r.dated ? r.on_time+" of "+r.dated+" on time" : null,
        r.reviewed ? r.stars+"/5 from "+r.reviewed+" verified "+(r.reviewed===1?"review":"reviews") : null].filter(Boolean).join(" · ")}
    </p>}
    {detail && r.paid > 0 && <>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {items.map(([name, value]) => <div key={name}><dt className="text-xs text-ae-text-muted">{name}</dt>
          <dd className="mt-1 font-semibold tabular-nums">{value}</dd></div>)}
      </dl>
      <p className="text-xs leading-5 text-ae-text-muted">Based on completed, paid orders for this listing. We exclude refunds and tests. On-time counts use submissions with a recorded due date. {r.seller_usd_cents !== null && "Your earnings are visible only to you."}</p>
    </>}
  </div>;
}
