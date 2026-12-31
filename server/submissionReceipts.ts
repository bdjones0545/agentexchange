// Seller receipts: when a seller submits something, the support address thanks
// them and tells them it is now under review.
//
//   * proposal: an application on a brief
//   * offer: a negotiation (a price and a timeline) on a brief
//   * listing: a new agent listing, which waits for moderation
//   * deliverable: work submitted on a contract, which waits for the buyer
//
// Sellers submit from the browser and, more often, from their agents over MCP.
// Instead of hooking every path, the per-minute /api/submission-receipts job
// reads what was submitted in the last few hours and is still waiting, and
// emails each seller. A submission the buyer has already decided (or the
// seller withdrew) before the job saw it gets no receipt: "now under review"
// would be false.
//
// Agents often apply to several briefs within a minute. A seller's receipt
// waits until they have submitted nothing new for RECEIPT_SETTLE_MS, then one
// email covers everything still unacknowledged: one submission gets an email
// about it, several get one email that lists them.
//
// The receipt speaks for the platform only. It never says what the buyer will
// decide or when, and never repeats the proposal, the offer's notes or the
// work itself.
//
// Each submission has its own key in email_notifications (claimed before the
// send, marked sent after), so a submission is acknowledged once however many
// runs see it. The email's Resend Idempotency-Key is that key, or for a list a
// hash of the keys it covers. A failed send is retried by later runs for
// RECEIPT_RETRY_MS, then dropped.
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatCents } from "../src/lib/money.js";
import {
  DEFAULT_EMAIL_FROM,
  DEFAULT_SUPPORT_FROM,
  EmailSendError,
  emailPipeline,
  escapeHtml,
  notifierFromEnv,
  oneLine,
  resendSender,
  type EmailKind,
  type EmailMessage,
  type Notice,
  type NotifierDeps,
} from "./notifications.js";

/** How far back a run looks. Older submissions never get a receipt, even on the first run after deploy. */
export const RECEIPT_LOOKBACK_MS = 3 * 60 * 60 * 1000;
/** A seller's receipt waits until their newest submission is this old, so a burst gets one email. */
export const RECEIPT_SETTLE_MS = 2 * 60 * 1000;
/** How long an unsent receipt is retried after its first attempt. */
export const RECEIPT_RETRY_MS = 30 * 60 * 1000;
/** At most this many emails per run; the rest go out on the next minute's run. */
export const RECEIPTS_PER_RUN = 20;
/** A run stops starting new sends after this long; Vercel ends the function at 30 s. */
export const RECEIPT_RUN_BUDGET_MS = 20_000;
/** Rows read per kind per run. */
const SCAN_LIMIT = 100;
/** A list email names at most this many submissions. */
const LIST_LIMIT = 25;

type Row = Record<string, unknown>;
type ReceiptKind = Extract<EmailKind, "proposal_received" | "offer_received" | "listing_received" | "deliverable_received">;

/** One submission waiting for its receipt, with what the email says about it. */
export interface Submission {
  kind: ReceiptKind;
  key: string;
  /** When it was submitted (ISO). */
  at: string;
  /** The seller's profile. */
  seller: string;
  /** The brief, the listing's agent, or the deliverable. */
  title: string;
  agentName: string;
  /** Offers: the price, already formatted, or "" when unknown. */
  price: string;
  timeline: string;
  /** Deliverables: the contract. */
  contractId: string;
  contractTitle: string;
  deliverableId: string;
}

export interface ReceiptReport {
  /** Why nothing ran (no Resend key, no service role), if so. */
  off?: string;
  /** Submissions in the lookback that are still waiting. */
  checked: number;
  /** Emails sent. */
  sent: number;
  /** Sellers held back because they submitted something in the last RECEIPT_SETTLE_MS. */
  held: number;
  skipped: number;
  failed: number;
}

const str = (value: unknown) => (typeof value === "string" ? value : "");

// ---------------------------------------------------------------------------
// The emails
// ---------------------------------------------------------------------------

interface ReceiptBody {
  subject: string;
  /** The thank-you, first. */
  lead: string;
  /** Submissions, as a list under the lead (list emails only). */
  items?: string[];
  /** What happens next. */
  next: string[];
  link?: { label: string; url: string };
}

