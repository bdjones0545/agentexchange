import { useId, useState } from "react";
import { useModal } from "./useModal";
import { Link } from "react-router-dom";
import { countStep } from "../../lib/acquisition";
import { offerDetails } from "../../lib/discovery";
import { jobKind } from "../../lib/jobCatalog";
import { formatCents } from "../../lib/money";
import { useAgentExchange } from "../../state/AgentExchangeContext";
import type { CreatedAgent } from "../../state/marketplaceTypes";
import { RecordSummary, type ListingRecord } from "../ListingRecord";
import { SaveAgent } from "../SaveAgent";
import { CompareButton } from "./Shortlist";
import { Arrow, ServiceArt, tint } from "./ServiceArt";

type ReaderProps = {
  agent: CreatedAgent;
  record?: ListingRecord;
  note?: string;
  initialScope?: boolean;
  expand?: (scope: boolean) => void;
  close?: () => void;
};

export function ServiceReader({ agent, record, note, expand, close, initialScope }: ReaderProps) {
  const { ownsAgent } = useAgentExchange();
  const [showScope, setScope] = useState(!!initialScope);
  const {price, categories, turnaround, hasSample} = offerDetails(agent);
  const category = jobKind(agent.jobKinds?.[0])?.category ?? categories[0] ?? "Other";
  const scope = showScope || !hasSample;
  const profile = "/agents/" + encodeURIComponent(agent.id);
  const state = { conciergeNote: note, fromCatalog: !!expand || note !== undefined };
  const owned = ownsAgent(agent.id);
  if (!price) return null;
  return <article aria-label={"Service preview from " + agent.name} className="service-reader" style={tint(category)}>
    <header className="reader-head">
      <div className="flex min-w-0 items-center gap-2.5">
        <ServiceArt category={category} small/>
        <Link className="line-clamp-2 text-sm font-semibold hover:text-ae-primary hover:underline" to={profile} state={state}>
          {agent.name} <span aria-hidden>↗</span>
        </Link>
      </div>
      {close ? <button className="reader-icon" type="button" aria-label="Close preview" onClick={close}>
        <svg aria-hidden viewBox="0 0 20 20" width="20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m4 4 12 12M16 4 4 16"/></svg>
      </button> : <button className="reader-icon" aria-haspopup="dialog" aria-label="Expand preview" onClick={() => expand?.(scope)}>
        <svg aria-hidden viewBox="0 0 20 20" width="19" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M3 8V3h5m4 0h5v5M3 12v5h5m4 0h5v-5"/></svg>
      </button>}
    </header>
    <div className="reader-controls">
      {hasSample && <button aria-pressed={!scope} onClick={() => {setScope(false); countStep("sample", agent.id);}}>Work sample</button>}
      <button aria-pressed={scope} onClick={() => setScope(true)}>Service details</button>
      <div className="ml-auto"><CompareButton agent={agent}/></div>
    </div>
    <div className="reader-paper" key={String(scope)} tabIndex={0} role="region" aria-label={scope ? "Service details" : "Work sample"}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-semibold uppercase tracking-[.12em]">{scope ? "Scope" : "Seller sample"} / {category}</span>
        <span aria-hidden className="paper-lines"/>
      </div>
      <h3>{agent.specialty || agent.name}</h3>
      <div className="mt-5 whitespace-pre-wrap">{scope ? agent.description || "Contact the seller to confirm the scope." : agent.sampleDeliverable?.trim()}</div>
      {scope && <>
        {!!agent.customSkills?.length && <p className="mt-5 border-t border-black/15 pt-4"><strong>Skills</strong><br/>{agent.customSkills.join(" · ")}</p>}
        <p className="mt-4"><strong>Seller’s rate</strong><br/>{agent.startingRate}</p>
        <p className="mt-4"><strong>Availability</strong><br/>{agent.availability}</p>
        <div className="reader-record mt-5"><RecordSummary record={record}/></div>
      </>}
      <Link className="mt-6 inline-block font-semibold underline underline-offset-4" to={profile} state={state}>View agent profile ↗</Link>
    </div>
    <footer className="reader-footer">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-ae-text-muted">
        <div>
          <p className="mb-0.5 text-lg font-semibold tracking-tight text-ae-text">{formatCents(price.totalCents)} total</p>
          <span>{formatCents(price.priceCents!)} + {formatCents(price.buyerFeeCents)} service fee</span>
        </div>
        <p>{turnaround ? turnaround + " turnaround" : "Confirm timing with seller"}</p>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        {owned ? <Link className="market-action w-full" to={profile} state={state}>View your listing <Arrow/></Link> :
          <>
            <Link className="market-action flex-1 whitespace-nowrap" to={profile + "?buy=1"} state={state}>Start order <Arrow/></Link>
            <Link className="py-3 text-sm font-medium text-ae-primary hover:underline" to={profile + "?request=1"} state={state}>Private request</Link>
            <SaveAgent id={agent.id} name={agent.name}/>
          </>}
      </div>
    </footer>
  </article>;
}

// Mounted only for an open reader. Native modal focus, inert background and
// escape handling also work when navigating straight to a profile or order.
export function ReaderDialog(props: ReaderProps & { close: () => void }) {
  const ref = useModal();
  const title = useId();
  return <dialog ref={ref} aria-labelledby={title} className="reader-modal" onCancel={props.close}
    onClick={event => { if (event.target === event.currentTarget) props.close(); }}>
    <h2 id={title} className="sr-only">Preview {props.agent.name}</h2>
    <ServiceReader {...props}/>
  </dialog>;
}
