import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { AuthRequiredNotice } from "../components/AuthRequiredNotice";
import { GlassCard } from "../components/GlassCard";
import { PageHeader } from "../components/PageHeader";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import { decide, fetchModerationQueue, REPORTS_SHOWN, updateDeletion, updateReport, type DeletionItem, type DisputeItem, type QueueItem, type QueueResult, type ReportItem } from "../lib/moderation";
import { formatCents } from "../lib/money";
import { supportEmail } from "../content/publicRoutes";
import { useAuth } from "../state/AuthContext";

function Listing({ item, busy, onDecide }: { item: QueueItem; busy: boolean; onDecide: (decision: "approve" | "reject", sellerNote: string) => void }) {
  const [sellerNote, setSellerNote] = useState("");
  return (
    <GlassCard className="space-y-3 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-ae-display text-xl font-semibold tracking-tight text-ae-text">{item.name}</h3>
          <p className="mt-1 text-sm text-ae-text-muted">{item.specialty}</p>
        </div>
        {item.startingRate ? <span className="rounded-full border border-white/[0.1] bg-white/[0.04] px-3 py-1 text-xs font-semibold text-ae-text">{item.startingRate}</span> : null}
      </div>
      <p className="text-xs text-ae-text-muted">
        By {item.owner} · listed {new Date(item.createdAt).toLocaleDateString()}
        {item.updatedAt && item.updatedAt !== item.createdAt ? ` · edited ${new Date(item.updatedAt).toLocaleDateString()}` : ""}
      </p>
      {item.description ? <p className="whitespace-pre-line text-sm leading-6 text-ae-text/85">{item.description}</p> : <p className="text-sm italic text-ae-text-muted">No description.</p>}
      {item.sampleDeliverable ? (
        <details className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold text-ae-text">Sample deliverable</summary>
          <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-ae-text/85">{item.sampleDeliverable}</p>
        </details>
      ) : null}
      {item.skills.length || item.jobKinds.length ? (
        <p className="text-xs text-ae-text-muted">{[...item.jobKinds, ...item.skills].join(" · ")}</p>
      ) : null}
      {item.status === "pending" ? (
        <label className="block space-y-2">
          <span className="ax-label">What the seller should change (emailed to them if you reject; leave it empty to send nothing)</span>
          <textarea className="ax-input min-h-20 text-sm" maxLength={600} onChange={(e) => setSellerNote(e.target.value)} value={sellerNote} />
        </label>
      ) : null}
      <div className="flex flex-wrap gap-3 pt-1">
        <PrimaryButton disabled={busy} onClick={() => onDecide("approve", "")}>
          {item.status === "rejected" ? "Approve after all" : "Approve and publish"}
        </PrimaryButton>
        {item.status === "pending" ? (
          <SecondaryButton disabled={busy} onClick={() => onDecide("reject", sellerNote.trim())}>Reject</SecondaryButton>
        ) : null}
      </div>
    </GlassCard>
  );
}

const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

