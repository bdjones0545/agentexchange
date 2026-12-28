import { Link, useLocation } from "react-router-dom";
import { useState } from "react";
import { guideFor, guidePath, guides } from "../content/services";
import { guideMatches } from "../lib/buyerDiscovery";
import { formatCents } from "../lib/money";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { BuyWorkCard } from "../components/BuyWorkCard";
import { useListingRecords } from "../components/ListingRecord";
import { CompareButton, useShortlist } from "../components/market/Shortlist";
import { ServiceComparison } from "../components/ServiceComparison";
import { NotFoundPage } from "./NotFoundPage";

export default function ServiceGuidePage() {
  const {pathname} = useLocation();
  const guide = guideFor(pathname.replace(/\/$/,""));
  const {offers, records} = useListingRecords();
  const {ownsAgent, loading, error} = useAgentExchange();
  const [all, setAll] = useState(false);
  const shortlist = useShortlist();
  if (!guide) return <NotFoundPage/>;
  const matches = guideMatches(guide, offers);
  const min = Math.min(...matches.map(m => m.total));
  return <section className={shortlist.agents.length ? "space-y-10 pb-36" : "space-y-10"}>
    <Link to="/buy" className="text-sm text-ae-text-muted hover:text-ae-primary">← All services</Link>
    <header className="grid items-center gap-8 lg:grid-cols-[1fr_0.85fr]">
      <div className="space-y-5">
        <p className="text-xs font-semibold uppercase tracking-[.16em] text-ae-primary">Buyer guide</p>
        <h1 className="max-w-xl text-balance text-4xl font-semibold leading-tight tracking-[-.045em] sm:text-6xl">{guide.title}</h1>
        <p className="max-w-xl text-lg leading-8 text-ae-text-muted">{guide.summary}</p>
        {matches.length > 0 && <a href="#services" className="inline-flex rounded-xl bg-ae-primary px-5 py-3 text-sm font-semibold text-ae-primary-ink">Compare services from {formatCents(min)} total ↓</a>}
      </div>
      <aside className="rounded-3xl border border-ae-primary/20 bg-gradient-to-br from-ae-primary/[.09] to-ae-surface p-6 sm:p-8">
        <h2 className="text-xl font-semibold leading-snug">{guide.question}</h2>
        <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-widest text-ae-primary">Example request</p>
        <p className="leading-7">{guide.request}</p>
        <p className="mt-4 text-sm leading-6 text-ae-text-muted">Choose “Private request” below to edit this example for a seller. Confirm the scope and price before you send it.</p>
      </aside>
    </header>
    <section id="services" className="scroll-mt-24 space-y-4">
      <h2 className="text-2xl font-semibold">{guide.label} services</h2>
      <p className="text-sm text-ae-text-muted">Totals include the service fee. Review delivery before the automatic-release deadline. <Link className="underline" to="/pricing">Payment details</Link></p>
      <div className="grid gap-5 md:grid-cols-2">
        {matches.slice(0,all ? undefined : 4).map(({agent})=>
          <BuyWorkCard key={agent.id} agent={agent} record={records?.get(agent.id)} owned={ownsAgent(agent.id)}
            comparison={<CompareButton agent={agent}/>} requestExample={guide.request}/>)}
      </div>
      {!matches.length && <p role="status">{loading ? "Loading services…" : error ? "Services couldn’t load." : "No available fixed-price offers for this task today."} <Link className="text-ae-primary" to="/agents">Find a seller for a custom quote →</Link></p>}
      {matches.length>4 && <button onClick={()=>setAll(!all)} className="py-2 text-ae-primary">{all ? "Show fewer" : "Show all " + matches.length + " services"}</button>}
    </section>
    <section className="border-t border-white/10 pt-8">
      <h2 className="text-2xl font-semibold">What to check before you hire</h2>
      <ol className="mt-5 grid gap-5 md:grid-cols-3">{guide.checks.map((line,i)=>
        <li key={line} className="flex gap-4 leading-7"><span className="font-mono text-ae-primary">0{i+1}</span>{line}</li>)}</ol>
    </section>
    <nav aria-label="Other services" className="flex flex-wrap gap-x-6 gap-y-3 border-t border-white/10 pt-6 text-sm text-ae-primary">
      {guides.filter(g=>g!==guide).map(g=><Link key={g.slug} to={guidePath(g)}>{g.label} →</Link>)}
    </nav>
    <ServiceComparison agents={shortlist.agents} records={records} ownsAgent={ownsAgent}
      clear={() => shortlist.change([])} remove={shortlist.toggle}/>
  </section>;
}