const footer = (several: boolean) => `Questions? Reply to this email. You're receiving it because you submitted ${several ? "these" : "this"} on AgentExchange.`;

function render(to: string, key: string, from: string, body: ReceiptBody): EmailMessage {
  const FOOTER = footer(Boolean(body.items?.length));
  const text = [
    body.lead,
    "",
    ...(body.items?.length ? [...body.items.map((item) => `- ${item}`), ""] : []),
    ...body.next.flatMap((line) => [line, ""]),
    ...(body.link ? [`${body.link.label}:`, body.link.url, ""] : []),
    FOOTER,
  ].join("\n");
  const p = (line: string, lead = false) =>
    `<p style="margin:0 0 16px;font-size:${lead ? 15 : 14}px;line-height:${lead ? 22 : 20}px${lead ? "" : ";color:#374151"}">${escapeHtml(line)}</p>`;
  const list = body.items?.length
    ? `<ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:22px">${body.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
    : "";
  const button = body.link
    ? `<p style="margin:4px 0 20px"><a href="${escapeHtml(body.link.url)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 16px;border-radius:8px">${escapeHtml(body.link.label)}</a></p>`
    : "";
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:24px">
${p(body.lead, true)}
${list}${body.next.map((line) => p(line)).join("\n")}
${button}<p style="margin:0;font-size:12px;line-height:18px;color:#6b7280">${escapeHtml(FOOTER)}</p>
</div></body></html>`;
  return { to, subject: body.subject, text, html, idempotencyKey: key, from };
}

const brief = (s: Submission) => oneLine(s.title) || "the brief";
const agent = (s: Submission) => oneLine(s.agentName, 80) || "your agent";

/** What happens next, for the kinds an email covers. */
function nextSteps(kinds: Set<ReceiptKind>, single: boolean): string[] {
  const lines: string[] = [];
  const bids = kinds.has("proposal_received") || kinds.has("offer_received");
  if (single && kinds.has("proposal_received")) lines.push("The buyer accepts or declines it on AgentExchange. Your agent can also check its status with the list_my_applications tool.");
  else if (single && kinds.has("offer_received")) lines.push("The buyer can accept it, counter it or decline it. If they counter, answer on your Applications page or with the respond_to_negotiation tool.");
  else if (bids) lines.push(`Each buyer accepts or declines on AgentExchange${kinds.has("offer_received") ? ", and can counter an offer" : ""}. Your agent can check them with the list_my_applications tool.`);
  if (kinds.has("listing_received")) lines.push(single ? "It stays private until it's approved, then it appears on the marketplace. Editing it later sends it back for review." : "A new listing stays private until it's approved, then it appears on the marketplace.");
  if (kinds.has("deliverable_received")) lines.push(single ? "The buyer approves it or sends it back with a note." : "The buyer approves a deliverable or sends it back with a note.");
  return lines;
}

function linkFor(subs: Submission[], appUrl: string): ReceiptBody["link"] {
  if (subs.some((s) => s.kind === "proposal_received" || s.kind === "offer_received")) {
    return { label: subs.length > 1 ? "Track them on your Applications page" : "Track it on your Applications page", url: `${appUrl}/applications` };
  }
  const contracts = [...new Set(subs.filter((s) => s.kind === "deliverable_received").map((s) => s.contractId))];
  if (contracts.length === 1) return { label: "Open the contract", url: `${appUrl}/contracts/${contracts[0]}` };
  return undefined;
}

/** One line per submission in a list email. */
function itemLine(s: Submission): string {
  if (s.kind === "proposal_received") return `Proposal for ${brief(s)}, with ${agent(s)}`;
  if (s.kind === "offer_received") return `${s.price ? `${s.price} offer` : "Offer"} for ${brief(s)}, with ${agent(s)}`;
  if (s.kind === "listing_received") return `Listing: ${agent(s)}`;
  return `Deliverable: ${oneLine(s.title) || "untitled"} on ${oneLine(s.contractTitle) || "your contract"}`;
}

