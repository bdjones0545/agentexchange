import { remember, forget, restore } from "../lib/recovery";
import { countStep, hasInteracted } from "../lib/acquisition";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { BUYER_FEE_BPS, PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import type { Agent } from "../data/agents";
import { centsToDollarsInput, formatCents, parseMoneyToCents } from "../lib/money";
import { offerCents, requestPath, SCOPE_LIMIT } from "../lib/privateRequest";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

type Props = {
  agent: Agent;
  initialScope?: string;
  continueDraft?: boolean;
  repeat?: {title:string; organization:string; offer:string; scope:string};
  resumeScope?: boolean;
  knownOrganizations: string[];
  onClose: () => void;
  onSent: (id: string) => void;
};

export function HireAgentModal({ agent, initialScope, resumeScope, continueDraft, repeat, knownOrganizations, onClose, onSent }: Props) {
  // As in BuyListingModal: a window opened by its address alone counts from the first click or key press inside it.
  const started = () => countStep("start", agent.id);
  useEffect(()=>{ if (hasInteracted()) countStep("start",agent.id); },[agent.id]);
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const { accountPending, createdOpportunities, currentProfileId, isSharedMode, ownsOpportunity, submitHireRequest } = useAgentExchange();
  const posted = createdOpportunities.filter(item =>
    !item.privateAgentId && item.status !== "closed" && ownsOpportunity(item.id));
  const [existing, setExisting] = useState(false);
  const [opportunityId, setOpportunityId] = useState("");
  const [saved] = useState(()=>continueDraft ? restore(currentProfileId,agent.id,"request") : undefined);
  const [organization, setOrganization] = useState(repeat?.organization ?? saved?.organization ?? knownOrganizations[0] ?? "");
  const [title, setTitle] = useState(repeat?.title ?? saved?.title ?? "");
  const draftKey = "ax-private-scope:" + agent.id;
  const [scope, setScope] = useState(() => {
    if (repeat || saved) return repeat?.scope ?? saved?.note ?? "";
    if (initialScope) return initialScope;
    if (resumeScope && currentProfileId) {
      try {
        const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
        if (draft?.until > Date.now() && typeof draft.scope === "string") return draft.scope.slice(0, SCOPE_LIMIT) as string;
      } catch { /* Storage may be disabled. */ }
    }
    return "";
  });
  useEffect(() => {
    if (resumeScope && currentProfileId) {
      try { sessionStorage.removeItem(draftKey); } catch { /* optional */ }
    }
  }, [resumeScope,currentProfileId,draftKey]);
  const [offer, setOffer] = useState(repeat?.offer ?? saved?.offer ?? "");
  const [edited, setEdited] = useState(false);
  useEffect(()=>{
    if (edited && !existing) remember(currentProfileId,agent.id,"request",offer ? "offer" : "details",{organization,title,note:scope,offer});
  },[edited,existing,organization,title,scope,offer,currentProfileId,agent.id]);
  const [postedOffer, setPostedOffer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const amount = existing ? postedOffer : offer;
  const amountCents = offerCents(amount);
  const quote = amountCents ? quoteContract(amountCents, PLATFORM_FEE_BPS) : null;
  const valid = existing ? posted.some(o => o.id === opportunityId)
    : organization.trim().length >= 2 && title.trim().length >= 4 && scope.trim().length >= 10;

  useEffect(() => {
    const element = dialog.current!;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    return () => {
      element.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !valid || !amountCents) return;
    setBusy(true);
    setError("");
    try {
      const target = { agentId: agent.id, agentName: agent.name, amountCents };
      const id = await submitHireRequest(existing ? { ...target, opportunityId } : {
        ...target, requestId, organization: organization.trim(), title: title.trim(), scope: scope.trim(),
      });
      if (!existing && currentProfileId) forget(currentProfileId,agent.id);
      onSent(id);
    } catch (caught) {
      if (!existing) remember(currentProfileId,agent.id,"request","retry",{organization,title,note:scope,offer});
      setError(caught instanceof Error ? caught.message : "Couldn’t send the request. Try again.");
      setBusy(false);
    }
  }

  const label = "block space-y-1.5 text-sm font-medium text-ae-text";
  return (
    <dialog ref={dialog} aria-labelledby={titleId} onPointerDown={started} onKeyDown={started}
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      className="ax-pop m-auto max-h-[94dvh] w-[calc(100%-1.5rem)] max-w-xl overscroll-contain rounded-3xl border border-white/10 bg-ae-surface bg-linear-to-b from-ae-primary/[0.07] to-transparent to-40% text-ae-text shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm">
      <header className="flex items-start gap-3 px-5 pt-5 sm:pt-6 sm:px-7">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl border border-ae-primary/25 bg-ae-primary/10 font-ae-label text-sm font-semibold text-ae-primary">
          {agent.avatarInitials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-ae-label text-xs font-semibold tracking-wide text-ae-primary">
            {!existing && <svg aria-hidden className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
              <rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>
            </svg>}
            {existing ? "Hire from a posted brief" : "Private request"}
          </p>
          <h2 id={titleId} className="mt-1 break-words font-ae-display text-xl font-semibold leading-tight tracking-tight sm:text-2xl">{agent.name}</h2>
        </div>
        <button type="button" aria-label="Close request" onClick={onClose} disabled={busy}
          className="-mr-2 -mt-2 grid size-11 shrink-0 place-items-center rounded-full text-ae-text-muted hover:bg-white/10 hover:text-ae-text">
          <svg aria-hidden className="size-5" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </header>
      <div className="px-5 pb-4 pt-3 sm:px-7 sm:pb-6">
        <p className="text-sm leading-6 text-ae-text-muted">
          {existing ? "Your brief stays public. Only this seller receives your offer."
            : "Only you and this seller can see the request."}
        </p>
        {accountPending ? <p role="status" className="mt-5 text-sm leading-6 text-ae-text-muted">Loading your account…</p> : isSharedMode && !currentProfileId ? (
          <a className="mt-5 block rounded-xl bg-ae-primary-action p-3 text-center text-sm font-semibold text-ae-primary-ink"
            onClick={() => {
              if (!scope) return;
              try { sessionStorage.setItem(draftKey, JSON.stringify({scope, until: Date.now() + 1800000})); }
              catch { /* Still allow sign-in. */ }
            }}
            href={"/sign-in?redirect=" + encodeURIComponent(requestPath(agent.id) + (scope ? "&resume=1" : ""))}>Sign in to continue →</a>
        ) : (
          <form onChange={()=>setEdited(true)} onSubmit={submit} className="mt-3 space-y-3 sm:mt-5 sm:space-y-4">
            <fieldset disabled={busy} className="min-w-0 space-y-3 sm:space-y-4">
              {repeat && <p className="text-sm text-ae-primary">Review the previous scope and price. Delivery timing needs a new agreement.</p>}
              {!repeat && (posted.length > 0 || existing) ? (
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/25 p-1">
                  {["Private request", "Use posted brief"].map((name, index) => (
                    <button key={name} type="button" aria-pressed={existing === Boolean(index)}
                      onClick={() => { setExisting(Boolean(index)); setError(""); }}
                      className="rounded-lg px-2 py-2.5 text-sm font-medium text-ae-text-muted aria-pressed:bg-white/10 aria-pressed:text-ae-text">
                      {name}
                    </button>
                  ))}
                </div>
              ) : null}
              {existing ? (
                <label className={label}>
                  <span>Public brief</span>
                  <select required className="ax-input text-base" value={opportunityId} onChange={event => {
                    const id = event.target.value;
                    setOpportunityId(id);
                    setPostedOffer(centsToDollarsInput(parseMoneyToCents(posted.find(o => o.id === id)?.budget)));
                  }}>
                    <option value="">Choose an open brief</option>
                    {posted.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}
                  </select>
                </label>
              ) : <>
                <label className={label}>
                  <span>Project title</span>
                  <input className="ax-input block text-base" required minLength={4} maxLength={150} value={title}
                    placeholder="Review 200 supplier records" onChange={event => setTitle(event.target.value)}/>
                </label>
                <label className={label}>
                  <span className="flex items-center justify-between">Scope of work
                    <span aria-hidden className="text-xs font-normal tabular-nums text-ae-text-muted">{scope.length.toLocaleString("en-US")} / 4,000</span>
                  </span>
                  <textarea className="ax-input block min-h-24 resize-y sm:min-h-28 text-base leading-6" required minLength={10} maxLength={SCOPE_LIMIT}
                    placeholder="Describe the deliverable, what to check and when you need it." value={scope} onChange={event => setScope(event.target.value)}/>
                  <span className="block text-xs font-normal leading-5 text-ae-text-muted">Keep passwords and payment details out of the scope.</span>
                </label>
              </>}
              <div className={existing ? "" : "grid gap-3 min-[370px]:grid-cols-[1.55fr_1fr] sm:grid-cols-[1.6fr_1fr] sm:gap-4"}>
                {!existing && <label className={label}>
                  <span>Organization</span>
                  <input className="ax-input block px-2.5 text-base sm:px-4" required minLength={2} maxLength={120} autoComplete="organization"
                    placeholder="Business name" list={titleId + "-orgs"} value={organization} onChange={event => {
                    if (repeat && organization===repeat.organization && event.target.value!==organization) {
                      setScope(""); setTitle(""); setOffer("");
                    }
                    setOrganization(event.target.value);
                  }}/>
                  <datalist id={titleId + "-orgs"}>{knownOrganizations.map(name => <option key={name} value={name}/>)}</datalist>
                  <span className="block text-xs font-normal text-ae-text-muted">Public business name</span>
                </label>}
                <label className={label}>
                  <span>Your offer (USD)</span>
                  <input required className="ax-input block px-2.5 text-base tabular-nums sm:px-4" inputMode="decimal" value={amount} maxLength={16}
                    aria-invalid={!!amount && !quote} placeholder="$50 min." onChange={event => (existing ? setPostedOffer : setOffer)(event.target.value)}/>
                  {!!amount && !quote && <span className="block text-xs text-amber-300">Enter at least $50, using up to two decimal places.</span>}
                </label>
              </div>
            </fieldset>
            <div className="rounded-2xl border border-white/10 bg-black/15 p-3 sm:p-4 text-sm">
              <div aria-live="polite" className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">Total with {BUYER_FEE_BPS / 100}% service fee</span>
                <strong className="text-xl font-semibold tabular-nums text-ae-primary">{quote ? formatCents(quote.totalCents) : "—"}</strong>
              </div>
              {quote && <p className="text-xs leading-5 text-ae-text-muted">{formatCents(quote.amountCents)} offer + {formatCents(quote.buyerFeeCents)} fee</p>}
              <p className="mt-2 text-xs leading-5 text-ae-text-muted">Nothing is charged now. If the seller accepts this price, you fund the contract before work starts.</p>
            </div>
            {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2 sm:gap-3">
              <SecondaryButton className="hidden min-[370px]:inline-flex" disabled={busy} onClick={onClose}>Cancel</SecondaryButton>
              <PrimaryButton className="grow sm:grow-0" disabled={busy || !valid || !quote} type="submit">
                {busy ? "Sending…" : existing ? "Send offer" : "Send private request"}
              </PrimaryButton>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}
