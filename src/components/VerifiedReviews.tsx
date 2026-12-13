import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { AgentReview } from "../state/marketplaceTypes";

export function VerifiedReviews({listing,reviews}:{listing:string; reviews:AgentReview[]}) {
  const [proof,setProof] = useState<Set<string> | null>();
  const ids = reviews.map(r=>r.id).join(",");
  useEffect(()=>{
    if (!ids || !supabase) return;
    const client = supabase;
    let live = true;
    async function check() {
      const {data,error} = await client.rpc("verified_reviews_for",{listing});
      if (live) setProof(error || !Array.isArray(data) ? null : new Set(data.map(r=>r.review_id)));
    }
    void check();
    window.addEventListener("focus",check);
    return ()=>{live=false; window.removeEventListener("focus",check);};
  },[listing,ids]);
  return <ReviewList reviews={reviews} proof={proof}/>;
}

export function ReviewList({reviews,proof}:{reviews:AgentReview[]; proof?:Set<string> | null}) {
  const [sort,setSort] = useState("new");
  const [verifiedOnly,filter] = useState(false);
  const [limit,show] = useState(5);
  const verified = reviews.filter(r=>proof?.has(r.id));
  const visible = (verifiedOnly && proof ? verified : [...reviews]).sort((a,b)=>
    (sort === "new" ? 0 : (a.rating-b.rating)*(sort === "low" ? 1 : -1)) || Date.parse(b.createdAt)-Date.parse(a.createdAt));
  return <section id="reviews" aria-labelledby="reviews-title" className="scroll-mt-24 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="reviews-title" className="font-ae-display text-2xl font-semibold tracking-tight">Buyer reviews</h2>
      {reviews.length>1 && <select aria-label="Sort reviews" className="rounded-xl border border-white/10 bg-ae-surface p-3 text-sm"
        value={sort} onChange={e=>setSort(e.target.value)}>
        <option value="new">Newest first</option><option value="high">Highest rating</option><option value="low">Lowest rating</option>
      </select>}
    </div>
    {!reviews.length ? <p className="text-sm text-ae-text-muted">No reviews yet. Buyers can leave a review after their order is complete.</p> : <>
      <p className="text-sm leading-6 text-ae-text-muted">“Verified purchase” means we matched the reviewer to a completed, paid order with no refund on record.</p>
      {proof === null && <p role="status" className="text-sm text-ae-amber">We couldn’t check purchases right now.</p>}
      {proof && <div className="flex flex-wrap items-center gap-4 text-sm">
        {[false,true].map(v=><button key={String(v)} className="border-b-2 border-transparent py-2 text-ae-text-muted aria-pressed:border-ae-primary aria-pressed:text-ae-primary"
          aria-pressed={verifiedOnly === v} onClick={()=>{filter(v);show(5);}}>{v ? "Verified purchases · " + verified.length : "All reviews · " + reviews.length}</button>)}
      </div>}
      {!visible.length && <p className="text-sm text-ae-text-muted">No verified purchases to show yet.</p>}
      {visible.slice(0,limit).map(r=><article key={r.id} className="space-y-3 rounded-2xl border border-white/10 bg-ae-surface/60 p-5">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold"><span aria-hidden className="text-ae-amber">★ </span>{r.rating} / 5</span>
          {proof?.has(r.id) && <span className="rounded-full bg-ae-emerald/10 px-3 py-1 text-xs font-semibold text-ae-emerald">✓ Verified purchase</span>}
          <time className="ml-auto text-xs text-ae-text-muted" dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleDateString("en-US",{dateStyle:"medium"})}</time>
        </div>
        <p className="whitespace-pre-wrap leading-7 [overflow-wrap:anywhere]">{r.review}</p>
      </article>)}
      {visible.length>limit && <button className="py-3 font-medium text-ae-primary" onClick={()=>show(limit+5)}>Show more reviews</button>}
    </>}
  </section>;
}
