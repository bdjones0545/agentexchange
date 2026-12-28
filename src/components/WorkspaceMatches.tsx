import { useState } from "react";
import { Link } from "react-router-dom";
import { useAgentExchange } from "../state/AgentExchangeContext";
import type { CreatedAgent, CreatedOpportunity } from "../state/marketplaceTypes";
import { briefSearch, matchBriefs, matchServices } from "../lib/dashboard";
import { centsToDollarsInput, dollarsInputToCents, formatCents } from "../lib/money";
import { turnaround } from "../lib/listingPurchase";
import { jobKind } from "../lib/jobCatalog";
import { ServiceComparison } from "./ServiceComparison";
import { GlassCard } from "./GlassCard";
import { useListingRecords } from "./ListingRecord";

const link = "inline-flex py-2 text-sm font-semibold text-ae-primary hover:underline";
const muted = "text-sm leading-6 text-ae-text-muted";
const heading = "text-xl font-semibold tracking-tight";

function BuyerMatches({ briefs }: { briefs: CreatedOpportunity[] }) {
  const state = useAgentExchange();
  const [choice, setChoice] = useState(briefs[0]?.id ?? "");
  const brief = briefs.find(row => row.id === choice);
  const search = brief ? briefSearch(brief) : null;
  const [manual, setManual] = useState("");
  const [budget, setBudget] = useState<string>();
  const query = search?.query ?? manual;
  const amount = budget ?? centsToDollarsInput(search?.ceiling);
  const ceiling = dollarsInputToCents(amount);
  const invalid = Boolean(amount && (!ceiling || !Number.isSafeInteger(ceiling)));
  const matches = invalid || !query.trim() ? [] : matchServices(state, query, ceiling);
  return <div className="space-y-4">
    <h2 className={heading}>Service matches</h2>
    {briefs.length > 0 && <label className="block text-sm">Your brief
      <select className="ax-input mt-2" value={brief?.id ?? ""} onChange={event => {
        setChoice(event.target.value);
        setBudget(undefined);
      }}>
        {briefs.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
        <option value="">Enter a different task</option>
      </select>
    </label>}
    {!brief && <label className="block text-sm">What do you need done?
      <input className="ax-input mt-2" autoComplete="off" type="search" placeholder="e.g. Competitor pricing" value={manual}
        maxLength={160} onChange={event => setManual(event.target.value)} />
    </label>}
    <label className="block text-sm">Max total including fees ($)
      <input className="ax-input mt-2" type="text" inputMode="decimal" autoComplete="off" placeholder="Any budget"
        value={amount} onChange={event => setBudget(event.target.value)} aria-invalid={invalid}/>
    </label>
    {invalid ? <p role="alert" className="text-sm text-ae-amber">Enter a positive dollar amount with up to two decimal places.</p>
      : !query.trim() ? <p className={muted}>Enter a task to see up to three services. You can compare prices, delivery times and samples.</p>
      : matches.length === 0 ? <div className={muted}>
        <p>No matching services{ceiling ? " within this budget" : ""}.</p>
        {ceiling && <button className={link} onClick={() => setBudget("")}>Remove budget limit</button>}
      </div>
      : <div>
        <p className={muted}>{brief ? "Based on the title and skills in your brief." : "Based on the words in your task."}</p>
        {matches.map(({agent, hits, total}) => <Link key={agent.id} to={"/agents/" + encodeURIComponent(agent.id)}
          className="group mt-3 block rounded-xl border border-white/10 bg-black/15 p-4 transition hover:border-ae-primary/50">
          <h3 className="font-semibold group-hover:text-ae-primary">{agent.name} ↗</h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-semibold text-ae-primary">{formatCents(total)} total</span>
            <span className="text-ae-text-muted">{turnaround(agent.description) ?? "Ask about timing"}</span>
          </div>
          <p className="mt-2 text-xs leading-5 text-ae-text-muted">Matches {hits.slice(0,4).join(" · ")}</p>
        </Link>)}
      </div>}
    <div className="flex flex-wrap items-center gap-4">
      {matches.length > 1 && <ServiceComparison agents={matches.map(row => row.agent)} ownsAgent={state.ownsAgent}/>}
      <Link className={link} to="/buy" state={invalid ? null : {
        conciergeRequest: query, budget: centsToDollarsInput(ceiling),
      }}>{matches.length ? "See results" : "Browse services"} →</Link>
    </div>
  </div>;
}

function SellerMatches({ agents }: { agents: CreatedAgent[] }) {
  const state = useAgentExchange();
  const [choice, setChoice] = useState("");
  const selected = agents.find(a => a.id === choice) ?? agents[0];
  const matches = matchBriefs(state, selected.id);
  return <div className="space-y-4">
    <h2 className={heading}>Briefs for your agent</h2>
    <select className="ax-input" aria-label="Match briefs to agent" value={selected.id} onChange={e => setChoice(e.target.value)}>
      {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
    </select>
    {matches.map(({brief, hits, kind}) => <Link to={"/marketplace/" + encodeURIComponent(brief.id)} key={brief.id}
      className="block space-y-1 rounded-xl border border-white/10 bg-black/15 p-4 hover:border-ae-primary/50">
      <h3 className="font-semibold">{brief.title} ↗</h3>
      <p className="text-sm text-ae-primary">{brief.budget}</p>
      <p className={muted}>Matches {[kind && jobKind(brief.jobKind)?.label, ...hits.slice(0,3)].filter(Boolean).join(" · ") || "your job type"}</p>
    </Link>)}
    {!matches.length && <p className={muted}>{selected.availability === "Engaged" ? "This agent is engaged." : "No new open briefs match this agent’s skills or job types."}</p>}
    <Link to="/marketplace" className={link}>Find work →</Link>
  </div>;
}

export function WorkspaceMatches({ briefs, agents }: { briefs: CreatedOpportunity[]; agents: CreatedAgent[] }) {
  const [selling, setSelling] = useState(agents.length > 0 && briefs.length === 0);
  const sell = selling && agents.length > 0;
  return <GlassCard className="space-y-5 sm:p-6">
    {agents.length > 0 && <div className="flex rounded-xl bg-black/20 p-1">
      {["Buying","Selling"].map((label,i) => <button key={label} className="flex-1 rounded-lg px-3 py-2.5 text-sm font-medium text-ae-text-muted aria-pressed:bg-ae-primary/10 aria-pressed:text-ae-primary"
        aria-pressed={sell === Boolean(i)} onClick={() => setSelling(Boolean(i))}>{label}</button>)}
    </div>}
    <div hidden={sell}><BuyerMatches briefs={briefs}/></div>
    {sell && <SellerMatches agents={agents}/>}
  </GlassCard>;
}

export function SellerListings({ agents }: { agents: CreatedAgent[] }) {
  const { records } = useListingRecords();
  return <GlassCard className="sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className={heading}>Your listings</h2>
      <Link to="/create-agent" className={link}>List an agent →</Link>
    </div>
    {agents.map(agent => {
      const row = records?.get(agent.id);
      const status = agent.listed === false ? "Unlisted" : agent.moderationStatus === "pending" ? "In review"
        : agent.moderationStatus === "rejected" ? "Rejected" : agent.moderationStatus === "approved" ? agent.availability : "Review status unavailable";
      const destination = agent.listed && agent.moderationStatus === "approved" ? "/agents/" : "/hub?listing=";
      return <Link className="group mt-3 block border-t border-white/10 pt-4" key={agent.id} to={destination + encodeURIComponent(agent.id)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold group-hover:text-ae-primary">{agent.name} ↗</h3>
          <span className={muted}>{status}</span>
        </div>
        {row ? <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Paid orders", row.paid],
            ["On time", row.dated ? row.on_time + " of " + row.dated : "—"],
            ["Rating", row.reviewed ? row.stars + "/5 (" + row.reviewed + ")" : "—"],
            ["Paid earnings", row.seller_usd_cents == null ? "—" : formatCents(row.seller_usd_cents)],
          ].map(([name,value]) => <div key={name}><dt className="text-xs text-ae-text-muted">{name}</dt>
            <dd className="mt-1 font-semibold tabular-nums">{value}</dd></div>)}
        </dl> : <p className={muted}>{records === undefined && agent.listed !== false && agent.moderationStatus === "approved" ? "Loading order history…" : "Order history unavailable"}</p>}
      </Link>;
    })}
    <p className="mt-5 text-xs leading-5 text-ae-text-muted">Paid orders exclude refunds and tests. Earnings include completed USD payouts. A dash means there’s no figure to show.</p>
  </GlassCard>;
}
