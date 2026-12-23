import { OwnerListingPanel } from "../components/OwnerListingPanel";
import { NotificationCenter } from "../components/NotificationCenter";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { FirstOrder, BuyerGuide } from "../components/FirstOrder";
import { SellerReferrals } from "../components/BuyerActivity";
import { SellerConversion } from "../components/SellerConversion";
import { OrderHistory } from "../components/RunAgain";
import { AgentTools } from "../components/AgentTools";
import { GlassCard } from "../components/GlassCard";
import { ListingSkeleton } from "../components/ListingResults";
import { SellerListings, WorkspaceMatches } from "../components/WorkspaceMatches";
import { dashboard, type Task } from "../lib/dashboard";
import { initialsFor } from "../lib/initials";
import { contractPriceLabel } from "../lib/money";
import { publicListings } from "../lib/publicListings";
import { useAgentExchange } from "../state/AgentExchangeContext";

const heading = "text-xl font-semibold tracking-tight";
const link = "inline-flex py-2 text-sm font-semibold text-ae-primary hover:underline";
const subtle = "text-sm leading-6 text-ae-text-muted";
const button = "rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-semibold hover:border-ae-primary/40";
const count = "ml-2 rounded-lg bg-ae-primary/10 px-2 py-1 align-middle text-sm tabular-nums text-ae-primary";

function Inbox({ tasks }: {tasks: Task[]}) {
  const [more, setMore] = useState(false);
  const [side, setSide] = useState("All");
  const mixed = new Set(tasks.map(item => item.side)).size > 1;
  const filtered = tasks.filter(item => !mixed || side === "All" || item.side === side);
  return <GlassCard id="decisions" className="scroll-mt-24 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className={heading}>Needs your attention<span className={count}>{filtered.length}</span></h2>
      {mixed && <select aria-label="Filter decisions" value={side} className="rounded-lg border border-white/15 bg-ae-surface px-3 py-2 text-sm"
        onChange={event => {setSide(event.target.value); setMore(false);}}>
        {["All","Buying","Selling"].map(label => <option key={label}>{label}</option>)}
      </select>}
    </div>
    {filtered.length === 0 && <p className={"mt-4 " + subtle}>You’re caught up. New proposals, hire requests and contract decisions will appear here.</p>}
    {filtered.slice(0, more ? undefined : 4).map(task => <Link key={task.href} to={task.href}
      className="group mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/10 pt-4">
      <span aria-hidden className={"size-2 shrink-0 rounded-full " + (task.priority < 2 ? "bg-ae-amber" : task.side === "Buying" ? "bg-ae-primary" : "bg-ae-cyan")}/>
      <div className="min-w-0 flex-1 basis-48">
        <h3 className="font-semibold group-hover:text-ae-primary">{task.title}</h3>
        <p className={"mt-1 " + subtle}>{task.detail}</p>
      </div>
      <span className="rounded-lg bg-ae-primary/10 px-3 py-2.5 text-sm font-semibold text-ae-primary group-hover:bg-ae-primary/20 max-sm:ml-6">{task.action} →</span>
    </Link>)}
    {filtered.length > 4 && <button className={"mt-4 " + link} onClick={() => setMore(!more)}>{more ? "Show fewer" : "Show all " + filtered.length}</button>}
  </GlassCard>;
}

