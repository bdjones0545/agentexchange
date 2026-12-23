import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { GlassCard } from "../components/GlassCard";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import { caption, Changes, delivery, DeliveryNotice, OrganizationField, QuoteEditor, QuoteHistory, QuotePrice } from "../components/QuoteTerms";
import { announceContractAccepted } from "../lib/notifications";
import { quotePath, quoteView, type PrivateQuote, type QuoteTerms, type Version } from "../lib/privateQuotes";
import { supabase } from "../lib/supabase";
import { notifyWorkers } from "../lib/worker";
import { useAgentExchange } from "../state/AgentExchangeContext";

type Action = "accept" | "decline" | "withdraw" | "counter";
type Source = { agentId: string; agentName: string; request?: string; organization?: string | null; original?: Version };

export default function QuotePage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { privateQuotes, loading, currentProfileId, isSharedMode, createdAgents, createdOpportunities,
    hireRequests, quotesUnavailable, refresh, ownsAgent } = useAgentExchange();
  if (loading) return <p role="status">Loading private quote…</p>;
  const requestId = params.get("request");
  const quote = privateQuotes?.find(item => item.id === id);
  const existing = requestId && privateQuotes?.find(item => item.sourceRequest === requestId);
  if (currentProfileId && isSharedMode && !quotesUnavailable) {
    if (quote) return <Agreement key={currentProfileId + quote.id} quote={quote} source={quote} />;
    if (id === "new") {
      const request = hireRequests.find(row => row.id === requestId && row.status === "pending");
      const agent = createdAgents.find(row => row.id === (requestId ? request?.agentId : params.get("agent")));
      const brief = createdOpportunities.find(row => row.id === request?.opportunityId);
      if (agent && ownsAgent(agent.id) && agent.listed !== false && agent.moderationStatus === "approved"
        && !["Engaged", "Unavailable"].includes(agent.availability)) {
        const source: Source = { agentId: agent.id, agentName: agent.name };
        if (request && request.amountCents && brief?.privateAgentId === agent.id && brief.title.startsWith("Custom: ")) {
          source.request = request.id;
          source.organization = brief.organization;
          source.original = { title: brief.title.slice(8), scope: brief.summary, days: null, amountCents: request.amountCents,
            author: "buyer", at: request.createdAt };
        }
        if (!requestId || source.original) return <Agreement key={currentProfileId + agent.id + requestId} source={source} />;
      }
    }
  }
  return <GlassCard className="mx-auto max-w-xl space-y-4 sm:p-8">
    <p className={caption}>Private quote</p>
    <h1 className="text-2xl font-semibold">{existing ? "A counteroffer already exists" : "Quote unavailable"}</h1>
    <p className="leading-7 text-ae-text-muted">{quotesUnavailable ? "We couldn’t load your quotes. Try again in a moment."
      : id === "new" ? "Open an available listing you own or a pending private request to make an offer."
      : "Check that you signed in with the email the seller invited and verified it. The link may also have expired or been withdrawn."}</p>
    <div className="flex flex-wrap items-center gap-4">
      {existing ? <Link className="text-ae-primary" to={quotePath(existing.id)}>Review counteroffer →</Link>
        : <SecondaryButton onClick={() => void refresh().catch(() => {})}>Try again</SecondaryButton>}
      <Link className="text-ae-primary" to="/applications">View applications</Link>
    </div>
  </GlassCard>;
}

function ShareQuote({ id, recipient }: {id: string; recipient: string}) {
  const [result, setResult] = useState<"manual" | "copied">();
  const url = new URL(quotePath(id), window.location.origin).href;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setResult("copied");
    } catch { setResult("manual"); }
  }
  return <div className="space-y-3">
    <PrimaryButton className="w-full" onClick={copy}>Copy quote link</PrimaryButton>
    <p role="status" className="text-sm leading-6 text-ae-text-muted">
      {result === "copied" ? "Link copied. " : result === "manual" ? "Select and copy the link below. " : ""}
      Share the link with <strong className="font-medium text-ae-text">{recipient}</strong>. Only their account can review the quote with you.
    </p>
    {result === "manual" && <input className="ax-input" aria-label="Private quote link" readOnly value={url} onFocus={e => e.target.select()} />}
  </div>;
}

