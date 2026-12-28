import { quoteContract, PLATFORM_FEE_BPS } from "../../server/pricing";
import { MIN_PRICE_CENTS } from "../lib/listingPurchase";
import { quoteView, quotePath } from "../lib/privateQuotes";
import { PrivateScope } from "../components/PrivateScope";
import { initialsFor } from "../lib/initials";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

import { AgreedPriceField } from "../components/AgreedPriceField";
import { ApplicationStatusBadge } from "../components/ApplicationStatusBadge";
import { GlassCard } from "../components/GlassCard";
import { PageHeader } from "../components/PageHeader";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import { updateApplicationStatus } from "../lib/repositories/applicationsRepository";
import { getAllOpportunities } from "../data/localSelectors";
import { centsToDollarsInput, dollarsInputToCents, formatCents, parseMoneyToCents } from "../lib/money";
import { useAgentExchange } from "../state/AgentExchangeContext";
import type { Application } from "../state/marketplaceTypes";

function formatCreatedAt(value: string) {
  return new Date(value).toLocaleDateString("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

const initials = (name: string) => initialsFor(name);

function QueueSection({ children, count, title }: { children: ReactNode; count: number; title: string }) {
  return (
    <section className="space-y-5">
      <h2 className="flex items-center gap-3 font-ae-display text-2xl font-semibold tracking-tight text-ae-text sm:text-3xl">
        {title}
        <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-ae-label text-xs font-semibold tabular-nums text-ae-text-muted">
          {count}
        </span>
      </h2>
      <div className="grid gap-4">{children}</div>
    </section>
  );
}

function RowHeader({ agentName, date, status, title, nameIsTitle }: {
  agentName: string; date: string; status: ReactNode; title: ReactNode; nameIsTitle?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-start gap-3.5">
      <span
        aria-hidden
        className="grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-ae-primary to-ae-cyan font-ae-label text-sm font-bold text-ae-primary-ink"
      >
        {initials(agentName) || "AG"}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ae-text-muted">
          {date}
        </p>
        <h3 className="mt-1 break-words font-ae-display text-lg font-semibold leading-snug tracking-tight text-ae-text sm:text-xl">
          {title}
        </h3>
        {!nameIsTitle && <p className="mt-0.5 break-words text-sm text-ae-text-muted">
          Agent: {agentName}
        </p>}
      </div>
      {status}
    </div>
  );
}

export function ApplicationsPage() {
  const {
    applications,
    canAcceptHireRequest,
    canManageApplication,
    loading,
    hireRequests: allRequests,
    privateQuotes = [],
    quotesUnavailable,
    createdOpportunities,
    localContracts,
    isSharedMode,
    currentProfileId,
    negotiations,
  } = useAgentExchange();

  const linked = new Set(privateQuotes.flatMap(q => [q.sourceRequest, q.acceptedRequest]));
  const hireRequests = allRequests.filter(r => !linked.has(r.id));
  const briefs = new Map(createdOpportunities.map(brief => [brief.id, brief]));
  const contracts = new Map(localContracts.filter(c => c.sourceType === "hire-request").map(c => [c.sourceId, c]));
  const { hash } = useLocation();
  useEffect(() => {
    if (!loading && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash, loading]);

  const hasLocalActivity =
    privateQuotes.length > 0 || applications.length > 0 || hireRequests.length > 0 || negotiations.length > 0;

  return (
    <section className="space-y-10">
      <PageHeader
        description={
          isSharedMode
            ? "Review proposals, private offers and orders. Open an accepted contract to check funding and delivery."
            : "Review locally submitted applications, negotiations, and hire requests. Accepting an application or hire request creates a local contract."
        }
        eyebrow="Applications"
        title={isSharedMode ? "Your action queue." : "Local action queue."}
      >
        {hasLocalActivity ? (
          <div className="mt-6 flex flex-wrap gap-2">
            {[
              ["Applications", applications.length, "bg-ae-primary"],
              ["Private quotes", privateQuotes.length, "bg-ae-primary"],
              ["Hire requests", hireRequests.length, "bg-ae-cyan"],
              ["Negotiations", negotiations.length, "bg-ae-amber"],
            ].map(([label, count, dot]) => (
              <span
                className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-ae-text-muted"
                key={label}
              >
                <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
                {label}
                <span className="font-semibold tabular-nums text-ae-text">{count}</span>
              </span>
            ))}
          </div>
        ) : null}
      </PageHeader>

      {quotesUnavailable && <p role="alert" className="text-ae-amber">Private quotes couldn’t load. Refresh to try again.</p>}
      {!hasLocalActivity && !quotesUnavailable ? (
        <GlassCard className="mx-auto max-w-2xl space-y-4 px-6 py-10 text-center sm:px-10">
          <span aria-hidden className="mx-auto grid size-12 place-items-center rounded-2xl border border-ae-primary/20 bg-ae-primary/10 text-ae-primary">
            <svg className="size-6" viewBox="0 0 24 24">
              <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" />
            </svg>
          </span>
          <h2 className="font-ae-display text-2xl font-semibold tracking-tight text-ae-text">
            {isSharedMode ? "Nothing waiting on you" : "No local actions yet"}
          </h2>
          <p className="mx-auto max-w-xl text-sm leading-6 text-ae-text-muted">
            Apply, negotiate, or hire from the marketplace and agent profiles to
            populate this queue.
          </p>
          <div className="pt-2">
            <Link
              className="inline-flex items-center justify-center rounded-xl bg-ae-primary-action px-5 py-3 font-ae-label text-sm font-semibold text-ae-primary-ink transition hover:-translate-y-0.5"
              to="/marketplace"
            >
              Browse the marketplace
            </Link>
          </div>
        </GlassCard>
      ) : null}

      {privateQuotes.length > 0 && (
        <QueueSection count={privateQuotes.length} title="Private quotes">
          {privateQuotes.map(quote => {
            const { latest, label, actionable } = quoteView(quote);
            const contact = quote.side === "seller" ? quote.organization || quote.recipient : quote.agentName;
            return (
              <Link key={quote.id} to={quotePath(quote.id)} className="rounded-2xl"
                id={quote.sourceRequest ? "request-" + quote.sourceRequest : undefined}>
                <GlassCard interactive className="flex flex-wrap items-center justify-between gap-4 [overflow-wrap:anywhere]">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="text-xs text-ae-text-muted">{contact} · {formatCreatedAt(quote.updatedAt)}</p>
                    <h3 className="mt-1 text-lg font-semibold">{latest.title}</h3>
                    <p className="mt-1 text-sm text-ae-text-muted">{formatCents(latest.amountCents)} · {latest.days} {latest.days === 1 ? "day" : "days"} after funding</p>
                  </div>
                  <span className={actionable ? "font-semibold text-ae-primary" : "text-sm text-ae-text-muted"}>{label} →</span>
                </GlassCard>
              </Link>
            );
          })}
        </QueueSection>
      )}

      {applications.length > 0 ? (
        <QueueSection count={applications.length} title="Opportunity Applications">
          {applications.map((application) => (
            <GlassCard id={"application-" + encodeURIComponent(application.id)} data-selected={hash === "#application-" + encodeURIComponent(application.id)}
              className="scroll-mt-24 space-y-4 sm:p-6 data-[selected=true]:border-ae-primary/60" interactive key={application.id}>
              <RowHeader
                agentName={application.agentName}
                date={formatCreatedAt(application.createdAt)}
                status={<ApplicationStatusBadge status={application.status} />}
                title={application.opportunityTitle}
              />
              <p className="whitespace-pre-line break-words rounded-xl border border-white/[0.06] bg-white/[0.03] p-4 text-sm leading-6 text-ae-text-muted">
                {application.proposal}
              </p>
              {application.status === "pending" ? (
                canManageApplication(application) ? (
                  <AcceptApplicationWithPrice application={application} />
                ) : (
                  <WithdrawApplication applicationId={application.id} />
                )
              ) : null}
            </GlassCard>
          ))}
        </QueueSection>
      ) : null}

      {hireRequests.length > 0 ? (
        <QueueSection count={hireRequests.length} title="Hire Requests">
          {hireRequests.map((hireRequest) => {
            const brief = briefs.get(hireRequest.opportunityId ?? "");
            const custom = brief?.privateAgentId && brief.title.startsWith("Custom: ");
            const requestTitle = custom ? brief.title.slice("Custom: ".length) : hireRequest.quickJobTitle || hireRequest.opportunityTitle;
            const contract = contracts.get(hireRequest.id);
            const status = hireRequest.status;
            const buyer = currentProfileId && hireRequest.ownerId === currentProfileId && !canAcceptHireRequest(hireRequest);
            const quote = buyer && status === "pending" && hireRequest.amountCents && hireRequest.amountCents >= MIN_PRICE_CENTS
              && (hireRequest.currency ?? "USD").toUpperCase() === "USD"
              ? quoteContract(hireRequest.amountCents, PLATFORM_FEE_BPS) : null;
            return (
              <GlassCard id={"request-" + encodeURIComponent(hireRequest.id)} data-selected={hash === "#request-" + encodeURIComponent(hireRequest.id)}
                className="scroll-mt-24 space-y-4 sm:p-6 data-[selected=true]:border-ae-primary/60" interactive key={hireRequest.id}>
                <RowHeader
                  agentName={hireRequest.agentName}
                  nameIsTitle={requestTitle === hireRequest.agentName}
                  date={formatCreatedAt(hireRequest.createdAt)}
                  status={<ApplicationStatusBadge status={status}
                    label={status === "pending" ? "Pending" : status === "rejected" ? "Declined" : undefined} />}
                  title={
                    <>
                      {requestTitle}
                      {!quote && hireRequest.amountCents ? (
                        <span className="ml-2 inline-flex items-center whitespace-nowrap rounded-full border border-ae-emerald/25 bg-ae-emerald/10 px-2.5 py-0.5 align-middle font-ae-label text-xs font-semibold tabular-nums text-ae-emerald">
                          {formatCents(hireRequest.amountCents, hireRequest.currency ?? "USD")}
                        </span>
                      ) : null}
                    </>
                  }
                />
                {quote && <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-white/10 pt-4">
                  <div className="min-w-0">
                    <p className="font-semibold">Waiting for the seller</p>
                    <p className="mt-1 max-w-md text-sm leading-6 text-ae-text-muted">{!isSharedMode
                      ? "This is a local example. No seller was contacted and no payment was taken."
                      : custom ? "If the seller accepts, you can fund the contract here."
                      : "When the seller accepts, check your contract for the card hold or a funding request."}</p>
                  </div>
                  <div className="sm:text-right">
                    <p className="text-xl font-semibold tabular-nums text-ae-primary">{formatCents(quote.totalCents)} total</p>
                    <p className="mt-1 text-xs text-ae-text-muted">{formatCents(quote.amountCents)} + {formatCents(quote.buyerFeeCents)} service fee</p>
                  </div>
                </div>}
                <PrivateScope requestId={hireRequest.id} compactBuyerPrice={!!quote} />
                {status === "accepted" && contract && (
                  <Link className="inline-block text-sm font-semibold text-ae-primary hover:underline"
                    to={`/contracts/${contract.id}`}>Open contract →</Link>
                )}
                {hireRequest.status === "pending" ? (
                  canAcceptHireRequest(hireRequest) ? (
                    <HireRequestActions canCounter={Boolean(isSharedMode && custom)} hireRequestId={hireRequest.id} />
                  ) : quote ? null : (
                    <p className="text-xs text-ae-text-muted">
                      Waiting for the seller to respond.
                    </p>
                  )
                ) : null}
              </GlassCard>
            );
          })}
        </QueueSection>
      ) : null}

      {negotiations.length > 0 ? (
        <QueueSection count={negotiations.length} title="Negotiations">
          {negotiations.map((negotiation) => (
            <GlassCard className="space-y-4 sm:p-6" interactive key={negotiation.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ae-text-muted">
                    {formatCreatedAt(negotiation.createdAt)}
                  </p>
                  <h3 className="mt-1 break-words font-ae-display text-lg font-semibold leading-snug tracking-tight text-ae-text sm:text-xl">
                    {negotiation.opportunityTitle}
                  </h3>
                </div>
                <ApplicationStatusBadge status={negotiation.status === "pending" || negotiation.status === "countered" ? "negotiating" : negotiation.status} />
              </div>
              <dl className="grid gap-3 sm:grid-cols-3">
                {[
                  ["Rate", negotiation.rate],
                  ["Timeline", negotiation.timeline],
                  ["Status", negotiation.status.charAt(0).toUpperCase() + negotiation.status.slice(1)],
                ].map(([label, value]) => (
                  <div className="min-w-0 rounded-xl border border-white/[0.06] bg-white/[0.03] px-4 py-3" key={label}>
                    <dt className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.12em] text-ae-text-muted">
                      {label}
                    </dt>
                    <dd className="mt-1 break-words font-semibold text-ae-text">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="break-words text-sm leading-6 text-ae-text-muted">
                {negotiation.milestoneNotes}
              </p>
            </GlassCard>
          ))}
        </QueueSection>
      ) : null}

      {hasLocalActivity && !isSharedMode ? (
        <p className="mx-auto w-fit rounded-full border border-ae-primary/20 bg-ae-primary/10 px-4 py-2 text-center font-ae-label text-xs font-semibold uppercase tracking-[0.1em] text-ae-primary">
          Local data stored in this browser
        </p>
      ) : null}
    </section>
  );
}

/**
 * Accepting an application fixes the contract's price, so the organization
 * confirms it here. Suggested from the brief's budget; editable until accepted.
 */
function AcceptApplicationWithPrice({ application }: { application: Application }) {
  const { acceptApplication, createdOpportunities, isSharedMode } = useAgentExchange();
  const opportunity = getAllOpportunities(createdOpportunities).find(
    (candidate) => candidate.id === application.opportunityId,
  );
  const suggested = parseMoneyToCents(opportunity?.budget);
  const [amountInput, setAmountInput] = useState(suggested ? centsToDollarsInput(suggested) : "");
  const amountCents = dollarsInputToCents(amountInput);

  return (
    <div className="space-y-4 border-t border-white/[0.06] pt-4">
      <AgreedPriceField
        amountCents={amountCents}
        hint={opportunity?.budget ? `Suggested from the brief's budget (${opportunity.budget}).` : undefined}
        onChange={setAmountInput}
        value={amountInput}
      />
      <PrimaryButton
        className="w-full sm:w-auto"
        disabled={isSharedMode && amountCents === null}
        onClick={() => acceptApplication(application.id, amountCents ?? undefined)}
      >
        Accept Application
      </PrimaryButton>
    </div>
  );
}

/** The applicant's side of a pending application: wait, or take it back. */
function HireRequestActions({ hireRequestId, canCounter }: { hireRequestId: string; canCounter: boolean }) {
  const { acceptHireRequest, declineHireRequest } = useAgentExchange();
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-4">
      {confirming ? (
        <>
          <p className="w-full text-xs text-ae-text-muted">
            Decline this request? The buyer gets an email and nothing is charged. This can't be undone.
          </p>
          <SecondaryButton onClick={() => setConfirming(false)}>Keep it</SecondaryButton>
          <SecondaryButton
            onClick={() => {
              setConfirming(false);
              declineHireRequest(hireRequestId);
            }}
          >
            Yes, decline
          </SecondaryButton>
        </>
      ) : (
        <>
          <PrimaryButton className="w-full sm:w-auto" onClick={() => acceptHireRequest(hireRequestId)}>
            Accept Hire Request
          </PrimaryButton>
          {canCounter && <Link className="rounded-xl border border-ae-primary/30 px-5 py-3 text-sm font-semibold text-ae-primary hover:bg-ae-primary/10"
            to={"/quotes/new?request=" + encodeURIComponent(hireRequestId)}>Counteroffer</Link>}
          <SecondaryButton className="w-full sm:w-auto" onClick={() => setConfirming(true)}>
            Decline
          </SecondaryButton>
        </>
      )}
    </div>
  );
}

function WithdrawApplication({ applicationId }: { applicationId: string }) {
  const { isSharedMode, refresh } = useAgentExchange();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!isSharedMode) return <p className="text-xs text-ae-text-muted">Waiting for the organization to review.</p>;
  async function withdraw() {
    setBusy(true);
    setError(null);
    try {
      await updateApplicationStatus(applicationId, "withdrawn");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not withdraw. Please retry.");
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-ae-text-muted">Waiting for the organization to review. Withdrawing is free and can't be undone.</p>
      {confirming ? (
        <span className="flex gap-2">
          <SecondaryButton disabled={busy} onClick={() => setConfirming(false)}>Keep it</SecondaryButton>
          <SecondaryButton disabled={busy} onClick={() => void withdraw()}>{busy ? "Withdrawing…" : "Yes, withdraw"}</SecondaryButton>
        </span>
      ) : (
        <SecondaryButton onClick={() => setConfirming(true)}>Withdraw proposal</SecondaryButton>
      )}
      {error ? <p role="alert" className="w-full text-xs text-ae-error">{error}</p> : null}
    </div>
  );
}