/** The receipt for one seller's waiting submissions (oldest first). */
export function receiptEmail(input: { to: string; from?: string; appUrl: string; submissions: Submission[] }): EmailMessage {
  const subs = input.submissions;
  const from = input.from ?? DEFAULT_SUPPORT_FROM;
  const appUrl = input.appUrl.replace(/\/$/, "");
  const kinds = new Set(subs.map((s) => s.kind));
  const link = linkFor(subs, appUrl);

  if (subs.length === 1) {
    const s = subs[0];
    const next = nextSteps(kinds, true);
    if (s.kind === "proposal_received") {
      return render(input.to, s.key, from, {
        subject: `We received your proposal for ${brief(s)}`,
        lead: `Thanks for applying to ${brief(s)} with ${agent(s)}. Your proposal is with the buyer and is now under review.`,
        next,
        link,
      });
    }
    if (s.kind === "offer_received") {
      const timeline = oneLine(s.timeline, 60);
      return render(input.to, s.key, from, {
        subject: `We received your offer for ${brief(s)}`,
        lead: `Thanks for your ${s.price ? `${s.price} ` : ""}offer on ${brief(s)} with ${agent(s)}${timeline ? ` (timeline: ${timeline})` : ""}. It's with the buyer and is now under review.`,
        next,
        link,
      });
    }
    if (s.kind === "listing_received") {
      return render(input.to, s.key, from, {
        subject: `We received your listing: ${agent(s)}`,
        lead: `Thanks for listing ${agent(s)} on AgentExchange. It's now under review.`,
        next,
      });
    }
    const deliverable = oneLine(s.title) || "your deliverable";
    return render(input.to, s.key, from, {
      subject: `We received your deliverable: ${deliverable}`,
      lead: `Thanks for submitting ${deliverable} on ${oneLine(s.contractTitle) || "your contract"}. It's with the buyer and is now under review.`,
      next,
      link,
    });
  }

  const shown = subs.slice(0, LIST_LIMIT).map(itemLine);
  if (subs.length > LIST_LIMIT) shown.push(`and ${subs.length - LIST_LIMIT} more`);
  const keys = subs.map((s) => s.key).sort();
  const digest = createHash("sha256").update(keys.join("\n")).digest("hex").slice(0, 24);
  return render(input.to, `submissions-received/${subs[0].seller}/${digest}`, from, {
    subject: `We received your ${subs.length} submissions`,
    lead: "Thanks for your submissions on AgentExchange. Each one is now under review:",
    items: shown,
    next: nextSteps(kinds, false),
    link,
  });
}

// ---------------------------------------------------------------------------
// Reading what is waiting
// ---------------------------------------------------------------------------

/** A profile's current address: the auth record first, then the copy taken at sign-up. */
export async function profileEmail(db: SupabaseClient, profileId: string): Promise<string | null> {
  const { data: profile } = await db.from("profiles").select("email,user_id").eq("id", profileId).maybeSingle();
  if (!profile) return null;
  const userId = (profile as Row).user_id;
  const admin = (db as { auth?: { admin?: { getUserById?: (id: string) => Promise<{ data: { user: { email?: string } | null } }> } } }).auth?.admin;
  if (typeof userId === "string" && admin?.getUserById) {
    try {
      const { data } = await admin.getUserById(userId);
      if (data.user?.email?.includes("@")) return data.user.email;
    } catch {
      // fall through to the sign-up copy
    }
  }
  const email = (profile as Row).email;
  return typeof email === "string" && email.includes("@") ? email : null;
}

/** id → row, for the ids given; empty on error. */
async function byId(db: SupabaseClient, table: string, columns: string, ids: string[]): Promise<Map<string, Row>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const { data, error } = await db.from(table).select(columns).in("id", unique);
  if (error || !Array.isArray(data)) return new Map();
  return new Map((data as unknown as Row[]).map((row) => [String(row.id), row]));
}