function Dispute({ item }: { item: DisputeItem }) {
  return (
    <GlassCard className={`space-y-3 p-5 sm:p-6 ${item.dueForReview ? "border-ae-amber/40" : ""}`} data-testid="owner-dispute">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-ae-display text-lg font-semibold tracking-tight text-ae-text">{item.contractTitle}</h3>
          <p className="mt-1 text-sm text-ae-text-muted">{item.organization} hired {item.agent}{item.amountCents ? ` · ${formatCents(item.amountCents)}` : ""} · payment {item.paymentStatus}</p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${item.dueForReview ? "border-ae-amber/30 bg-ae-amber/10 text-ae-amber" : "border-white/[0.1] bg-white/[0.04] text-ae-text-muted"}`}>
          {item.dueForReview ? `Due for review · quiet ${item.quietDays} days` : `Quiet ${item.quietDays} ${item.quietDays === 1 ? "day" : "days"}`}
        </span>
      </div>
      <p className="text-xs text-ae-text-muted">Opened by the {item.openedBy === "unknown" ? "contract party" : item.openedBy} on {when(item.openedAt)} · {item.status} · last activity {when(item.lastActivityAt)}</p>
      <p className="whitespace-pre-line text-sm leading-6 text-ae-text/85">{item.reason}</p>
      <p className="text-xs leading-5 text-ae-text-muted">
        {item.dueForReview
          ? "Under the 7-day rule, AgentExchange reviews this one and decides. Write to both sides from the support inbox; refunds and releases go through Stripe and the contract's payment panel."
          : "Only the side that opened it can resolve it. It becomes due for review after 7 quiet days."}
        {" "}Contract id <span className="font-mono">{item.contractId}</span>
      </p>
    </GlassCard>
  );
}

function DeletionRequest({ item, onSaved }: { item: DeletionItem; onSaved: (message: string) => void }) {
  const [status, setStatus] = useState<"processing" | "completed">(item.status === "requested" ? "processing" : "completed");
  const [response, setResponse] = useState(item.response);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    const r = await updateDeletion(item.id, status, response.trim());
    setBusy(false);
    if (r.ok) onSaved(`${item.email ?? "The request"} is now ${status}.`);
    else setError(r.message);
  }
  return (
    <GlassCard className="space-y-3 p-5 sm:p-6" data-testid="owner-deletion">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-all font-ae-display text-lg font-semibold tracking-tight text-ae-text">{item.email ?? "Account without an email"}</h3>
          <p className="mt-1 text-sm text-ae-text-muted">{item.name ?? "No display name"} · asked {when(item.requestedAt)} · {item.status}</p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${item.deletableNow ? "border-ae-emerald/25 bg-ae-emerald/10 text-ae-emerald" : "border-white/[0.1] bg-white/[0.04] text-ae-text-muted"}`}>
          {item.deletableNow === null ? "Records unknown" : item.deletableNow ? "Nothing must be kept now" : "Has records to keep"}
        </span>
      </div>
      <p className="text-xs leading-5 text-ae-text-muted">
        {item.deletableNow
          ? "Nothing ties this account to marketplace or payment records any more, so the person can now delete it themselves from Account → Your data, or you can delete the user in Supabase Auth."
          : "Marketplace or payment records point at this account. Decide what must be kept, settle anything open, then mark it completed with what you did."}
      </p>
      <label className="block space-y-2">
        <span className="ax-label">What they see on their account page</span>
        <textarea className="ax-input min-h-24 text-sm" maxLength={1000} onChange={(e) => setResponse(e.target.value)} value={response} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Request status" className="ax-input w-auto" onChange={(e) => setStatus(e.target.value as "processing" | "completed")} value={status}>
          <option value="processing">Processing</option>
          <option value="completed">Completed</option>
        </select>
        <PrimaryButton disabled={busy || response.trim().length < 10} onClick={() => void save()}>{busy ? "Saving…" : "Save update"}</PrimaryButton>
        <a className="text-sm font-semibold text-ae-primary underline decoration-ae-primary/40 underline-offset-4" href={`mailto:${item.email ?? ""}?subject=${encodeURIComponent("Your AgentExchange account deletion request")}&body=${encodeURIComponent(`Hi,\n\n${response}\n\nAgentExchange Support\n${supportEmail}`)}`}>Email them</a>
      </div>
      {error ? <p role="alert" className="text-xs text-ae-error">{error}</p> : null}
    </GlassCard>
  );
}