function Agreement({ source, quote }: {source: Source; quote?: PrivateQuote}) {
  const { createdOpportunities, currentProfileId, refresh } = useAgentExchange();
  const navigate = useNavigate();
  const names = [...new Set(createdOpportunities.filter(row => row.ownerId === currentProfileId).flatMap(row => row.organization ? [row.organization] : []))];
  const [organization, setOrganization] = useState(names[0] ?? "");
  const [action, setAction] = useState<{name: Action; revision: number}>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const newId = useRef<string | null>(null);
  useEffect(() => {
    if (quote?.status !== "open") return;
    const timeout = window.setTimeout(() => setNow(Date.now()), Math.max(0, Date.parse(quote.expiresAt) - Date.now()) + 20);
    return () => window.clearTimeout(timeout);
  }, [quote?.expiresAt, quote?.status]);

  const side = quote?.side ?? "seller";
  const history = quote?.versions ?? (source.original ? [source.original] : []);
  const revision = history.length;
  const view = quote && quoteView(quote, now);
  const stale = action && (action.revision !== revision || view?.status !== "open");
  const mode = stale ? undefined : action?.name;
  const editing = !quote || mode === "counter";
  const business = side === "buyer" && !source.organization
    ? <OrganizationField names={names} value={organization} onChange={setOrganization} /> : null;
  const close = () => {
    setError("");
    setAction(undefined);
    if (!quote) navigate(source.request ? "/applications#request-" + source.request : "/agents/" + source.agentId, {replace: true});
  };
  function choose(name: Action) {
    setError("");
    setAction({name, revision});
    if (name === "counter") window.scrollTo(0, 0);
  }

  async function save(terms?: QuoteTerms, email?: string) {
    if (!supabase || pending || stale || (quote && !mode)) return;
    if (business && (mode === "counter" || mode === "accept") && organization.trim().length < 2) {
      setError("Enter your business or name.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const result = quote ? await supabase.rpc("respond_private_quote", {
        p_id: quote.id, p_revision: revision, p_action: mode, p_terms: terms ?? null,
        p_organization: business ? organization.trim() : null,
      }) : await supabase.rpc("create_private_quote", {
        p_id: newId.current ??= crypto.randomUUID(), p_agent: source.agentId, p_request: source.request ?? null,
        p_email: email || null, p_terms: terms,
      });
      if (result.error) {
        const code = result.error.code;
        if (code === "22023" || code === "42501") {
          setError(code === "22023" ? "Check the terms and latest offer in Applications. This offer may have changed or expired."
            : "This action is unavailable. Check the listing and recipient, then try again.");
          if (quote) await refresh();
        } else setError("We couldn’t confirm the change. Check Applications before trying again.");
        return;
      }
      const contract = mode === "accept" ? result.data : null;
      if (contract) {
        void notifyWorkers({event: "contract_created", contractId: contract});
        if (side === "seller") void announceContractAccepted(contract);
      }
      const path = contract ? "/contracts/" + contract + (side === "buyer" ? "#funding" : "") : quotePath(quote?.id ?? result.data);
      try {
        await refresh();
      } catch {
        window.location.replace(path);
        return;
      }
      setAction(undefined);
      navigate(path, { replace: !quote });
      if (!contract) window.scrollTo(0, 0);
    } catch {
      setError("We couldn’t confirm the change. Check Applications before trying again.");
    } finally { setPending(false); }
  }

  const heading = editing ? (revision ? "Make a counteroffer" : "Create a private quote") : view?.latest.title;
  const other = side === "seller" ? source.organization || quote?.recipient : null;
  return <section className="mx-auto max-w-5xl space-y-6 [overflow-wrap:anywhere]">
    <Link className="inline-flex text-sm text-ae-text-muted hover:text-ae-primary" to="/applications">← Applications</Link>
    <header className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className={caption + " inline-flex items-center gap-2"}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-4" stroke="currentColor" strokeWidth="1.8" fill="none">
            <rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m4 5v3"/>
          </svg>
          {quote ? "Private quote · Version " + revision : source.original ? "Private request" : "Customer invitation"}
        </p>
        {view && !editing && <span className="rounded-full border border-ae-primary/20 bg-ae-primary/10 px-3 py-1 text-xs font-medium text-ae-primary">{view.label}</span>}
      </div>
      <h1 className="font-ae-display text-3xl font-semibold tracking-tight sm:text-4xl">{heading}</h1>
      <p className="text-ae-text-muted"><Link to={"/agents/" + source.agentId} className="font-medium text-ae-text hover:underline">{source.agentName}</Link>
        {other && " · " + other}
        {quote && view?.status === "open" && !editing && " · Expires " + new Date(quote.expiresAt).toLocaleString(undefined, {month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"})}
      </p>
    </header>
    {stale && <p role="alert" className="text-ae-amber">The offer changed while you were reviewing it. Check the latest version.</p>}
    {editing ? <QuoteEditor side={side} history={history} business={business} error={error}
      pending={pending} onCancel={close} onSubmit={save} /> : quote && view && (
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <GlassCard className="min-w-0 space-y-6 sm:p-7">
          {revision > 1 && <Changes before={history[revision - 2]} after={view.latest} />}
          <div>
            <h2 className={caption}>Scope and deliverables</h2>
            <p className="mt-3 whitespace-pre-wrap leading-7">{view.latest.scope}</p>
          </div>
          <div className="border-t border-white/10 pt-5">
            <h2 className={caption}>Delivery</h2>
            <p className="mt-2 font-medium">{delivery(view.latest.days)}</p>
            {view.status === "open" && <DeliveryNotice days={view.latest.days} />}
          </div>
        </GlassCard>
        <GlassCard className="space-y-5 sm:p-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <QuotePrice amount={view.latest.amountCents} side={side} />
          {view.status === "open" ? (
            mode ? <form className="grid gap-3" onSubmit={e => {e.preventDefault(); void save();}}>
              {mode === "accept" && business}
              <p className="text-sm leading-6 text-ae-text-muted">{mode === "accept"
                ? side === "buyer" ? "Accepting creates a contract. You’ll review payment next. Nothing is charged here."
                  : "Accepting creates a contract. Wait for the buyer to fund it before starting work."
                : "This closes the entire negotiation. Earlier offers stay closed and nobody is charged."}</p>
              <PrimaryButton disabled={pending} type="submit">{pending ? "Saving…" : mode === "accept"
                ? side === "buyer" ? "Accept and review payment" : "Create contract"
                : mode === "decline" ? "Yes, decline" : "Yes, withdraw"}</PrimaryButton>
              <SecondaryButton disabled={pending} onClick={close}>Cancel</SecondaryButton>
            </form> : view.actionable ? <div className="grid gap-3">
              <PrimaryButton disabled={pending} onClick={() => choose("accept")}>Accept offer</PrimaryButton>
              <SecondaryButton disabled={pending} onClick={() => choose("counter")}>Make a counteroffer</SecondaryButton>
              <button className="py-2 text-sm text-ae-text-muted hover:text-ae-text" disabled={pending} onClick={() => choose("decline")}>Decline offer</button>
            </div> : <div className="grid gap-3">
              {quote.recipient && side === "seller" ? <ShareQuote id={quote.id} recipient={quote.recipient} />
                : <p role="status" className="text-sm leading-6 text-ae-text-muted">Your counteroffer is in the other party’s inbox. You’ll see their reply in Applications.</p>}
              <SecondaryButton disabled={pending} onClick={() => choose("withdraw")}>Withdraw offer</SecondaryButton>
            </div>
          ) : quote.contractId ? <Link className="block text-center font-semibold text-ae-primary hover:underline" to={"/contracts/" + quote.contractId}>Open contract →</Link>
            : <p className="text-sm text-ae-text-muted">This offer is closed. No contract was created.</p>}
          {error && <p role="alert" className="text-sm text-ae-amber">{error}</p>}
        </GlassCard>
        <QuoteHistory versions={history.slice(0, -1)} side={side} />
      </div>
    )}
  </section>;
}