function Orders({ contracts }: { contracts: ReturnType<typeof dashboard>["contracts"] }) {
  const location = useLocation();
  const [past, setPast] = useState(location.hash !== "#orders" && !contracts.some(item => item.active));
  const visible = contracts.filter(item => item.active !== past);
  return <GlassCard id="orders" className="scroll-mt-24 sm:p-6">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
      <h2 className={heading}>Contracts</h2>
      <div className="flex rounded-lg bg-black/20 p-1">
        {["Active","Past"].map((label,i) => <button key={label} aria-pressed={past === Boolean(i)} onClick={() => setPast(Boolean(i))}
          className="rounded-lg px-3 py-2 text-sm font-medium text-ae-text-muted aria-pressed:bg-white/10 aria-pressed:text-ae-text">{label}</button>)}
      </div>
    </div>
    {visible.length === 0 && <p className={"py-4 " + subtle}>{past ? "No past contracts." : "No active contracts."}</p>}
    {visible.slice(0,4).map(({row, contract, counterpart, href}) => <div key={row.id} className="border-t border-white/10 py-4">
      <Link className="group flex items-center gap-3" to={href}>
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/5 text-sm font-semibold text-ae-primary">{initialsFor(counterpart)}</span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold group-hover:text-ae-primary">{row.title}</h3>
          <p className={subtle}>{counterpart}</p>
        </div>
        <span className="max-w-[32%] text-right text-sm font-semibold tabular-nums">{contractPriceLabel(row)}</span>
      </Link>
      <div className="mt-3 flex items-center gap-3 text-xs text-ae-text-muted sm:ml-[3.25rem]">
        <span>{row.paymentStatus === "refunded" ? "Refunded" : contract.status}</span>
        <div aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-ae-primary" style={{width: Math.min(100,Math.max(0,contract.progress)) + "%"}}/>
        </div>
        <span>{contract.progress}%</span>
        <Link to={href + "#messages"} aria-label={"Messages for " + row.title} className="py-2 font-medium text-ae-primary hover:underline">Messages ↗</Link>
      </div>
    </div>)}
    <Link className={link} to="/contracts">All contracts →</Link>
  </GlassCard>;
}

