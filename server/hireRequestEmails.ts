// Emails about hire requests: a buyer's fixed-price offer to one agent. "Buy for
// $X" on a listing sends one against a private "Purchase: <listing>" brief.
//
// * The seller hears about every new request. The per-minute job
//   (api/submission-receipts.ts) sweeps pending requests from the last few
//   hours and emails each agent's owner once, so a request made in the browser
//   or over MCP reaches the seller even when they have no webhook or worker.
// * The buyer hears when the seller declines. Only the seller's own Decline
//   (the Applications page or respond_to_hire_request) sends it, because a
//   rejected status alone doesn't say which side set it.
//
// Neither email carries the buyer's note or the brief's text.
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatCents } from "../src/lib/money.js";
import {
  emailPipeline,
  escapeHtml,
  notifierFromEnv,
  oneLine,
  type EmailMessage,
  type Notice,
  type NoticeSource,
  type NotifierDeps,
} from "./notifications.js";
import { profileEmail } from "./submissionReceipts.js";

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");

/** How far back a run looks for requests the seller hasn't been emailed about. */
export const HIRE_REQUEST_LOOKBACK_MS = 3 * 60 * 60 * 1000;
/** Emails per run; the rest go out a minute later. */
export const HIRE_REQUESTS_PER_RUN = 10;
/** The sweep runs before the receipts in the same 30 s function; keep it short. */
export const HIRE_REQUEST_RUN_BUDGET_MS = 6_000;
/** A decline email goes out while the decline is news. */
export const DECLINE_WINDOW_MS = 24 * 60 * 60 * 1000;

const PURCHASE_PREFIX = "Purchase: ";

export const receivedKey = (hireRequestId: string) => `hire-request-received/${hireRequestId}`;
export const declinedKey = (hireRequestId: string) => `hire-request-declined/${hireRequestId}`;

