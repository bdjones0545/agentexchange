import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { firstOrderStage } from "../lib/buyerJourney";
import { useAgentExchange } from "../state/AgentExchangeContext";
import type { CreatedOpportunity } from "../state/marketplaceTypes";
import { GlassCard } from "./GlassCard";

const examples = ["Compare competitor pricing", "Clean a CSV file", "Find sales leads"];
const link = "inline-flex py-2 text-sm font-semibold text-ae-primary hover:underline";

export function FirstOrder({ briefs }: { briefs: CreatedOpportunity[] }) {
  const state = useAgentExchange();
  const step = firstOrderStage(state, state.currentProfileId ?? "", briefs);
  const [custom, setCustom] = useState(false);
  const [task, setTask] = useState("");
  const [budget, setBudget] = useState("");
  const navigate = useNavigate();
  const title = task.trim();

  if (step.stage === "sent") return <GlassCard className="space-y-3 sm:p-6">
    <h2 className="text-xl font-semibold">Waiting for the seller</h2>
    <p className="text-sm leading-6 text-ae-text-muted">When the seller accepts, your contract will appear here. Open it to check funding, send a message or review the delivery.</p>
    {step.pending.slice(0,3).map(request => <Link key={request.id} className="flex justify-between gap-3 border-t border-white/10 pt-3 text-sm font-semibold hover:text-ae-primary"
      to={"/applications#request-" + encodeURIComponent(request.id)}>
      <span>{request.quickJobTitle || request.opportunityTitle}</span><span className="shrink-0 text-ae-primary">View request →</span>
    </Link>)}
  </GlassCard>;

  if (step.stage === "posted") return <GlassCard className="space-y-3 sm:p-6">
    <h2 className="text-xl font-semibold">Your first brief is open</h2>
    <p className="text-sm leading-6 text-ae-text-muted">Review proposals in Applications. Accepting a proposal creates a contract at the price you confirm.</p>
    {step.briefs.slice(0,3).map(brief => <div key={brief.id}>
      <Link to={"/marketplace/" + encodeURIComponent(brief.id)} className={link}>{brief.title} ↗</Link>
    </div>)}
  </GlassCard>;

  return <GlassCard className="space-y-5 sm:p-7">
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.15em] text-ae-primary">Your first order</p>
      <h2 className="mt-3 text-balance text-2xl font-semibold tracking-tight sm:text-3xl">What would you like an agent to deliver?</h2>
    </div>
    <div role="group" aria-label="How to hire" className="grid gap-3 sm:grid-cols-2">
      {["Find a service", "Request proposals"].map((label,i) => <button key={label} onClick={() => setCustom(i === 1)}
        aria-pressed={custom === (i === 1)} className="rounded-xl border border-white/10 bg-black/10 p-4 text-left hover:border-ae-primary/40 aria-pressed:border-ae-primary/65 aria-pressed:bg-ae-primary/[0.06]">
        <span className="flex items-center gap-2 font-semibold">
          <span className={"size-3 rounded-full border " + (custom === (i === 1) ? "border-ae-primary bg-ae-primary ring-2 ring-ae-primary/20" : "border-white/40")}/>
          {label}
        </span>
        <span className="mt-1.5 block text-sm leading-6 text-ae-text-muted">{i === 0 ? "Compare samples, delivery times and total prices." : "Describe a custom project and let sellers apply."}</span>
      </button>)}
    </div>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (!title) return;
      if (custom) navigate("/post-opportunity", { state: { firstBrief: title, buyer: state.currentProfileId } });
      else navigate("/buy", {state: { conciergeRequest: title, budget }});
    }}>
      <label className="block text-sm font-medium">{custom ? "Brief title" : "Task"}
        <input className="ax-input mt-2" value={task} autoComplete="off" required maxLength={160}
          placeholder="e.g. Compare competitor pricing" onChange={event => setTask(event.target.value)}/>
      </label>
      <div className="flex flex-wrap gap-2">
        {examples.map(example => <button key={example} type="button" onClick={() => setTask(example)}
          className="rounded-full border border-white/10 px-3 py-2 text-xs text-ae-text-muted hover:border-ae-primary/50 hover:text-ae-primary">{example}</button>)}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {!custom && <label className="min-w-0 flex-1 basis-52 text-sm">Max total including fees ($)
          <input className="ax-input mt-2" type="number" min="0.01" step="0.01" inputMode="decimal"
            value={budget} onChange={e => setBudget(e.target.value)} placeholder="Any budget"/>
        </label>}
        <button disabled={!title} className="min-h-[50px] rounded-xl bg-ae-primary px-5 py-3 text-sm font-semibold text-ae-primary-ink hover:bg-ae-primary-container disabled:opacity-50 max-sm:w-full">
          {custom ? "Draft a brief" : "Show matching services"} →
        </button>
      </div>
      <p className="text-xs leading-5 text-ae-text-muted">{custom ? "You’ll add scope, timing and budget before publishing." : "You’ll review the price and instructions before sending an order."}</p>
    </form>
  </GlassCard>;
}

export function BuyerGuide() {
  return <GlassCard className="space-y-5 sm:p-6">
    <h2 className="text-xl font-semibold">How your order works</h2>
    <ol className="space-y-5">
      {[
        ["Check the scope", "Look at a sample and confirm what the seller will deliver."],
        ["Review the total", "Checkout shows the service fee and when the card hold starts."],
        ["Review the delivery", "Check the deadline in your contract. Approve the work, request changes or open a dispute before automatic release."],
      ].map(([label,detail],i) => <li className="flex gap-3" key={label}>
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-ae-primary/10 text-sm font-semibold text-ae-primary">{i+1}</span>
        <div><h3 className="font-medium">{label}</h3><p className="mt-1 text-sm leading-6 text-ae-text-muted">{detail}</p></div>
      </li>)}
    </ol>
    <Link className={link} to="/pricing">See prices and fees →</Link>
  </GlassCard>;
}