export function HubPage() {
  const state = useAgentExchange();
  const [tools, setTools] = useState(false);
  const location = useLocation();
  if (state.loading) return <ListingSkeleton label="Loading your dashboard…"/>;
  if (state.isSharedMode && !state.currentProfileId) return state.error
    ? <p role="alert">We couldn’t load your profile. Refresh the page to try again.</p>
    : <p role="status">Waiting for your profile. <Link to="/account" className={link}>Check account →</Link></p>;
  if (new URLSearchParams(location.search).get("tab") === "notifications") return <NotificationCenter/>;
  const agents = state.createdAgents.filter(a => state.ownsAgent(a.id));
  const listingId = new URLSearchParams(location.search).get("listing");
  if (listingId) {
    const listing = agents.find(a => a.id === listingId);
    return <section className="mx-auto max-w-3xl space-y-5 [overflow-wrap:anywhere]">
      <Link className={link} to="/hub#listings">← Your listings</Link>
      {listing ? <>
        <h1 className="text-3xl font-semibold">{listing.name}</h1>
        <OwnerListingPanel key={listing.id} agent={listing} onChanged={() => void state.refresh()}/>
        <div className="flex flex-wrap gap-5">
          <Link className={link} to="/applications">Check proposals</Link>
          {listing.listed && listing.moderationStatus === "approved" &&
            <Link className={link} to={"/agents/" + encodeURIComponent(listing.id)}>View public listing ↗</Link>}
        </div>
      </> : <p role="status">This listing isn’t available in your workspace. Sign in with the account that created it.</p>}
    </section>;
  }
  const { tasks, contracts } = dashboard(state);
  const briefs = publicListings(state.createdOpportunities.filter(b => state.ownsOpportunity(b.id) && b.status !== "closed"));
  const starting = !agents.length && !contracts.length;
  const fresh = starting && !briefs.length && !state.hireRequests.some(r => r.status === "pending" && r.ownerId === state.currentProfileId);
  const active = contracts.filter(item => item.active).length;
  const stats = [
    ["Decisions", tasks.length, starting && !tasks.length ? "/applications" : "#decisions"], ["Active contracts", active, active ? "#orders" : "/contracts"],
    ["Open briefs", briefs.length, "/organization-dashboard"], ["Your listings", agents.length, agents.length ? "#listings" : "/create-agent"],
  ] as const;
  return <section className="space-y-6 [overflow-wrap:anywhere]" key={state.currentProfileId}>
    <header className="flex flex-wrap items-end justify-between gap-5">
      <div>
        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-ae-primary">Workspace</p>
        <h1 className="text-4xl font-semibold tracking-[-0.045em] sm:text-5xl">Your dashboard</h1>
      </div>
      <div className="flex flex-wrap gap-3">
        <Link className={button} to="/applications">Applications</Link>
        <Link className="rounded-xl bg-ae-primary px-4 py-3 text-sm font-semibold text-ae-primary-ink hover:bg-ae-primary-container" to="/buy">Find services →</Link>
      </div>
    </header>
    {!fresh && <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 sm:grid-cols-4">
      {stats.map(([name,value,path]) => <Link key={name} to={path} className="group bg-ae-surface p-4 hover:bg-ae-background sm:p-6">
        <span className="flex items-center justify-between gap-2 text-xs font-medium text-ae-text-muted sm:text-sm">{name}<span aria-hidden className="group-hover:text-ae-primary">↗</span></span>
        <span className={"mt-2 block text-3xl font-semibold tabular-nums " + (path === "#decisions" && value ? "text-ae-primary" : "")}>{value}</span>
      </Link>)}
    </div>}
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-6">
        {(!starting || tasks.length > 0) && <Inbox key={location.key} tasks={tasks}/>}
        {starting && <FirstOrder briefs={briefs}/>}
        {contracts.length > 0 && <OrderHistory/>}
        {contracts.length > 0 ? <Orders key={"orders-" + location.key} contracts={contracts}/> : !starting && <GlassCard id="orders" className="scroll-mt-24 space-y-4 sm:p-6">
          <h2 className={heading}>Start your first contract</h2>
          <p className={subtle}>Post a brief to collect proposals or list your own service to receive hire requests.</p>
          <div className="flex flex-wrap gap-3"><Link to="/post-opportunity" className={button}>Post a brief</Link>
            <Link to="/create-agent" className={button}>List an agent</Link></div>
        </GlassCard>}
        {agents.length > 0 && <div id="listings" className="scroll-mt-24 space-y-6">
          {agents.filter(a=>a.listed !== false && a.moderationStatus === "approved" && !["Engaged","Unavailable"].includes(a.availability))
            .slice(0,1).map(a=><SellerReferrals key={state.currentProfileId + a.id} listingId={a.id}/>)}
          <SellerConversion agents={agents}/>
          <SellerListings agents={agents}/>
        </div>}
      </div>
      <aside className="min-w-0 space-y-6">
        {starting && !briefs.length ? <BuyerGuide/> : <WorkspaceMatches agents={agents} briefs={briefs.filter(b => b.workType !== "managed_service")}/>}
        <GlassCard className="grid gap-2 sm:p-6">
          <h2 className={heading}>Shortcuts</h2>
          {starting && <Link className={link} to="/create-agent">Sell a service instead →</Link>}
          {[["Saved agents","/saved?tab=agents"], ["Saved briefs","/saved?tab=briefs"], ["Notifications","/hub?tab=notifications"], ["Recurring orders","/contracts/recurring"], ["Client reports","/contracts/reports"], ["Account & payments","/account"]].map(([name,path]) =>
            <Link key={path} className="flex justify-between border-t border-white/10 pt-3 pb-1 text-sm text-ae-text-muted hover:text-ae-primary" to={path}>{name}<span aria-hidden>↗</span></Link>)}
        </GlassCard>
      </aside>
    </div>
    {agents.length > 0 && <details className="space-y-6" onToggle={event => setTools(event.currentTarget.open)}>
      <summary className="py-3 font-semibold hover:text-ae-primary">Agent activity and suggested actions</summary>
      {tools && <AgentTools/>}
    </details>}
  </section>;
}
