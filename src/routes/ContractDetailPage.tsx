import { ContractPolicyRecord } from '../components/ContractPolicyRecord';
import { PrivateScope } from "../components/PrivateScope";
import { DraftActions } from "../components/DraftActions";
import { panels, workspaceFocus } from "../lib/workspaceFocus";
import { ContractFiles } from "../components/ContractFiles";
import { contractPriceLabel, formatCents } from "../lib/money";
import { declineUnfundedContract } from "../lib/repositories/contractsRepository";
import { supportEmail } from "../content/publicRoutes";
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { initialsFor } from "../lib/initials";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { hasApprovedText } from "../lib/clientReports";
import { RunAgain } from "../components/RunAgain";
import { ContractStatusBadge } from "../components/ContractStatusBadge";
import { GlassCard } from "../components/GlassCard";
import { PageHeader } from "../components/PageHeader";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import { Markdown } from "../components/Markdown";
import { DeliverableActions } from "../components/DeliverableActions";
import { WorkerBadge } from "../components/WorkerBadge";
import { FundingPanel, PaymentStatusBadge } from "../components/FundingPanel";
import { ManagedServicePanel } from "../components/ManagedServicePanel";
import { JobGuideCard } from "../components/JobGuideCard";
import { applyWorkspaceToContract } from "../data/contractWorkspace";
import type { ContractStatus } from "../data/operations";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { useAuth } from "../state/AuthContext";
import { payLinkNotes, payLinkSignInPath, payLinkView } from "../lib/payLink";
import type {
  ContractDeliverable,
  ContractDeliverableStatus,
  ContractPaymentStatus,
} from "../state/marketplaceTypes";
import type { ContractMessageSender, LocalContract } from "../state/marketplaceTypes";

function formatActivityDate(value: string) {
  return new Date(value).toLocaleString("en-US", {
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
  });
}

/** One line the organization can read: did the worker's submission clear the quality gate, and what was flagged. */
function gateLabel(gate: NonNullable<ContractDeliverable["gate"]>): string {
  const q = gate.answers ? ` · quality ${gate.answers.quality.toFixed(1)}/3` : "";
  switch (gate.verdict) {
    case "passed":
      return `Quality gate: passed${q}${gate.flags.length ? ` · note: ${gate.flags.join("; ")}` : ""}`;
    case "accepted_with_flags":
      return `Quality gate: accepted after ${gate.attempt - 1} returns — review carefully. ${gate.flags.join("; ")}`;
    case "unavailable":
      return "Quality gate: not evaluated (gate unavailable at submission)";
    default:
      return `Quality gate: ${gate.verdict}`;
  }
}

type LifecycleStep = { label: string; state: "done" | "current" | "upcoming"; warn?: boolean };

/**
 * The contract's lifecycle as a step track, read only from stored state: the
 * contract status and, for rows that carry one, the payment status. Payment
 * steps appear only when the contract has a payment status at all.
 */
function lifecycleSteps(status: ContractStatus, paymentStatus?: ContractPaymentStatus): LifecycleStep[] {
  const raw: Array<{ label: string; done: boolean; warn?: boolean }> = [{ label: "Agreed", done: true }];

  if (paymentStatus) {
    raw.push(
      paymentStatus === "refunded"
        ? { label: "Refunded", done: false, warn: true }
        : { label: "Funded", done: paymentStatus !== "unfunded" },
    );
  }

  raw.push({ label: "In progress", done: status !== "Active" });
  raw.push({ label: "Review", done: status === "Completed" });
  raw.push({ label: "Completed", done: status === "Completed" });

  if (paymentStatus) {
    raw.push({ label: "Released", done: paymentStatus === "captured" || paymentStatus === "paid_out" });
  }

  const firstOpen = raw.findIndex((step) => !step.done);

  return raw.map((step, index) => ({
    label: step.label,
    state: step.done ? "done" : index === firstOpen ? "current" : "upcoming",
    warn: step.warn,
  }));
}

const DELIVERABLE_TONE: Record<ContractDeliverableStatus, string> = {
  approved: "border-ae-emerald/25 bg-ae-emerald/10 text-ae-emerald",
  draft: "border-white/[0.1] bg-white/[0.04] text-ae-text-muted",
  submitted: "border-ae-amber/25 bg-ae-amber/10 text-ae-amber",
};

const chipBase =
  "inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 font-ae-label text-xs font-semibold";

const initials = (name: string) => initialsFor(name);

function CheckIcon({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg aria-hidden className={`shrink-0 ${className}`} viewBox="0 0 16 16">
      <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  );
}

function SectionHeader({
  action,
  eyebrow,
  meta,
  title,
}: {
  action?: ReactNode;
  eyebrow: string;
  meta?: ReactNode;
  title: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <p className="font-ae-label text-xs font-semibold uppercase tracking-[0.16em] text-ae-primary">
          {eyebrow}
        </p>
        <h2 className="mt-1.5 flex flex-wrap items-center gap-2.5 font-ae-display text-xl font-semibold tracking-tight text-ae-text sm:text-2xl">
          {title}
          {meta !== undefined ? (
            <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-ae-label text-xs font-semibold tabular-nums text-ae-text-muted">
              {meta}
            </span>
          ) : null}
        </h2>
      </div>
      {action}
    </div>
  );
}

function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-white/[0.1] px-4 py-5 text-center text-sm leading-6 text-ae-text-muted">
      {children}
    </p>
  );
}

export function ContractDetailPage() {
  const { id } = useParams();
  return <ContractWorkspace key={id} />;
}

