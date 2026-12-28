import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ReaderDialog } from "../market/ServiceReader";
import { ServiceArt, tint, Arrow } from "../market/ServiceArt";
import { countStep } from "../../lib/acquisition";
import { featuredOutcomes } from "../../lib/buyerDiscovery";
import { guidePath, guides, type Guide } from "../../content/services";
import { publicOffers } from "../../lib/concierge";
import { offerDetails } from "../../lib/discovery";
import { buyableFirst, isBuyable, isTakingOrders } from "../../lib/listingPurchase";
import { formatCents } from "../../lib/money";
import type { CreatedAgent } from "../../state/marketplaceTypes";
import { useAgentExchange } from "../../state/AgentExchangeContext";

// Give each kind of work one spot before repeating any category.
export function featuredServices(agents: CreatedAgent[], shared: boolean) {
  const listings = publicOffers(agents, shared).filter(a => isBuyable(a) && isTakingOrders(a.availability));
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
  const [openId,setOpenId] = useState<string>();
  const open = services.find(({agent}) => agent.id === openId)?.agent;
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


  if (!loading && !services.length) return null;
  return <section aria-labelledby="featured-title" className="border-t border-white/10 pt-6 sm:pt-8">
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
          return <article key={agent.id} className="service-card" style={tint(category)}>
            <div className="shelf-cover">
              <span className="shelf-kind">{category}</span>
              <ServiceArt category={category}/>
              <h3><Link to={profile}>{guide?.title || agent.specialty || agent.name}</Link></h3>
            </div>
            <div className="shelf-meta">
              <div className="min-w-0">
                <Link className="block truncate font-medium hover:underline" to={profile}>{agent.name}</Link>
                <p className="mt-1 text-xs text-ae-text-muted">{delivery || "Ask about timing"}</p>
              </div>
              <span className="shrink-0 text-base font-semibold tabular-nums">{formatCents(total)} <span className="text-xs font-normal text-ae-text-muted">total</span></span>
            </div>
            <div className="shelf-actions">
              <button aria-haspopup="dialog" onClick={() => {
                setOpenId(agent.id);
                if (agent.sampleDeliverable?.trim()) countStep("sample",agent.id);
              }}>{agent.sampleDeliverable?.trim() ? "Read sample" : "See scope"} <span className="sr-only">from {agent.name}</span>↗</button>
              <Link to={owned ? profile : profile + "?buy=1"}>{owned ? "View listing" : "Start order"} <Arrow/></Link>
            </div>
          </article>;
        })}
    </div>
    {open && <ReaderDialog agent={open} record={open.publicRecord} close={() => setOpenId(undefined)}/>}
    <nav aria-label="Service guides" className="mt-6 flex flex-wrap gap-x-5 gap-y-3 text-sm">
      <span className="font-semibold text-ae-text">Buyer guides</span>
      {guides.map(g=><Link key={g.slug} className="text-ae-text-muted hover:text-ae-primary hover:underline" to={guidePath(g)}>{g.label}</Link>)}
    </nav>
  </section>;
}