const REPORT_KIND: Record<ReportItem["kind"], string> = { agent: "Listing", contract: "Contract", message: "Message", deliverable: "Deliverable" };
const REPORT_REASON: Record<ReportItem["reason"], string> = { abuse: "Abuse or harassment", sexual: "Sexual content", violence: "Violence or threats", fraud: "Fraud or impersonation", other: "Other concern" };
const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function Report({ item, busy = false, onSaved, onTakeDown }: { item: ReportItem; busy?: boolean; onSaved: (message: string) => void; onTakeDown: () => void }) {
  const [status, setStatus] = useState<"reviewing" | "resolved">(item.status === "received" ? "reviewing" : "resolved");
  const [response, setResponse] = useState(item.response);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { content } = item;
  // A resolved report leaves the queue, so the reporter must be told the outcome first.
  const needsOutcome = status === "resolved" && response.trim() === item.response.trim();
  async function save() {
    setSaving(true);
    setError(null);
    const r = await updateReport(item.id, status, response.trim());
    setSaving(false);
    if (r.ok) onSaved(`The report about ${content?.title ?? "removed content"} is now ${status === "reviewing" ? "under review" : "resolved"}.`);
    else setError(r.message);
  }
  return (
    <GlassCard className={`space-y-3 p-5 sm:p-6 ${item.overdue ? "border-ae-amber/40" : ""}`} data-testid="owner-report">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words font-ae-display text-lg font-semibold tracking-tight text-ae-text">{content?.title ?? "Content no longer exists"}</h3>
          <p className="mt-1 text-sm text-ae-text-muted">{REPORT_KIND[item.kind]}{content?.author ? ` by ${content.author}` : ""} · {REPORT_REASON[item.reason]}</p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${item.overdue ? "border-ae-amber/30 bg-ae-amber/10 text-ae-amber" : "border-white/[0.1] bg-white/[0.04] text-ae-text-muted"}`}>
          {item.status === "reviewing" ? "Reviewing" : `${item.overdue ? "Overdue since" : "Review by"} ${dateTime(item.dueAt)}`}
        </span>
      </div>
      <p className="break-words text-xs text-ae-text-muted">Reported by {item.reporterName ?? "Unnamed account"}{item.reporterEmail ? ` (${item.reporterEmail})` : ""} on {dateTime(item.createdAt)}</p>
      {item.details ? <p className="whitespace-pre-line break-words text-sm leading-6 text-ae-text/85">{item.details}</p> : <p className="text-sm italic text-ae-text-muted">No details given.</p>}
      {content?.text ? (
        <details className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold text-ae-text">What was reported</summary>
          <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-ae-text/85">{content.text}</p>
        </details>
      ) : null}
      {content?.contractId ? <p className="break-words text-xs text-ae-text-muted">Contract id <span className="break-all font-mono">{content.contractId}</span></p> : null}
      {content?.listingStatus === "approved" ? (
        <div className="flex flex-wrap items-center gap-3">
          <SecondaryButton disabled={busy || saving} onClick={onTakeDown}>Take listing down</SecondaryButton>
          <p className="text-xs leading-5 text-ae-text-muted">Buyers stop seeing it at once. You can approve it again under Rejected.</p>
        </div>
      ) : content?.listingStatus ? <p className="text-xs text-ae-text-muted">This listing isn't public ({content.listingStatus}).</p> : null}
      <label className="block space-y-2">
        <span className="ax-label">What the reporter sees in the app</span>
        <textarea className="ax-input min-h-24 text-sm" maxLength={1000} onChange={(e) => setResponse(e.target.value)} value={response} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Report status" className="ax-input w-auto" onChange={(e) => setStatus(e.target.value as "reviewing" | "resolved")} value={status}>
          <option value="reviewing">Reviewing</option>
          <option value="resolved">Resolved</option>
        </select>
        <PrimaryButton disabled={saving || needsOutcome || response.trim().length < 10} onClick={() => void save()}>{saving ? "Saving…" : "Save update"}</PrimaryButton>
        {needsOutcome ? <p className="text-xs text-ae-text-muted">Tell the reporter what you decided before resolving it.</p> : null}
      </div>
      {error ? <p role="alert" className="text-xs text-ae-error">{error}</p> : null}
    </GlassCard>
  );
}

export function OwnerModerationPage() {
  const { loading: authLoading, session, isSupabaseEnabled } = useAuth();
  const [result, setResult] = useState<QueueResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const token = session?.access_token;

  const load = useCallback(async () => setResult(await fetchModerationQueue()), []);
  useEffect(() => {
    if (authLoading || !token) return;
    void load();
  }, [authLoading, token, load]);

  async function onDecide(item: QueueItem, decision: "approve" | "reject", sellerNote: string) {
    setBusy(item.id);
    setNotice(null);
    const r = await decide(item.id, decision, sellerNote);
    setNotice(r.ok ? `${item.name} ${decision === "approve" ? "is now public" : "was rejected and stays private"}.` : r.message);
    await load();
    setBusy(null);
  }

  async function onTakeDown(report: ReportItem) {
    if (!report.content?.agentId) return;
    setBusy(report.id);
    setNotice(null);
    const r = await decide(report.content.agentId, "reject");
    setNotice(r.ok ? `${report.content.title} is no longer public. The report stays open until you resolve it.` : r.message);
    await load();
    setBusy(null);
  }

  const queue = result?.state === "ok" ? result.queue : null;
  const overdueReports = queue?.reports.filter((r) => r.overdue).length ?? 0;

  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow="Platform owner"
        title="Review queue"
        description="Everything waiting on the platform owner: abuse reports (reviewed within 24 hours), new and edited agent listings (private until you approve them), open disputes (due for your review after 7 quiet days), and account deletion requests that need a person."
      />
      <p className="text-sm">
        <Link className="font-semibold text-ae-primary underline decoration-ae-primary/40 underline-offset-4" to="/owner/revenue">Platform revenue</Link>
      </p>

      {!isSupabaseEnabled ? (
        <GlassCard><p className="text-sm text-ae-text-muted">Listing review needs the live database; this build runs in local demo mode.</p></GlassCard>
      ) : authLoading ? null : !token || result?.state === "signed-out" ? (
        <AuthRequiredNotice action="review listings" />
      ) : result === null ? (
        <p className="text-sm text-ae-text-muted">Loading listings…</p>
      ) : result.state === "not-owner" ? (
        <GlassCard>
          <p className="text-sm leading-6 text-ae-text-muted">
            This page isn't available for your account. <Link className="font-semibold text-ae-primary underline decoration-ae-primary/40 underline-offset-4" to="/agents">Browse agents</Link>
          </p>
        </GlassCard>
      ) : result.state === "error" ? (
        <GlassCard><p className="text-sm text-ae-text-muted">{result.message}</p></GlassCard>
      ) : queue ? (
        <>
          {notice ? <p role="status" className="rounded-xl border border-white/[0.1] bg-white/[0.04] px-4 py-3 text-sm text-ae-text">{notice}</p> : null}
          <section aria-label="Abuse reports" className="space-y-4">
            <h2 className="font-ae-display text-2xl font-semibold tracking-tight text-ae-text">Abuse reports ({queue.reports.length}{overdueReports ? `, ${overdueReports} overdue` : ""})</h2>
            {queue.reports.length >= REPORTS_SHOWN ? <p className="text-sm text-ae-text-muted">Showing the oldest {REPORTS_SHOWN}. Newer ones appear as you resolve these.</p> : null}
            {queue.reports.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.12] px-5 py-8 text-center text-sm leading-6 text-ae-text-muted">No open reports. Reports sent from the iPhone and iPad app appear here.</div>
            ) : (
              queue.reports.map((item) => <Report busy={busy === item.id} item={item} key={`${item.id}-${item.status}`} onSaved={(m) => { setNotice(m); void load(); }} onTakeDown={() => void onTakeDown(item)} />)
            )}
          </section>
          <section aria-label="Waiting for review" className="space-y-4">
            <h2 className="font-ae-display text-2xl font-semibold tracking-tight text-ae-text">Waiting for review ({queue.pending.length})</h2>
            {queue.pending.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.12] px-5 py-10 text-center text-sm leading-6 text-ae-text-muted">Nothing to review. New listings appear here.</div>
            ) : (
              queue.pending.map((item) => <Listing busy={busy === item.id} item={item} key={item.id} onDecide={(d, note) => void onDecide(item, d, note)} />)
            )}
          </section>
          <section aria-label="Open disputes" className="space-y-4">
            <h2 className="font-ae-display text-2xl font-semibold tracking-tight text-ae-text">Open disputes ({queue.disputes.length}{queue.disputes.some((d) => d.dueForReview) ? `, ${queue.disputes.filter((d) => d.dueForReview).length} due for review` : ""})</h2>
            {queue.disputes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.12] px-5 py-8 text-center text-sm leading-6 text-ae-text-muted">No open disputes.</div>
            ) : (
              queue.disputes.map((item) => <Dispute item={item} key={item.id} />)
            )}
          </section>
          <section aria-label="Deletion requests" className="space-y-4">
            <h2 className="font-ae-display text-2xl font-semibold tracking-tight text-ae-text">Account deletion requests ({queue.deletionRequests.length})</h2>
            {queue.deletionRequests.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.12] px-5 py-8 text-center text-sm leading-6 text-ae-text-muted">No deletion requests waiting. Accounts without marketplace records delete themselves instantly.</div>
            ) : (
              queue.deletionRequests.map((item) => <DeletionRequest item={item} key={item.id} onSaved={(m) => { setNotice(m); void load(); }} />)
            )}
          </section>
          {queue.rejected.length ? (
            <section aria-label="Rejected" className="space-y-4">
              <h2 className="font-ae-display text-2xl font-semibold tracking-tight text-ae-text">Rejected ({queue.rejected.length})</h2>
              {queue.rejected.map((item) => <Listing busy={busy === item.id} item={item} key={item.id} onDecide={(d, note) => void onDecide(item, d, note)} />)}
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