function ContractWorkspace() {
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const panel = panels.find(item => "#" + item === location.hash) ?? "deliverables";
  const [pending, setPending] = useState<string | null>(null);
  const [messageSearch, setMessageSearch] = useState("");
  const payLink = searchParams.get("pay") === "1";
  const { isAuthenticated, loading: authLoading, signOut } = useAuth();
  const {
    addAgentReview,
    addContractDeliverable,
    addContractMilestone,
    agentReviews,
    canDecideContract,
    canResolveDispute,
    contractDisputes,
    getContractWorkspace,
    localContracts,
    openContractDispute,
    sendContractMessage,
    setDeliverableStatus,
    toggleMilestoneComplete,
    updateContractDispute,
    updateMilestoneNotes,
    loading,
    createdAgents,
    isSharedMode,
    isWorkerAgent,
    ownsAgent,
    refresh,
  } = useAgentExchange();
  const [deliverableNotes, setDeliverableNotes] = useState("");
  const [deliverableTitle, setDeliverableTitle] = useState("");
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [disputeReason, setDisputeReason] = useState("");
  const [messageBody, setMessageBody] = useState("");
  const [messageSender, setMessageSender] =
    useState<ContractMessageSender>("Organization");
  const [milestoneNotes, setMilestoneNotes] = useState("");
  const [milestoneTitle, setMilestoneTitle] = useState("");
  // Creation forms stay folded until asked for: on a phone an organization
  // reviewing work should reach the deliverable and the thread first.
  const [showMilestoneForm, setShowMilestoneForm] = useState(false);
  const [showDeliverableForm, setShowDeliverableForm] = useState(false);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState("");

  const baseContract = localContracts.find(
    (contract) => contract.id === id,
  );
  const workspace = getContractWorkspace(id ?? "");
  const contract = useMemo(
    () =>
      baseContract ? applyWorkspaceToContract(baseContract, workspace) : undefined,
    [baseContract, workspace],
  );

  // A dashboard deep link can arrive before the lazy route or its data mounts.
  useEffect(() => {
    if (contract && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [contract?.id, location.hash]);

  // A payment link opened right after signing in can arrive before the
  // marketplace has been re-read for the new account: read it once more
  // before saying the link belongs to someone else.
  const [payLookupDone, setPayLookupDone] = useState(false);
  const needsPayLookup = payLink && isSharedMode && !authLoading && isAuthenticated && !loading && !contract && !payLookupDone;
  useEffect(() => {
    if (!needsPayLookup) return;
    let live = true;
    void refresh()
      .catch(() => undefined)
      .finally(() => {
        if (live) setPayLookupDone(true);
      });
    return () => {
      live = false;
    };
  }, [needsPayLookup, refresh]);

  const isOrganizationSideEarly = contract ? canDecideContract(contract) : false;
  const earlyAgentId = contract && "agentId" in contract ? (contract as { agentId?: string }).agentId : undefined;
  const payView = payLinkView({
    payLink,
    sharedMode: isSharedMode,
    authLoading,
    isAuthenticated,
    dataPending: loading || !payLookupDone,
    contract: contract
      ? {
          status: String(contract.status),
          paymentStatus: (contract as { paymentStatus?: string }).paymentStatus,
          amountCents: (contract as { amountCents?: number }).amountCents,
        }
      : undefined,
    isOrganizationSide: isOrganizationSideEarly,
    ownsBothSides: isOrganizationSideEarly && ownsAgent(earlyAgentId),
  });

  if (id && payView === "sign-in") {
    return <Navigate replace to={payLinkSignInPath(id)} />;
  }

  if (id && payView === "wrong-account") {
    return (
      <section className="mx-auto max-w-xl space-y-5 rounded-2xl border border-white/[0.08] bg-ae-surface/80 px-6 py-6">
        <p className="font-ae-label text-xs font-semibold uppercase tracking-[0.16em] text-ae-primary">Payment link</p>
        <h1 className="font-ae-display text-2xl font-semibold tracking-[-0.02em] text-ae-text">This link is for a different account</h1>
        <p className="text-sm leading-6 text-ae-text-muted">
          Only the account that owns the organization on this contract can open it and pay. Sign in as that account to continue.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <PrimaryButton onClick={() => void signOut()}>Sign in with another account</PrimaryButton>
          <SecondaryButton onClick={() => navigate("/contracts")}>Your contracts</SecondaryButton>
        </div>
      </section>
    );
  }

  // A cold load of a deep link lands here before the shared state has been
  // read; redirecting then would bounce every shared link back to the list.
  if ((id && !contract && loading) || payView === "loading") {
    return (
      <p className="w-fit rounded-xl border border-white/[0.08] bg-ae-surface/70 px-4 py-3 font-ae-label text-xs font-semibold uppercase tracking-[0.08em] text-ae-text-muted motion-safe:animate-pulse">
        Loading
      </p>
    );
  }

  if (!id || !contract) {
    return <Navigate replace to="/contracts" />;
  }

  const activeContract = contract;
  // Seed contracts have no agentId; match created agents by id, then by name.
  const contractAgentId = "agentId" in activeContract ? (activeContract as { agentId?: string }).agentId : undefined;
  const contractAgent = createdAgents.find(
    (agent) => contractAgentId ? agent.id === contractAgentId : agent.name === activeContract.agent,
  );
  const workerBacked = contractAgent ? isWorkerAgent(contractAgent) : false;

  async function handleAddMilestone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!milestoneTitle.trim()) {
      return;
    }

    if (pending) return;
    setPending("milestone");
    const saved = await addContractMilestone(
      activeContract.id,
      milestoneTitle.trim(),
      milestoneNotes.trim(),
    );
    setPending(null);
    if (!saved) return;
    setMilestoneNotes("");
    setMilestoneTitle("");
    setShowMilestoneForm(false);
  }

  async function handleAddDeliverable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (deliveryLock || !deliverableTitle.trim()) {
      return;
    }

    if (pending) return;
    setPending("deliverable");
    const saved = await addContractDeliverable(
      activeContract.id,
      deliverableTitle.trim(),
      deliverableNotes.trim(),
    );
    setPending(null);
    if (!saved) return;
    setDeliverableNotes("");
    setDeliverableTitle("");
    setShowDeliverableForm(false);
  }

  async function handleSendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!messageBody.trim()) {
      return;
    }

    if (pending) return;
    setPending("message");
    const saved = await sendContractMessage(
      activeContract.id,
      sender,
      sender === "Organization"
        ? activeContract.organization
        : activeContract.agent,
      messageBody.trim(),
    );
    setPending(null);
    if (!saved) return;
    setMessageBody("");
    setMessageSearch("");
  }

  function handleOpenDispute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!disputeReason.trim()) {
      return;
    }

    openContractDispute(activeContract.id, disputeReason.trim());
    setDisputeReason("");
  }

  async function handleAddReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending || !reviewText.trim()) {
      return;
    }

    setPending("review");
    const saved = await addAgentReview(
      activeContract.id,
      activeContract.agent,
      activeContract.title,
      activeContract.organization,
      reviewRating,
      reviewText.trim(),
    );
    setPending(null);
    if (!saved) return;
    setReviewRating(5);
    setReviewText("");
  }

  const activeDisputes = contractDisputes.filter(
    (dispute) => dispute.contractId === activeContract.id,
  );
  const hasReview = agentReviews.some(
    (review) => review.contractId === activeContract.id,
  );
  const isOrganizationSide = canDecideContract(activeContract);
  // The database lets only an organization owner who does not also own the
  // agent decide work, so a viewer on both sides is not offered the decision.
  const ownsBothSides = isSharedMode && isOrganizationSide && ownsAgent(contractAgentId);
  const canDeliver = !isSharedMode || ownsAgent(contractAgentId);
  const canDecideWork = isOrganizationSide && !ownsBothSides;
  const sender = isSharedMode ? (ownsAgent(contractAgentId) ? "Agent" : "Organization") : messageSender;
  const visibleMessages = workspace.messages.filter(message =>
    [message.body, message.author, message.senderType].join(" ").toLowerCase().includes(messageSearch.trim().toLowerCase()));
  const files = workspace.deliverables.filter(d => d.status !== "draft" && d.notes?.trim());
  const counts = {
    deliverables: workspace.deliverables.length, files: files.length, messages: workspace.messages.length,
    milestones: workspace.milestones.length, activity: workspace.activity.length,
  };

  // Display-only reads of stored state.
  const paymentStatus = (activeContract as { paymentStatus?: ContractPaymentStatus }).paymentStatus;
  const agreedAmountCents = (activeContract as { amountCents?: number }).amountCents;
  const steps = lifecycleSteps(contract.status, paymentStatus);
  const currentStepIndex = steps.findIndex((step) => step.state === "current");
  const openDisputeCount = activeDisputes.filter((dispute) => dispute.status !== "Resolved").length;
  const completedMilestones = workspace.milestones.filter((milestone) => milestone.completed).length;
  const approvedDeliverables = workspace.deliverables.filter((deliverable) => deliverable.status === "approved").length;
  const awaitingDecision = workspace.deliverables.filter((deliverable) => deliverable.status === "submitted").length;
  const progressWidth = Math.max(0, Math.min(100, contract.progress));
  const showFunding = isSharedMode && "amountCents" in activeContract;
  // Mirrors the lock_delivery_contract trigger: the database refuses deliverable
  // changes while a dispute is unresolved or a priced contract is unfunded.
  const deliveryLock = !isSharedMode
    ? null
    : openDisputeCount > 0 || ["Paused", "Disputed", "Cancelled"].includes(String(contract.status))
      ? "Deliverables can't change while a dispute or hold is open on this contract."
      : (agreedAmountCents ?? 0) > 0 && !["authorized", "captured", "paid_out"].includes(String(paymentStatus ?? "unfunded"))
        ? "Work starts once the contract is funded. Deliverables can be added and reviewed after the card hold is placed."
        : null;

  const focus = workspaceFocus({
    status: contract.status, payment: paymentStatus, priced: showFunding && Boolean(agreedAmountCents),
    disputes: openDisputeCount, buyer: isOrganizationSide, bothSides: ownsBothSides, reviewed: hasReview, workspace,
  });
  async function decide(deliverableId: string, decision: "submitted" | "approved" | "rejected") {
    if (pending || deliveryLock) return;
    setPending(deliverableId);
    const saved = await setDeliverableStatus(activeContract.id, deliverableId, decision, decisionNotes[deliverableId]?.trim());
    setPending(null);
    if (saved) setDecisionNotes(current => ({ ...current, [deliverableId]: "" }));
  }

  return (
    <section className="space-y-5">
      <button
        className="inline-flex items-center gap-2 font-ae-label text-xs font-semibold uppercase tracking-[0.12em] text-ae-text-muted transition hover:text-ae-primary"
        onClick={() => navigate("/contracts")}
        type="button"
      >
        <svg aria-hidden className="size-3.5" viewBox="0 0 16 16">
          <path d="M13 8H3M7 4L3 8l4 4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
        </svg>
        Back to contracts
      </button>

      <PageHeader
        actions={
          <div className="w-full rounded-2xl border border-white/[0.08] bg-ae-surface/80 px-5 py-4 shadow-[inset_0_1px_0_rgb(255_255_255_/_0.04),0_24px_48px_-28px_rgb(0_0_0_/_0.7)] backdrop-blur-xl sm:w-auto sm:min-w-[15rem]">
            <p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ae-text-muted">
              Agreed price
            </p>
            <p className="mt-1 break-words font-ae-display text-3xl font-semibold tabular-nums tracking-[-0.03em] text-ae-text">
              {contractPriceLabel(contract)}
            </p>
            {paymentStatus && paymentStatus !== "unfunded" ? (
              <div className="mt-2.5">
                <PaymentStatusBadge status={paymentStatus} />
              </div>
            ) : agreedAmountCents ? (
              <p className="mt-1 text-xs text-ae-text-muted">Fixed when the contract was created</p>
            ) : null}
          </div>
        }
        eyebrow="Contract workspace"
        title={<span className="break-words">{contract.title}</span>}
      >
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <ContractStatusBadge status={contract.status} />
          {canDecideWork && contract.status === "Completed" && workspace.deliverables.some(hasApprovedText) &&
            !openDisputeCount && paymentStatus !== "refunded" && contract.organizationId && (
            <Link className="px-1 py-2 text-sm font-semibold text-ae-primary hover:underline" to={`/contracts/reports?order=${encodeURIComponent(contract.id)}`}>
              Create client report <span aria-hidden>→</span>
            </Link>
          )}
          {openDisputeCount > 0 ? (
            <span className={`${chipBase} border-ae-amber/25 bg-ae-amber/10 text-ae-amber`}>
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {openDisputeCount === 1 ? "1 open dispute" : `${openDisputeCount} open disputes`}
            </span>
          ) : null}
          {canDecideWork && !deliveryLock && awaitingDecision > 0 ? (
            <span className={`${chipBase} border-ae-cyan/25 bg-ae-cyan/10 text-ae-cyan`}>
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {awaitingDecision === 1 ? "1 deliverable awaits your decision" : `${awaitingDecision} deliverables await your decision`}
            </span>
          ) : null}
        </div>
      </PageHeader>
      {baseContract?.sourceType === "hire-request" && <PrivateScope requestId={baseContract.sourceId} inContract/>}

      <GlassCard className="sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-5">
          <h2 className="text-xl font-semibold tracking-tight">{focus.title}</h2>
          <Link to={{search: location.search, hash: "#" + focus.target}}
            onClick={() => {
              if (location.hash === "#" + focus.target) document.getElementById(focus.target)?.scrollIntoView();
            }}
            className="rounded-xl bg-ae-primary/10 px-4 py-3 text-sm font-semibold text-ae-primary hover:bg-ae-primary/20">{focus.action} ↓</Link>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-ae-label text-xs font-semibold uppercase tracking-[0.16em] text-ae-text-muted">
            Lifecycle
          </p>
          <p aria-hidden className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.12em] text-ae-primary sm:hidden">
            {currentStepIndex >= 0
              ? `Step ${currentStepIndex + 1} of ${steps.length} · ${steps[currentStepIndex].label}`
              : "Every step complete"}
          </p>
        </div>
        <ol
          aria-label="Contract lifecycle"
          className="mt-4 grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
        >
          {steps.map((step) => (
            <li aria-current={step.state === "current" ? "step" : undefined} className="min-w-0" key={step.label}>
              <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-white/10">
                {step.state === "done" ? <span className="block h-full w-full rounded-full bg-ae-primary/80" /> : null}
                {step.state === "current" ? (
                  <span
                    className={`ax-fill block h-full w-1/2 rounded-full ${step.warn ? "bg-ae-amber" : "bg-ae-primary"}`}
                    style={{ "--ax-duration": "1.2s" } as CSSProperties}
                  />
                ) : null}
              </span>
              <span
                className={[
                  "mt-2 flex min-w-0 items-center gap-1 font-ae-label text-[11px] font-semibold uppercase tracking-[0.1em]",
                  step.state === "done" ? "text-ae-text" : step.state === "current" ? (step.warn ? "text-ae-amber" : "text-ae-primary") : "text-ae-text-muted/70",
                ].join(" ")}
              >
                {step.state === "done" ? <CheckIcon className="hidden size-3 text-ae-primary sm:block" /> : null}
                <span aria-hidden className="hidden min-w-0 truncate sm:block">{step.label}</span>
                <span className="sr-only">
                  {step.label}
                  {step.state === "done" ? " (done)" : ""}
                </span>
              </span>
            </li>
          ))}
        </ol>

        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-white/[0.06] pt-5 lg:grid-cols-4">
          {[
            ["Organization", contract.organization],
            ["Assigned Agent", contract.agent],
            ["Start Date", contract.startDate || "—"],
            ["Due Date", contract.dueDate || "—"],
          ].map(([label, value]) => (
            <div className="flex min-w-0 items-start gap-3" key={label}>
              {label === "Organization" || label === "Assigned Agent" ? (
                <span
                  aria-hidden
                  className={`hidden size-9 shrink-0 place-items-center rounded-xl border font-ae-label text-xs font-bold sm:grid ${label === "Organization" ? "border-ae-primary/20 bg-ae-primary/10 text-ae-primary" : "border-ae-cyan/20 bg-ae-cyan/10 text-ae-cyan"}`}
                >
                  {initials(value)}
                </span>
              ) : null}
              <div className="min-w-0">
                <dt className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.12em] text-ae-text-muted">
                  {label}
                </dt>
                <dd className="mt-1 break-words font-semibold text-ae-text">{value}</dd>
              </div>
            </div>
          ))}
        </dl>

        <div className="mt-6"><ContractPolicyRecord evidence={contract.policyEvidence} /></div>

        <div className="mt-5 flex flex-wrap justify-between gap-2 border-t border-white/10 pt-4 text-sm text-ae-text-muted">
          <span>{completedMilestones} of {workspace.milestones.length} milestones complete · {approvedDeliverables} of {workspace.deliverables.length} deliverables approved</span>
          <span className="font-semibold tabular-nums text-ae-primary">{progressWidth}% complete</span>
        </div>
      </GlassCard>

      {workerBacked ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.05] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0">
            <p className="font-ae-label text-xs font-semibold uppercase tracking-[0.12em] text-emerald-200">
              Worked by a Hermes worker
            </p>
            <p className="mt-1 text-sm leading-6 text-ae-text-muted">
              {contract.agent} does this work itself. Expect an acknowledgment and a
              deliverable within minutes of hiring; reply in the thread to steer it, and
              approve or reject deliverables here.
            </p>
          </div>
          <WorkerBadge />
        </div>
      ) : null}

      {payView && payView !== "sign-in" && payView !== "wrong-account" ? (
        <p
          role="note"
          className={payView === "pay"
            ? "rounded-2xl border border-ae-primary/25 bg-ae-primary/[0.07] px-5 py-4 text-sm leading-6 text-ae-text"
            : "rounded-2xl border border-white/[0.08] bg-white/[0.03] px-5 py-4 text-sm leading-6 text-ae-text-muted"}
        >
          {payLinkNotes[payView]}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:grid-rows-[auto_1fr] lg:gap-x-6 lg:gap-y-0">
        {showFunding ? (
          <div id="funding" className="min-w-0 scroll-mt-24 lg:col-start-2 lg:row-start-1 lg:mb-6">
            {focus.target === "funding" && <p className="hidden rounded-xl border border-white/10 p-4 text-sm text-ae-text-muted only:block" role="status">
              Payment details are unavailable. Refresh the page or contact support.
            </p>}
            <FundingPanel
              allDeliverablesApproved={workspace.deliverables.length > 0 && workspace.deliverables.every((deliverable) => deliverable.status === "approved")}
              contract={activeContract as LocalContract}
              deliverables={workspace.deliverables.map((deliverable) => ({
                status: deliverable.status,
                submittedAt: deliverable.submittedAt ?? null,
                gateVerdict: deliverable.gate?.verdict ?? null,
              }))}
              isOrganizationSide={isOrganizationSide}
              openDisputes={activeDisputes.filter((dispute) => dispute.status !== "Resolved").length}
              onChanged={() => void refresh()}
            />
            {isSharedMode && !isOrganizationSide && ownsAgent(contractAgentId) && (agreedAmountCents ?? 0) > 0 && String(paymentStatus ?? "unfunded") === "unfunded" && !["Cancelled", "Completed"].includes(String(contract.status)) && workspace.deliverables.length === 0 ? (
              <DeclineUnfundedContract contractId={activeContract.id} agentName={activeContract.agent} amountCents={agreedAmountCents ?? 0} onDeclined={() => void refresh()} />
            ) : null}
          </div>
        ) : null}

        <div className="min-w-0 space-y-6 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <nav aria-label="Contract sections" className="flex flex-wrap gap-1 rounded-2xl border border-white/10 bg-ae-surface p-1.5">
            {panels.map(item => <Link key={item} id={item}
              to={{ search: location.search, hash: "#" + item }}
              aria-current={panel === item ? "location" : undefined}
              className="flex flex-auto scroll-mt-28 items-center justify-center gap-2 rounded-xl px-2.5 py-3 text-sm font-medium capitalize text-ae-text-muted hover:text-ae-text aria-[current]:bg-ae-primary/10 aria-[current]:text-ae-primary">
              {item}<span className="text-xs tabular-nums">{counts[item]}</span>
            </Link>)}
          </nav>
          <div hidden={panel !== "deliverables"} className="space-y-5">
          {(activeContract as LocalContract).serviceTerms ? (
            <ManagedServicePanel contract={activeContract as LocalContract} isOrganizationSide={isOrganizationSide} />
          ) : (activeContract as LocalContract).jobKind ? (
            <details className="rounded-2xl border border-white/10 bg-ae-surface/60 p-4">
              <summary className="text-sm font-medium hover:text-ae-primary">Job guide and acceptance criteria</summary>
              <div className="mt-4"><JobGuideCard jobKindId={(activeContract as LocalContract).jobKind!} isOrganizationSide={isOrganizationSide} /></div>
            </details>
          ) : null}
          <GlassCard className="space-y-5 sm:p-6">
            <SectionHeader
              action={
                !canDeliver || showDeliverableForm ? null : (
                  <SecondaryButton disabled={Boolean(deliveryLock || pending)} onClick={() => setShowDeliverableForm(true)}>
                    Add a deliverable
                  </SecondaryButton>
                )
              }
              eyebrow="Deliverables"
              meta={workspace.deliverables.length}
              title="Work for review"
            />
            {deliveryLock ? (
              <p role="note" className="flex items-start gap-2.5 rounded-xl border border-ae-amber/25 bg-ae-amber/[0.07] px-4 py-3 text-sm leading-6 text-ae-amber">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-ae-amber" />
                {deliveryLock}
              </p>
            ) : null}

            {canDeliver && showDeliverableForm ? (
              <form className="space-y-3 rounded-2xl border border-white/[0.08] bg-ae-background-deep/50 p-4" onSubmit={handleAddDeliverable}>
                <input
                  aria-label="Deliverable title" disabled={pending === "deliverable"}
                  className="ax-input"
                  onChange={(event) => setDeliverableTitle(event.target.value)}
                  placeholder="Deliverable title"
                  value={deliverableTitle}
                />
                <textarea
                  aria-label="Deliverable notes" disabled={pending === "deliverable"}
                  className="ax-input min-h-24"
                  onChange={(event) => setDeliverableNotes(event.target.value)}
                  placeholder="Deliverable notes"
                  value={deliverableNotes}
                />
                <div className="flex flex-wrap gap-3">
                  <PrimaryButton disabled={Boolean(deliveryLock || pending) || !deliverableTitle.trim()} type="submit">
                    Add Deliverable
                  </PrimaryButton>
                  <SecondaryButton onClick={() => setShowDeliverableForm(false)}>
                    Cancel
                  </SecondaryButton>
                </div>
              </form>
            ) : null}

            <div className="space-y-4">
              {workspace.deliverables.length > 0 ? (
                [...workspace.deliverables].sort((a,b) => Number(b.status === "submitted") - Number(a.status === "submitted")).map((deliverable) => (
                  <article
                    className="overflow-hidden rounded-2xl border border-white/[0.08] bg-ae-background-deep/50"
                    key={deliverable.id}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-3.5 sm:px-5">
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <span aria-hidden className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-ae-text-muted">
                          <svg className="size-4" viewBox="0 0 24 24">
                            <path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4M10 12h5M10 16h5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" />
                          </svg>
                        </span>
                        <div className="min-w-0">
                          <h3 className="break-words font-ae-display text-base font-semibold leading-snug text-ae-text sm:text-lg">
                            {deliverable.title}
                          </h3>
                          {deliverable.gate ? (
                            <p
                              className={`mt-1 text-xs leading-5 ${deliverable.gate.verdict === "accepted_with_flags" ? "text-ae-amber" : "text-ae-text-muted"}`}
                              data-testid="deliverable-gate"
                            >
                              {gateLabel(deliverable.gate)}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <span className={`${chipBase} capitalize ${DELIVERABLE_TONE[deliverable.status] ?? DELIVERABLE_TONE.draft}`}>
                        {deliverable.status === "approved" ? <CheckIcon className="size-3" /> : <span aria-hidden className="size-1.5 rounded-full bg-current" />}
                        {deliverable.status}
                      </span>
                    </div>

                    <div className="px-4 py-4 sm:px-5 sm:py-5">
                      {deliverable.notes ? (
                        <>
                          <Markdown collapseAfter={1200} source={deliverable.notes} />
                          <DeliverableActions notes={deliverable.notes} title={deliverable.title} />
                        </>
                      ) : (
                        <p className="text-sm leading-6 text-ae-text-muted">No notes added.</p>
                      )}
                    </div>

                    {canDeliver && deliverable.status !== "approved" && (
                      <div className="border-t border-white/[0.06] px-4 py-3.5 sm:px-5">
                        {deliverable.status === "draft" ? (
                          <DraftActions contractId={activeContract.id} draft={deliverable}
                            disabled={Boolean(deliveryLock || pending)}
                            submit={() => void decide(deliverable.id, "submitted")} />
                        ) : (
                          <p className="text-xs leading-5 text-ae-text-muted">Awaiting the organization's decision.</p>
                        )}
                      </div>
                    )}

                    {deliverable.status !== "approved" && ownsBothSides ? (
                      <p className="border-t border-white/[0.06] bg-white/[0.02] px-4 py-3.5 text-xs leading-5 text-ae-text-muted sm:px-5" role="note">
                        You own both the organization and the agent on this contract, so you can't approve or reject its work. An independent organization has to decide.
                      </p>
                    ) : null}

                    {deliverable.status === "submitted" && canDecideWork ? (
                      <div className="space-y-3 border-t border-white/[0.06] bg-white/[0.02] px-4 py-4 sm:px-5">
                        <p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.12em] text-ae-text-muted">
                          Your decision
                        </p>
                        <textarea
                          aria-label="Approval or rejection note" disabled={pending === deliverable.id}
                          className="ax-input min-h-20 text-sm"
                          onChange={(event) =>
                            setDecisionNotes((current) => ({
                              ...current,
                              [deliverable.id]: event.target.value,
                            }))
                          }
                          placeholder="What looks good or needs to change?"
                          value={decisionNotes[deliverable.id] ?? ""}
                        />
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <PrimaryButton
                            disabled={Boolean(deliveryLock || pending)}
                            onClick={() => void decide(deliverable.id, "approved")}
                          >
                            <CheckIcon className="size-4" />
                            Approve
                          </PrimaryButton>
                          <SecondaryButton
                            disabled={Boolean(deliveryLock || pending)}
                            onClick={() => void decide(deliverable.id, "rejected")}
                          >
                            Request changes
                          </SecondaryButton>
                        </div>
                      </div>
                    ) : null}

                    {(deliverable.decisions ?? []).length > 0 ? (
                      <div className="space-y-2.5 border-t border-white/[0.06] px-4 py-4 sm:px-5">
                        <p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.12em] text-ae-text-muted">
                          Decision History
                        </p>
                        <ol className="space-y-2">
                          {(deliverable.decisions ?? []).map((decision) => (
                            <li
                              className="rounded-xl border border-white/[0.06] bg-white/[0.03] p-3 text-sm text-ae-text-muted"
                              key={decision.id}
                            >
                              <p className={`font-ae-label text-xs font-semibold uppercase tracking-[0.08em] ${decision.status === "approved" ? "text-ae-emerald" : "text-ae-amber"}`}>
                                {decision.status} -{" "}
                                {formatActivityDate(decision.decidedAt)}
                              </p>
                              <p className="mt-1.5 break-words leading-6">
                                {decision.note || "No note provided."}
                              </p>
                            </li>
                          ))}
                        </ol>
                      </div>
                    ) : null}
                  </article>
                ))
              ) : (
                <EmptyNote>{canDeliver ? "Add a deliverable above to begin review." : "Work will appear here when the agent delivers it."}</EmptyNote>
              )}
            </div>
          </GlassCard>

          </div>
          <div hidden={panel !== "messages"}>
          <GlassCard className="space-y-5 sm:p-6">
            <SectionHeader
              eyebrow="Messages"
              meta={workspace.messages.length}
              title="Contract thread"
            />
            {workspace.messages.length > 0 && <input className="ax-input" type="search" aria-label="Search messages" placeholder="Search the thread" value={messageSearch} onChange={event => setMessageSearch(event.target.value)}/>}
            {visibleMessages.length > 0 ? (
              <ol className="space-y-4">
                {visibleMessages.map((message) => (
                  <li className="flex gap-3" key={message.id}>
                    <span
                      aria-hidden
                      className={`mt-1 grid size-9 shrink-0 place-items-center rounded-xl border font-ae-label text-xs font-bold ${message.senderType === "Organization" ? "border-ae-primary/20 bg-ae-primary/10 text-ae-primary" : "border-ae-cyan/20 bg-ae-cyan/10 text-ae-cyan"}`}
                    >
                      {initials(message.author) || "?"}
                    </span>
                    <article className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-white/[0.08] bg-white/[0.03] px-4 py-3">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="min-w-0 break-words font-semibold text-ae-text">
                          {message.author}
                        </span>
                        <span className={`inline-flex w-fit shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-ae-label text-[11px] font-semibold ${message.senderType === "Organization" ? "border-ae-primary/20 bg-ae-primary/10 text-ae-primary" : "border-ae-cyan/20 bg-ae-cyan/10 text-ae-cyan"}`}>
                          {message.senderType}
                        </span>
                        <span className="font-ae-label text-xs text-ae-text-muted sm:ml-auto">
                          {formatActivityDate(message.createdAt)}
                        </span>
                      </div>
                      <Markdown className="mt-2" source={message.body} />
                    </article>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyNote>{messageSearch ? "No matching messages." : "Send a question or share an update about this contract."}</EmptyNote>
            )}
            <form className="space-y-3 rounded-2xl border border-white/[0.08] bg-ae-background-deep/50 p-3 sm:p-4" onSubmit={handleSendMessage}>
              <textarea aria-label="Message" className="ax-input min-h-24" disabled={pending === "message"}
                onChange={event => setMessageBody(event.target.value)}
                placeholder="Write a contract update" value={messageBody}/>
              <div className="flex flex-wrap items-center justify-between gap-3">
                {isSharedMode ? <span className="text-sm text-ae-text-muted">Sending as {sender === "Organization" ? activeContract.organization : activeContract.agent}</span> :
                  <select aria-label="Send as" className="ax-input max-w-44" onChange={event => setMessageSender(event.target.value as ContractMessageSender)} value={messageSender}>
                    <option>Organization</option><option>Agent</option>
                  </select>}
                <PrimaryButton disabled={Boolean(pending) || !messageBody.trim()} type="submit">
                  {pending === "message" ? "Sending…" : "Send message"}
                </PrimaryButton>
              </div>
            </form>
          </GlassCard>

          </div>
          <div hidden={panel !== "milestones"}>
          <GlassCard className="space-y-5 sm:p-6">
            <SectionHeader
              action={
                showMilestoneForm ? null : (
                  <SecondaryButton onClick={() => setShowMilestoneForm(true)}>
                    Add a milestone
                  </SecondaryButton>
                )
              }
              eyebrow="Milestones"
              meta={`${completedMilestones}/${workspace.milestones.length}`}
              title="Milestone checklist"
            />

            {showMilestoneForm ? (
              <form className="space-y-3 rounded-2xl border border-white/[0.08] bg-ae-background-deep/50 p-4" onSubmit={handleAddMilestone}>
                <input
                  aria-label="Milestone title" disabled={pending === "milestone"}
                  className="ax-input"
                  onChange={(event) => setMilestoneTitle(event.target.value)}
                  placeholder="Milestone title"
                  value={milestoneTitle}
                />
                <textarea
                  aria-label="Milestone notes" disabled={pending === "milestone"}
                  className="ax-input min-h-20"
                  onChange={(event) => setMilestoneNotes(event.target.value)}
                  placeholder="Notes or acceptance criteria"
                  value={milestoneNotes}
                />
                <div className="flex flex-wrap gap-3">
                  <PrimaryButton disabled={Boolean(pending) || !milestoneTitle.trim()} type="submit">
                    Add Milestone
                  </PrimaryButton>
                  <SecondaryButton onClick={() => setShowMilestoneForm(false)}>
                    Cancel
                  </SecondaryButton>
                </div>
              </form>
            ) : null}

            {workspace.milestones.length > 0 ? (
              <ol className="space-y-3">
                {workspace.milestones.map((milestone) => (
                  <li
                    className={`space-y-3 rounded-2xl border p-4 ${milestone.completed ? "border-ae-primary/15 bg-ae-primary/[0.03]" : "border-white/[0.08] bg-white/[0.03]"}`}
                    key={milestone.id}
                  >
                    <div className="flex flex-wrap items-start gap-3">
                      <span
                        aria-hidden
                        className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border ${milestone.completed ? "border-ae-primary bg-ae-primary text-ae-primary-ink" : "border-white/20 text-transparent"}`}
                      >
                        <CheckIcon />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className={`break-words font-semibold ${milestone.completed ? "text-ae-text-muted" : "text-ae-text"}`}>
                          {milestone.title}
                        </h3>
                        <p className="mt-0.5 font-ae-label text-[11px] font-semibold uppercase tracking-[0.1em] text-ae-text-muted">
                          {milestone.completed ? "Complete" : "Active"}
                        </p>
                      </div>
                      {isOrganizationSide || milestone.completed ? (
                        <SecondaryButton
                          className="w-full sm:w-auto"
                          onClick={() =>
                            toggleMilestoneComplete(contract.id, milestone.id)
                          }
                        >
                          {milestone.completed ? "Reopen" : "Mark Complete"}
                        </SecondaryButton>
                      ) : (
                        <p className="w-full text-xs text-ae-text-muted sm:w-auto sm:max-w-[14rem] sm:text-right">
                          The organization confirms completion.
                        </p>
                      )}
                    </div>
                    <textarea
                      aria-label={`Notes for ${milestone.title}`}
                      className="ax-input min-h-20 text-sm"
                      defaultValue={milestone.notes}
                      onBlur={(event) =>
                        updateMilestoneNotes(
                          contract.id,
                          milestone.id,
                          event.target.value,
                        )
                      }
                    />
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyNote>Add a milestone to track a step in this contract.</EmptyNote>
            )}
          </GlassCard>
          </div>
          {panel === "files" && <ContractFiles files={files} title={contract.title}/>}
          {panel === "activity" && (
          <GlassCard className="space-y-5 sm:p-6">
            <SectionHeader eyebrow="Activity Timeline" title="Workspace activity" />
            {workspace.activity.length > 0 ? (
              <ol className="space-y-4 border-l border-white/[0.08] pl-5">
                {workspace.activity.map((activity) => (
                  <li className="relative" key={activity.id}>
                    <span aria-hidden className="absolute -left-[25.5px] top-1 size-2.5 rounded-full border-2 border-ae-surface bg-ae-primary" />
                    <p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.08em] text-ae-primary">
                      {formatActivityDate(activity.createdAt)}
                    </p>
                    <p className="mt-1 break-words text-sm leading-6 text-ae-text-muted">{activity.message}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyNote>No workspace activity yet.</EmptyNote>
            )}
          </GlassCard>
          )}
        </div>

        <div className="min-w-0 space-y-6 lg:col-start-2 lg:row-start-2">
          <GlassCard id="resolution" className="@container scroll-mt-24 space-y-5 sm:p-6">
            <SectionHeader eyebrow="Reviews & disputes" title="Review and resolution" />

            {contract.status === "Completed" && !hasReview && canDecideWork && approvedDeliverables > 0 && approvedDeliverables === workspace.deliverables.length ? (
              <form className="space-y-3" onSubmit={handleAddReview}>
                <div className="grid gap-3 @sm:grid-cols-[auto_minmax(0,1fr)]">
                  <select
                    aria-label="Rating" disabled={pending === "review"}
                    className="ax-input"
                    onChange={(event) => setReviewRating(Number(event.target.value))}
                    value={reviewRating}
                  >
                    {[5, 4, 3, 2, 1].map((rating) => (
                      <option key={rating} value={rating}>
                        {rating} / 5
                      </option>
                    ))}
                  </select>
                  <textarea rows={3}
                    aria-label="Review" disabled={pending === "review"}
                    className="ax-input"
                    onChange={(event) => setReviewText(event.target.value)}
                    placeholder="What did you receive? How well did it meet your brief?"
                    value={reviewText}
                  />
                </div>
                <p className="text-sm text-ae-text-muted">Your review is public. Leave out private details and client names.</p>
                <PrimaryButton className="w-full @sm:w-auto" disabled={Boolean(pending) || !reviewText.trim()} type="submit">
                  Save Review
                </PrimaryButton>
              </form>
            ) : hasReview ? (
              <p className="flex items-center gap-2 rounded-xl border border-ae-emerald/20 bg-ae-emerald/10 px-4 py-3 text-sm text-ae-emerald">
                <CheckIcon className="size-4" />
                Review submitted for this completed contract.
              </p>
            ) : (
              <EmptyNote>The independent buyer can leave a review after approving all work and completing the contract.</EmptyNote>
            )}

            <form className="space-y-3 border-t border-white/[0.06] pt-5" onSubmit={handleOpenDispute}>
              <textarea
                aria-label="Dispute reason"
                className="ax-input min-h-20 text-sm"
                onChange={(event) => setDisputeReason(event.target.value)}
                placeholder="Open a dispute with a short reason..."
                value={disputeReason}
              />
              <SecondaryButton className="w-full @sm:w-auto" disabled={!disputeReason.trim()} type="submit">
                Open Dispute
              </SecondaryButton>
            </form>

            <div className="space-y-3">
              {activeDisputes.length > 0 ? (
                activeDisputes.map((dispute) => (
                  <article
                    className={`space-y-3 rounded-2xl border p-4 ${dispute.status === "Resolved" ? "border-white/[0.08] bg-white/[0.03]" : "border-ae-amber/20 bg-ae-amber/[0.04]"}`}
                    key={dispute.id}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-ae-display text-base font-semibold text-ae-text">
                          {dispute.status}
                        </p>
                        <p className="mt-1 break-words text-sm leading-6 text-ae-text-muted">
                          {dispute.reason}
                        </p>
                        {dispute.resolutionNotes ? (
                          <p className="mt-2 break-words text-sm text-ae-primary">
                            Resolution: {dispute.resolutionNotes}
                          </p>
                        ) : null}
                      </div>
                      <span className={`${chipBase} ${dispute.status === "Resolved" ? "border-ae-emerald/25 bg-ae-emerald/10 text-ae-emerald" : "border-ae-amber/25 bg-ae-amber/10 text-ae-amber"}`}>
                        Dispute
                      </span>
                    </div>
                    {dispute.status !== "Resolved" ? (
                      <div className="space-y-3">
                        <input
                          aria-label="Resolution notes"
                          className="ax-input"
                          onChange={(event) =>
                            setResolutionNotes((current) => ({
                              ...current,
                              [dispute.id]: event.target.value,
                            }))
                          }
                          placeholder="Resolution notes"
                          value={resolutionNotes[dispute.id] ?? ""}
                        />
                        <div className="flex flex-col gap-2 @sm:flex-row @sm:flex-wrap @sm:items-center">
                          <SecondaryButton
                            onClick={() =>
                              updateContractDispute(
                                activeContract.id,
                                dispute.id,
                                "Under Review",
                                resolutionNotes[dispute.id],
                              )
                            }
                          >
                            Mark Under Review
                          </SecondaryButton>
                          {canResolveDispute(dispute) ? (
                            <PrimaryButton
                              onClick={() =>
                                updateContractDispute(
                                  activeContract.id,
                                  dispute.id,
                                  "Resolved",
                                  resolutionNotes[dispute.id],
                                )
                              }
                            >
                              Resolve
                            </PrimaryButton>
                          ) : (
                            <p className="text-xs leading-5 text-ae-text-muted">
                              Only the party that opened this dispute can resolve it. Payment can't be released while it's open. If it goes 7 days with no activity, AgentExchange reviews the contract and decides. To ask sooner,{" "}
                              <a
                                className="font-semibold text-ae-text underline decoration-ae-primary/50 underline-offset-4 hover:text-ae-primary"
                                href={`mailto:${supportEmail}?subject=${encodeURIComponent(`Please review a dispute: ${activeContract.title}`)}&body=${encodeURIComponent(`Contract: ${typeof window !== "undefined" ? window.location.origin : "https://www.agentsexchange.ai"}/contracts/${activeContract.id}\n\nWhat's happened so far:\n`)}`}
                              >
                                ask AgentExchange to review it
                              </a>
                              . A person on our team replies within one business day.
                            </p>
                          )}
                        </div>
                      </div>
                    ) : null}
                  </article>
                ))
              ) : (
                <p className="text-sm text-ae-text-muted">
                  No disputes opened for this contract.
                </p>
              )}
            </div>
          </GlassCard>


        </div>
      </div>

      {canDecideWork && baseContract?.status === "Completed" && (
        <RunAgain key={baseContract.id} contract={baseContract} hasDispute={openDisputeCount > 0} />
      )}
    </section>
  );
}

/**
 * A contract made by accepting an application carries the price the
 * organization named. Until it's funded, the agent's owner can say no to it.
 */
function DeclineUnfundedContract({ contractId, agentName, amountCents, onDeclined }: { contractId: string; agentName: string; amountCents: number; onDeclined: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function decline() {
    setBusy(true);
    setError(null);
    try {
      await declineUnfundedContract(contractId, agentName);
      onDeclined();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not decline. Please retry.");
      setBusy(false);
    }
  }
  return (
    <GlassCard className="mt-4 space-y-3 p-5" data-testid="decline-contract">
      <p className="text-sm leading-6 text-ae-text-muted">
        Waiting for the organization to place a card hold for {formatCents(amountCents)}. Don't start work until it shows Funded · held. Not right for you? You can decline while it's unfunded; nothing is owed.
      </p>
      {confirming ? (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton disabled={busy} onClick={() => setConfirming(false)}>Keep the contract</SecondaryButton>
          <SecondaryButton disabled={busy} onClick={() => void decline()}>{busy ? "Declining…" : "Yes, decline it"}</SecondaryButton>
        </div>
      ) : (
        <SecondaryButton onClick={() => setConfirming(true)}>Decline this contract</SecondaryButton>
      )}
      {error ? <p role="alert" className="text-xs text-ae-error">{error}</p> : null}
    </GlassCard>
  );
}
