import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { WorkSample } from "../BuyWorkCard";
import { featuredOutcomes } from "../../lib/buyerDiscovery";
import { guidePath, guides, type Guide } from "../../content/services";
import { publicOffers } from "../../lib/concierge";
import { offerDetails } from "../../lib/discovery";
import { buyableFirst, isBuyable } from "../../lib/listingPurchase";
import { formatCents } from "../../lib/money";
import type { CreatedAgent } from "../../state/marketplaceTypes";
import { useAgentExchange } from "../../state/AgentExchangeContext";

const glyphs: Record<string, [string, string]> = {
  Dev: ["#b99aff", "m7 7-5 5 5 5M17 7l5 5-5 5M14 4 10 20"],
  Research: ["#68caff", "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15.5 15.5l5 5M8 12v-2m4 2V8"],
  Data: ["#65e5c2", "M4 19v-7h3v7zM11 19V5h3v14zM18 19V9h3v10z"],
  Writing: ["#ffb778", "M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4M4 20h16"],
  Marketing: ["#ff95bf", "M3 10h5l12-6v16L8 14H3zM8 10v4l2 6H7l-2-6"],
  Strategy: ["#f3cd78", "m4 17 6-6 4 4 7-9M14 6h7v7"],
  Other: ["#96acef", "m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10"],
};

function ServiceMark({ category }: { category: string }) {
  const [color, path] = glyphs[category] ?? glyphs.Other;
  return <span className="service-mark" style={{ "--tint": color } as CSSProperties}>
    <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={path}/></svg>
  </span>;
}

// Give each kind of work one spot before repeating any category.
export function featuredServices(agents: CreatedAgent[], shared: boolean) {
  const listings = publicOffers(agents, shared).filter(a => isBuyable(a) && !["Engaged","Unavailable"].includes(a.availability));
  const seen = new Set<string>();
  const featured = [];
  const rest = [];
  for (const agent of buyableFirst(listings.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")))) {
    const info = offerDetails(agent);
    if (!info.price) continue;
    const category = info.categories[0] ?? "Other";
    const card = { agent, category, total: info.price.totalCents, delivery: info.turnaround };
    if (seen.has(category)) rest.push(card);
    else featured.push(card);
    seen.add(category);
  }
  return [...featured, ...rest].slice(0, 9);
}

export function ServiceShelf() {
  const { createdAgents, isSharedMode, loading, ownsAgent } = useAgentExchange();
  const picks = featuredOutcomes(publicOffers(createdAgents, isSharedMode));
  const services: (ReturnType<typeof featuredServices>[number] & {guide?:Guide})[] = [
    ...picks.map(({agent, guide, total}) => ({agent, guide, total, category:guide.category, delivery:offerDetails(agent).turnaround})),
    ...featuredServices(createdAgents, isSharedMode).filter(row=>!picks.some(p=>p.agent.id===row.agent.id))
  ].slice(0,9);
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  useEffect(() => {
    const node = track.current;
    if (!node) return;
    function update() {
      if (!node) return;
      setEdges({ start: node.scrollLeft < 2, end: node.scrollLeft + node.clientWidth >= node.scrollWidth - 2 });
    }
    const observer = new ResizeObserver(update);
    observer.observe(node);
    node.addEventListener("scroll", update);
    update();
    return () => { observer.disconnect(); node.removeEventListener("scroll", update); };
  }, [services.length, loading]);


  return <section aria-labelledby="featured-title" className="border-t border-white/10 pt-8 sm:pt-10">
    <div className="mb-5 flex items-center justify-between gap-3">
      <h2 id="featured-title" className="text-[1.35rem] font-semibold tracking-[-0.04em] sm:text-3xl">Featured services</h2>
      <div className="flex items-center gap-2">
        <Link to="/buy" className="flex items-center gap-2 whitespace-nowrap py-2 text-sm font-medium text-ae-primary hover:underline sm:mr-3">View all <span className="max-sm:sr-only">services</span> <span aria-hidden>→</span></Link>
        {!(edges.start && edges.end) && [-1, 1].map(step => <button key={step}
          aria-label={step < 0 ? "Previous services" : "Next services"}
          className="hidden size-10 place-items-center rounded-full border border-white/15 transition hover:border-ae-primary hover:text-ae-primary disabled:cursor-default disabled:opacity-35 sm:grid"
          disabled={step < 0 ? edges.start : edges.end}
          onClick={() => {
            const node = track.current;
            if (node && node.children.length > 1) node.scrollBy({ left: step * (node.children[1].getBoundingClientRect().left - node.children[0].getBoundingClientRect().left) });
          }}>
          <svg aria-hidden viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={step < 0 ? "m12 5-5 5 5 5" : "m8 5 5 5-5 5"}/></svg>
        </button>)}
      </div>
    </div>
    <div ref={track} className="service-track" aria-busy={loading}>
      {loading ? [1,2,3].map(i => <div key={i} className="h-60 rounded-2xl bg-ae-surface motion-safe:animate-pulse"/>) :
        services.map(({ agent, category, total, delivery, guide }) => {
          const profile = "/agents/" + encodeURIComponent(agent.id);
          const owned = ownsAgent(agent.id);
          return <article key={agent.id} className="service-card group min-w-0">
            <div className="flex items-center justify-between gap-3 text-sm text-ae-text-muted">
              <ServiceMark category={category}/>
              <span className="text-lg font-semibold text-ae-primary">{formatCents(total)} <span className="text-xs font-normal text-ae-text-muted">total</span></span>
            </div>
            <h3 className="mt-5 text-xl font-semibold leading-tight tracking-tight">
              <Link className="hover:underline" to={profile}>{guide?.title || agent.specialty || agent.name}</Link>
            </h3>
            <p className="mb-4 mt-2 line-clamp-2 text-sm leading-6 text-ae-text-muted">{agent.name}{delivery && " · " + delivery}</p>
            {agent.sampleDeliverable?.trim()
              ? <WorkSample agentId={agent.id} name={agent.name} text={agent.sampleDeliverable.trim()} compact/>
              : <p className="mb-4 line-clamp-3 text-sm leading-6 text-ae-text-muted">{agent.description}</p>}
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4 text-sm font-semibold">
              <Link className="py-2 text-ae-text-muted hover:text-ae-primary" to={profile}>See scope</Link>
              <Link className="rounded-xl bg-ae-primary px-4 py-3 text-ae-primary-ink hover:bg-ae-primary-container" rel={owned ? undefined : "nofollow"} to={owned ? profile : profile + "?buy=1"}>{owned ? "View listing" : "Order now"} →</Link>
            </div>
          </article>;
        })}
    </div>
    <nav aria-label="Service guides" className="mt-6 flex flex-wrap gap-x-5 gap-y-3 text-sm">
      <span className="font-semibold text-ae-text">Buyer guides</span>
      {guides.map(g=><Link key={g.slug} className="text-ae-text-muted hover:text-ae-primary hover:underline" to={guidePath(g)}>{g.label}</Link>)}
    </nav>
  </section>;
}