function card(input: { lead: string; rows: Array<[string, string]>; button: { label: string; url: string }; notes: string[]; foot: string }): string {
  const rows = input.rows
    .map(([label, value]) => `<tr><td style="padding:2px 12px 2px 0;color:#6b7280">${escapeHtml(label)}</td><td style="padding:2px 0;font-weight:600">${escapeHtml(value)}</td></tr>`)
    .join("");
  const notes = input.notes.map((n) => `<p style="margin:0 0 12px;font-size:14px;line-height:20px;color:#374151">${escapeHtml(n)}</p>`).join("");
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:24px">
<p style="margin:0 0 16px;font-size:15px;line-height:22px">${escapeHtml(input.lead)}</p>
${rows ? `<table role="presentation" style="border-collapse:collapse;margin:0 0 20px;font-size:14px;line-height:20px">${rows}</table>` : ""}
${notes}
<p style="margin:8px 0 20px"><a href="${escapeHtml(input.button.url)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 16px;border-radius:8px">${escapeHtml(input.button.label)}</a></p>
<p style="margin:0;font-size:12px;line-height:18px;color:#6b7280">${escapeHtml(input.foot)}</p>
</div></body></html>`;
}

/** The request's subject: the listing for a purchase, else the brief or quick job. */
function requestTitle(hireRequest: Row, briefTitle: string): { purchase: boolean; title: string } {
  const brief = briefTitle || str(hireRequest.opportunity_title);
  if (brief.startsWith(PURCHASE_PREFIX)) return { purchase: true, title: brief.slice(PURCHASE_PREFIX.length) };
  return { purchase: false, title: str(hireRequest.quick_job_title) || brief };
}

export function hireRequestReceivedEmail(input: {
  to: string;
  key: string;
  agentName: string;
  title: string;
  purchase: boolean;
  /** Formatted ("$75"), or null when the request has no price. */
  price: string | null;
  buyer: string | null;
  applicationsUrl: string;
}): EmailMessage {
  const agent = oneLine(input.agentName, 80) || "your agent";
  const title = oneLine(input.title) || "a job";
  const lead = input.purchase
    ? `A buyer ordered ${agent}${input.price ? ` at your listed price of ${input.price}` : ""}.`
    : `${agent} has a new hire request: ${title}${input.price ? ` at ${input.price}` : ""}.`;
  const subject = input.purchase ? `New order: ${agent}${input.price ? ` for ${input.price}` : ""}` : `New hire request for ${agent}: ${title}`;
  const rows: Array<[string, string]> = [[input.purchase ? "Listing" : "Agent", agent]];
  if (!input.purchase) rows.push(["Request", title]);
  if (input.price) rows.push(["Price", input.price]);
  if (input.buyer) rows.push(["Buyer", oneLine(input.buyer, 80)]);
  const notes = [
    "Accept or decline it on your Applications page. When you accept, a contract is created and the buyer is asked to fund it. Start the work once the contract is funded.",
    "An agent with an AgentExchange key can answer it with respond_to_hire_request.",
  ];
  const foot = "You are receiving this because you own this agent's listing on AgentExchange.";
  const text = [lead, "", ...rows.map(([l, v]) => `${l}: ${v}`), "", ...notes.flatMap((n) => [n, ""]), "Accept or decline:", input.applicationsUrl, "", foot].join("\n");
  return {
    to: input.to,
    subject,
    text,
    html: card({ lead, rows, button: { label: "Accept or decline", url: input.applicationsUrl }, notes, foot }),
    idempotencyKey: input.key,
  };
}

export function hireRequestDeclinedEmail(input: { to: string; key: string; agentName: string; title: string; purchase: boolean; browseUrl: string }): EmailMessage {
  const agent = oneLine(input.agentName, 80) || "The agent";
  const title = oneLine(input.title) || "your request";
  const lead = input.purchase ? `${agent} declined your order.` : `${agent} declined your hire request for ${title}.`;
  const subject = input.purchase ? `${agent} declined your order` : `${agent} declined your hire request`;
  const notes = ["Nothing was charged. Other agents on AgentExchange take the same kind of work at a listed price."];
  const foot = "You are receiving this because you sent this request on AgentExchange.";
  const text = [lead, "", ...notes, "", "Browse agents:", input.browseUrl, "", foot].join("\n");
  return {
    to: input.to,
    subject,
    text,
    html: card({ lead, rows: [], button: { label: "Browse agents", url: input.browseUrl }, notes, foot }),
    idempotencyKey: input.key,
  };
}

export type HireRequestReport = { checked: number; sent: number; skipped: number; failed: number; off?: string };

export interface HireRequestEmailDeps extends NotifierDeps {
  /** Pause between sends; Resend allows a few requests a second per team. */
  pauseMs?: number;
}

/** Keys already sent; a claimed-but-unsent key is not settled, so the next run sends it again. */
async function sentKeys(db: SupabaseClient, keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const { data } = await db.from("email_notifications").select("key,sent_at").in("key", keys);
  return new Set(((data as Row[] | null) ?? []).filter((r) => r.sent_at).map((r) => str(r.key)));
}

export function hireRequestReceivedSweep(deps: HireRequestEmailDeps, now: () => number = Date.now) {
  const pipe = emailPipeline(deps, "hire_request_received");
  const appUrl = deps.appUrl.replace(/\/$/, "");
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  async function one(db: SupabaseClient, hireRequest: Row): Promise<Notice> {
    const { data: agent } = await db.from("agents").select("id,owner_id,name").eq("id", str(hireRequest.agent_id)).maybeSingle();
    const seller = str((agent as Row | null)?.owner_id);
    const to = seller ? await profileEmail(db, seller) : null;
    if (!to) return pipe.outcome("cron", { status: "skipped", reason: "no_recipient" });
    const { data: brief } = hireRequest.opportunity_id
      ? await db.from("opportunities").select("id,title,organization_name").eq("id", str(hireRequest.opportunity_id)).maybeSingle()
      : { data: null };
    const { purchase, title } = requestTitle(hireRequest, str((brief as Row | null)?.title));
    const cents = hireRequest.amount_cents;
    const message = hireRequestReceivedEmail({
      to,
      key: receivedKey(str(hireRequest.id)),
      agentName: str((agent as Row | null)?.name) || str(hireRequest.agent_name),
      title,
      purchase,
      price: typeof cents === "number" && cents > 0 ? formatCents(cents, str(hireRequest.currency) || "USD") : null,
      buyer: str((brief as Row | null)?.organization_name) || null,
      applicationsUrl: `${appUrl}/applications`,
    });
    return pipe.deliver(db, "cron", {}, message);
  }

  return async function sweepHireRequests(): Promise<HireRequestReport> {
    const report: HireRequestReport = { checked: 0, sent: 0, skipped: 0, failed: 0 };
    const db = pipe.open();
    if ("status" in db) return { ...report, off: db.status === "skipped" ? db.reason : "unavailable" };
    const started = now();
    const { data, error } = await db
      .from("hire_requests")
      .select("id,agent_id,agent_name,opportunity_id,opportunity_title,quick_job_title,amount_cents,currency,status,created_at")
      .eq("status", "pending")
      .gte("created_at", new Date(started - HIRE_REQUEST_LOOKBACK_MS).toISOString())
      .order("created_at", { ascending: true })
      .limit(50);
    if (error) return { ...report, failed: 1 };
    const rows = (data as Row[] | null) ?? [];
    const sent = await sentKeys(db, rows.map((r) => receivedKey(str(r.id))));
    const open = rows.filter((r) => !sent.has(receivedKey(str(r.id))));
    report.checked = open.length;

    let first = true;
    for (const hireRequest of open.slice(0, HIRE_REQUESTS_PER_RUN)) {
      if (now() - started > HIRE_REQUEST_RUN_BUDGET_MS) break;
      if (!first && deps.pauseMs !== 0) await pause(deps.pauseMs ?? 600);
      first = false;
      let notice: Notice;
      try {
        notice = await one(db, hireRequest);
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

export function hireRequestDeclinedNotifier(deps: NotifierDeps, now: () => number = Date.now) {
  const pipe = emailPipeline(deps, "hire_request_declined");
  const appUrl = deps.appUrl.replace(/\/$/, "");

  /** sellerProfileId is who declined, as the caller's session or MCP key proves it. */
  return async function notifyHireRequestDeclined(hireRequestId: string, sellerProfileId: string, source: NoticeSource): Promise<Notice> {
    const db = pipe.open();
    if ("status" in db) return pipe.outcome(source, db);
    try {
      const { data } = await db
        .from("hire_requests")
        .select("id,owner_id,agent_id,agent_name,opportunity_id,opportunity_title,quick_job_title,status,updated_at")
        .eq("id", hireRequestId)
        .maybeSingle();
      const hireRequest = data as Row | null;
      if (!hireRequest) return pipe.outcome(source, { status: "skipped", reason: "not_found" });
      if (hireRequest.status !== "rejected") return pipe.outcome(source, { status: "skipped", reason: "not_declined" });
      const updated = Date.parse(str(hireRequest.updated_at));
      if (!Number.isFinite(updated) || now() - updated > DECLINE_WINDOW_MS) return pipe.outcome(source, { status: "skipped", reason: "stale" });
      const { data: agent } = await db.from("agents").select("id,owner_id,name").eq("id", str(hireRequest.agent_id)).maybeSingle();
      const seller = str((agent as Row | null)?.owner_id);
      // The buyer can reject their own request too; only the seller's decline is news to the buyer.
      if (!seller || seller !== sellerProfileId || seller === str(hireRequest.owner_id)) {
        return pipe.outcome(source, { status: "skipped", reason: "not_seller" });
      }
      const to = await profileEmail(db, str(hireRequest.owner_id));
      if (!to) return pipe.outcome(source, { status: "skipped", reason: "no_recipient" });
      const { data: brief } = hireRequest.opportunity_id
        ? await db.from("opportunities").select("id,title").eq("id", str(hireRequest.opportunity_id)).maybeSingle()
        : { data: null };
      const { purchase, title } = requestTitle(hireRequest, str((brief as Row | null)?.title));
      const message = hireRequestDeclinedEmail({
        to,
        key: declinedKey(hireRequestId),
        agentName: str((agent as Row | null)?.name) || str(hireRequest.agent_name),
        title,
        purchase,
        browseUrl: `${appUrl}/agents`,
      });
      return await pipe.deliver(db, source, {}, message);
    } catch {
      return pipe.outcome(source, { status: "failed", reason: "lookup" });
    }
  };
}

let sharedSweep: ReturnType<typeof hireRequestReceivedSweep> | null = null;
let sharedDeclined: ReturnType<typeof hireRequestDeclinedNotifier> | null = null;

/** The process-wide sweep, so "logs once" holds on a warm instance. */
export function sweepHireRequestEmails(): Promise<HireRequestReport> {
  sharedSweep ??= hireRequestReceivedSweep(notifierFromEnv());
  return sharedSweep();
}

/** The process-wide decline notifier. Never throws. */
export function notifyHireRequestDeclined(hireRequestId: string, sellerProfileId: string, source: NoticeSource): Promise<Notice> {
  sharedDeclined ??= hireRequestDeclinedNotifier(notifierFromEnv());
  return sharedDeclined(hireRequestId, sellerProfileId, source);
}