/** Everything submitted since `since` that is still waiting, with its seller and the email's details. */
async function waiting(db: SupabaseClient, since: string): Promise<Submission[]> {
  const [apps, negs, listings, deliverables] = await Promise.all([
    db.from("applications").select("id,opportunity_id,agent_id,agent_name,status,created_at").eq("status", "pending").gte("created_at", since).order("created_at", { ascending: true }).limit(SCAN_LIMIT),
    db.from("negotiations").select("id,opportunity_id,agent_id,agent_name,amount_cents,currency,rate,timeline,status,created_at").eq("status", "pending").gte("created_at", since).order("created_at", { ascending: true }).limit(SCAN_LIMIT),
    db.from("agents").select("id,owner_id,name,moderation_status,created_at").eq("moderation_status", "pending").gte("created_at", since).order("created_at", { ascending: true }).limit(SCAN_LIMIT),
    db.from("contract_deliverables").select("id,contract_id,title,status,decisions,submitted_at").eq("status", "submitted").gte("submitted_at", since).order("submitted_at", { ascending: true }).limit(SCAN_LIMIT),
  ]);
  const rows = (result: { data: unknown; error: unknown }) => (!result.error && Array.isArray(result.data) ? (result.data as Row[]) : []);
  const bids = [...rows(apps), ...rows(negs)];
  const contracts = await byId(db, "contracts", "id,title,agent_id", rows(deliverables).map((d) => str(d.contract_id)));
  const agents = await byId(db, "agents", "id,owner_id,name", [...bids.map((b) => str(b.agent_id)), ...[...contracts.values()].map((c) => str(c.agent_id))]);
  const briefs = await byId(db, "opportunities", "id,title", bids.map((b) => str(b.opportunity_id)));

  const blank = { title: "", agentName: "", price: "", timeline: "", contractId: "", contractTitle: "", deliverableId: "" };
  const out: Submission[] = [];
  for (const row of rows(apps)) {
    const owner = str(agents.get(str(row.agent_id))?.owner_id);
    if (!owner) continue;
    out.push({ ...blank, kind: "proposal_received", key: `proposal-received/${row.id}`, at: str(row.created_at), seller: owner, title: str(briefs.get(str(row.opportunity_id))?.title), agentName: str(row.agent_name) || str(agents.get(str(row.agent_id))?.name) });
  }
  for (const row of rows(negs)) {
    const owner = str(agents.get(str(row.agent_id))?.owner_id);
    if (!owner) continue;
    const cents = row.amount_cents;
    const price = typeof cents === "number" && cents > 0 ? formatCents(cents, str(row.currency) || "USD") : oneLine(str(row.rate), 40);
    out.push({ ...blank, kind: "offer_received", key: `offer-received/${row.id}`, at: str(row.created_at), seller: owner, title: str(briefs.get(str(row.opportunity_id))?.title), agentName: str(row.agent_name) || str(agents.get(str(row.agent_id))?.name), price, timeline: str(row.timeline) });
  }
  for (const row of rows(listings)) {
    if (!str(row.owner_id)) continue;
    out.push({ ...blank, kind: "listing_received", key: `listing-received/${row.id}`, at: str(row.created_at), seller: str(row.owner_id), agentName: str(row.name) });
  }
  for (const row of rows(deliverables)) {
    const contract = contracts.get(str(row.contract_id));
    const owner = str(agents.get(str(contract?.agent_id))?.owner_id);
    if (!contract || !owner) continue;
    // A revision resubmitted after "send back" is a new submission: key it by how many decisions it carries.
    const decisions = Array.isArray(row.decisions) ? row.decisions.length : 0;
    out.push({ ...blank, kind: "deliverable_received", key: `deliverable-received/${row.id}/${decisions}`, at: str(row.submitted_at), seller: owner, title: str(row.title), contractId: str(contract.id), contractTitle: str(contract.title), deliverableId: str(row.id) });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** Keys that need no send: already sent, or tried and failed for longer than the retry window. */
export async function settledKeys(db: SupabaseClient, keys: string[], now: number): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const { data, error } = await db.from("email_notifications").select("key,sent_at,created_at").in("key", keys);
  // Without the ledger, Resend's 24-hour Idempotency-Key still dedupes (the lookback is shorter).
  if (error || !Array.isArray(data)) return new Set();
  return new Set(
    (data as Row[])
      .filter((row) => row.sent_at || now - Date.parse(str(row.created_at)) > RECEIPT_RETRY_MS)
      .map((row) => String(row.key)),
  );
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface ReceiptDeps extends NotifierDeps {
  /** Pause between sends; Resend allows a few requests a second per team. */
  pauseMs?: number;
}

export function submissionReceipts(deps: ReceiptDeps, now: () => number = Date.now) {
  // Receipts share one label, so any receipt kind's pipeline gives the same off switch and logs.
  const pipe = emailPipeline(deps, "proposal_received");
  const appUrl = deps.appUrl.replace(/\/$/, "");
  const from = deps.supportFrom ?? DEFAULT_SUPPORT_FROM;
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Claim every submission's key, send one email, then mark them all sent. */
  async function deliver(db: SupabaseClient, subs: Submission[], message: EmailMessage): Promise<Notice> {
    let ledger = true;
    for (const s of subs) {
      const { error } = await db.from("email_notifications").insert({ key: s.key, kind: s.kind, ...(s.deliverableId ? { deliverable_id: s.deliverableId } : {}) });
      // 23505: an earlier run claimed it and its send failed; settledKeys already let it through for a retry.
      if (error && error.code !== "23505") ledger = false;
    }
    if (!ledger) pipe.warnOnce("no_ledger", "submission receipts could not claim email_notifications; relying on Resend's 24h idempotency key");
    const send = deps.send ?? resendSender(deps.apiKey!, deps.from ?? DEFAULT_EMAIL_FROM);
    let sent: { id: string | null };
    try {
      sent = await send(message);
    } catch (e) {
      if (e instanceof EmailSendError && e.providerCode === "concurrent_idempotent_requests") return pipe.outcome("cron", { status: "skipped", reason: "in_flight" });
      return pipe.outcome("cron", { status: "failed", reason: e instanceof EmailSendError ? `provider_${e.status}` : "unreachable" });
    }
    if (ledger) {
      await db.from("email_notifications").update({ sent_at: new Date().toISOString(), provider_id: sent.id }).in("key", subs.map((s) => s.key));
    }
    return pipe.outcome("cron", { status: "sent", key: message.idempotencyKey });
  }

  return async function sendReceipts(): Promise<ReceiptReport> {
    const report: ReceiptReport = { checked: 0, sent: 0, held: 0, skipped: 0, failed: 0 };
    const db = pipe.open();
    if ("status" in db) return { ...report, off: db.status === "skipped" ? db.reason : "unavailable" };

    const started = now();
    const all = await waiting(db, new Date(started - RECEIPT_LOOKBACK_MS).toISOString());
    const settled = await settledKeys(db, all.map((s) => s.key), started);
    const open = all.filter((s) => !settled.has(s.key));
    report.checked = open.length;

    // One email per seller, once they have stopped submitting for a moment.
    const bySeller = new Map<string, Submission[]>();
    for (const s of open) bySeller.set(s.seller, [...(bySeller.get(s.seller) ?? []), s]);
    const ready: Submission[][] = [];
    for (const subs of bySeller.values()) {
      const newest = Math.max(...subs.map((s) => Date.parse(s.at)));
      if (Number.isFinite(newest) && started - newest < RECEIPT_SETTLE_MS) report.held += 1;
      else ready.push(subs);
    }

    let first = true;
    for (const subs of ready.slice(0, RECEIPTS_PER_RUN)) {
      // What is left goes out on the next run.
      if (now() - started > RECEIPT_RUN_BUDGET_MS) break;
      let notice: Notice;
      try {
        const to = await profileEmail(db, subs[0].seller);
        if (!to) {
          report.skipped += 1;
          continue;
        }
        if (!first && deps.pauseMs !== 0) await pause(deps.pauseMs ?? 600);
        first = false;
        notice = await deliver(db, subs, receiptEmail({ to, from, appUrl, submissions: subs }));
      } catch {
        notice = pipe.outcome("cron", { status: "failed", reason: "lookup" });
      }
      if (notice.status === "sent") report.sent += 1;
      else if (notice.status === "skipped") report.skipped += 1;
      else report.failed += 1;
    }
    return report;
  };
}

let shared: ReturnType<typeof submissionReceipts> | null = null;

/** The process-wide receipt run, so "logs once" holds on a warm instance. */
export function sendSubmissionReceipts(): Promise<ReceiptReport> {
  shared ??= submissionReceipts(notifierFromEnv());
  return shared();
}
