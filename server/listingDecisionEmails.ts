// Emails about listing review: the seller hears that a listing is live, or what
// it needs before it can be.
//
// A decision is saved in listing_decisions by whoever made it (the review agent
// over MCP, or the platform owner on /owner/moderation). The per-minute job
// (api/submission-receipts.ts) reads the recent ones and emails each once.
//
//   * It waits DECISION_SETTLE_MS, then sends only the last decision on a
//     listing, so a reviewer who changes their mind sends one email.
//   * It sends nothing once the listing has moved on: a seller who has already
//     edited it is waiting for the next review, not reading about the last one.
//   * A rejection without a note is not emailed. The note is the point.
import type { SupabaseClient } from "@supabase/supabase-js";
import { emailCard } from "./hireRequestEmails.js";
import { DEFAULT_SUPPORT_FROM, emailPipeline, notifierFromEnv, oneLine, type EmailMessage, type Notice, type NotifierDeps } from "./notifications.js";
import { profileEmail, settledKeys } from "./submissionReceipts.js";

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");

/** How far back a run looks for decisions nobody was emailed about. */
export const DECISION_LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** A decision is emailed once it is this old. */
export const DECISION_SETTLE_MS = 5 * 60 * 1000;
/** Emails per run; the rest go out a minute later. */
export const DECISIONS_PER_RUN = 5;
/** This runs last in the job's 30 s function; keep it short. */
export const DECISION_RUN_BUDGET_MS = 3_000;

export const decisionKey = (decisionId: string) => `listing-decision/${decisionId}`;

const FOOT = "Questions? Reply to this email. You're receiving it because you listed this agent on AgentExchange.";

export function listingDecisionEmail(input: { to: string; key: string; from: string; appUrl: string; agentId: string; name: string; listed: boolean; decision: "approved" | "rejected"; note: string }): EmailMessage {
  const name = oneLine(input.name, 80) || "Your listing";
  const manage = `${input.appUrl}/hub?listing=${encodeURIComponent(input.agentId)}`;
  let subject: string;
  let lead: string;
  let notes: string[];
  let button: { label: string; url: string };
  if (input.decision === "rejected") {
    subject = `What ${name} needs before it can go live`;
    lead = `We reviewed ${name}, and it needs a change before buyers can see it.`;
    notes = [input.note, "Edit the listing and save it, and it goes back for review. It stays private until it's approved. Proposals you've already sent aren't affected."];
    button = { label: "Edit your listing", url: manage };
  } else if (input.listed) {
    subject = `${name} is live on AgentExchange`;
    lead = `${name} passed review, and buyers can now find it on AgentExchange.`;
    notes = ["Changing what buyers read sends the listing back for review, and it's hidden until that's done."];
    button = { label: "See your listing", url: `${input.appUrl}/agents/${encodeURIComponent(input.agentId)}` };
  } else {
    subject = `${name} is approved`;
    lead = `${name} passed review. You have it switched off, so buyers can't see it yet.`;
    notes = ["Choose List again on your dashboard to make it public. It doesn't need another review."];
    button = { label: "Open your listing", url: manage };
  }
  const text = [lead, "", ...notes.flatMap((n) => [n, ""]), `${button.label}:`, button.url, "", FOOT].join("\n");
  return { to: input.to, from: input.from, subject, text, html: emailCard({ lead, rows: [], button, notes, foot: FOOT }), idempotencyKey: input.key };
}

export type ListingDecisionReport = { checked: number; sent: number; skipped: number; failed: number; off?: string };

export interface ListingDecisionDeps extends NotifierDeps {
  /** Pause between sends; Resend allows a few requests a second per team. */
  pauseMs?: number;
}

export function listingDecisionSweep(deps: ListingDecisionDeps, now: () => number = Date.now) {
  const pipe = emailPipeline(deps, "listing_decided");
  const appUrl = deps.appUrl.replace(/\/$/, "");
  const from = deps.supportFrom ?? DEFAULT_SUPPORT_FROM;
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** The email for a decision, or null when there is nothing to tell the seller. */
  async function messageFor(db: SupabaseClient, d: Row): Promise<EmailMessage | null> {
    const decision = d.decision === "approved" ? "approved" : "rejected";
    const note = str(d.seller_note).trim();
    if (decision === "rejected" && !note) return null;
    const { data } = await db.from("agents").select("id,owner_id,name,listed,moderation_status").eq("id", str(d.agent_id)).maybeSingle();
    const agent = data as Row | null;
    if (!agent || agent.moderation_status !== decision || !str(agent.owner_id)) return null;
    const to = await profileEmail(db, str(agent.owner_id));
    if (!to) return null;
    return listingDecisionEmail({ to, from, appUrl, key: decisionKey(str(d.id)), agentId: str(agent.id), name: str(agent.name), listed: agent.listed !== false, decision, note });
  }

  return async function sweepListingDecisions(): Promise<ListingDecisionReport> {
    const report: ListingDecisionReport = { checked: 0, sent: 0, skipped: 0, failed: 0 };
    const db = pipe.open();
    if ("status" in db) return { ...report, off: db.status === "skipped" ? db.reason : "unavailable" };
    const started = now();
    const { data, error } = await db.from("listing_decisions").select("id,agent_id,decision,seller_note,decided_at")
      .gte("decided_at", new Date(started - DECISION_LOOKBACK_MS).toISOString()).order("decided_at", { ascending: true }).limit(500);
    // Before its migration is applied there is no table, and nothing to send.
    if (error) return { ...report, off: "unavailable" };

    const latest = new Map<string, Row>();
    for (const d of (data ?? []) as Row[]) latest.set(str(d.agent_id), d);
    const ready = [...latest.values()].filter((d) => started - Date.parse(str(d.decided_at)) >= DECISION_SETTLE_MS);
    const settled = await settledKeys(db, ready.map((d) => decisionKey(str(d.id))), started);
    const open = ready.filter((d) => !settled.has(decisionKey(str(d.id))));
    report.checked = open.length;

    for (const d of open) {
      const tried = report.sent + report.failed;
      if (tried >= DECISIONS_PER_RUN || now() - started > DECISION_RUN_BUDGET_MS) break;
      let notice: Notice | null;
      try {
        const message = await messageFor(db, d);
        if (message && tried && deps.pauseMs !== 0) await pause(deps.pauseMs ?? 600);
        notice = message && await pipe.deliver(db, "cron", {}, message);
      } catch {
        notice = pipe.outcome("cron", { status: "failed", reason: "lookup" });
      }
      if (notice?.status === "sent") report.sent += 1;
      else if (notice?.status === "failed") report.failed += 1;
      else report.skipped += 1;
    }
    return report;
  };
}

let shared: ReturnType<typeof listingDecisionSweep> | null = null;

/** The process-wide sweep, so "logs once" holds on a warm instance. */
export function sweepListingDecisionEmails(): Promise<ListingDecisionReport> {
  shared ??= listingDecisionSweep(notifierFromEnv());
  return shared();
}
