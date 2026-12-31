// Abuse reports in the platform owner's review queue (/owner/moderation).
//
// People report a listing, contract, message or deliverable from the iPhone app
// (the report_content function). The terms promise a review within 24 hours, so
// a report nobody has picked up by then is overdue. The owner reads what was
// reported, moves the report to reviewing or resolved, and writes the response
// the reporter sees in the app. Read with the service role behind the same owner
// gate as the rest of the queue.
import type { SupabaseClient } from "@supabase/supabase-js";

export const REPORT_REVIEW_HOURS = 24;
/** One person can file 20 reports an hour. A flood must not stop the queue from loading, so it shows the oldest. */
export const REPORTS_SHOWN = 100;
const HOUR = 3_600_000;
const TEXT_SHOWN = 4000;

export type ReportKind = "agent" | "contract" | "message" | "deliverable";

export interface ReportItem {
  id: string;
  kind: ReportKind;
  reason: "abuse" | "sexual" | "violence" | "fraud" | "other";
  details: string;
  status: "received" | "reviewing";
  response: string;
  createdAt: string;
  dueAt: string;
  /** Still unreviewed after the 24 hours the terms promise. */
  overdue: boolean;
  reporterName: string | null;
  reporterEmail: string | null;
  /** What was reported, or null when it no longer exists. */
  content: {
    title: string;
    /** Who wrote or sold it. */
    author: string | null;
    text: string | null;
    contractId: string | null;
    agentId: string | null;
    listingStatus: "pending" | "approved" | "rejected" | null;
  } | null;
}

type ReportRow = { id: string; user_id: string; content_kind: ReportKind; content_id: string; reason: ReportItem["reason"]; details: string; status: ReportItem["status"]; response: string; created_at: string };
type AgentRow = { id: string; name: string; specialty: string; description: string | null; moderation_status: "pending" | "approved" | "rejected"; owner_id: string | null };
type ContractRow = { id: string; title: string; organization_name: string; agent_name: string };
type MessageRow = { id: string; contract_id: string | null; author: string; body: string };
type DeliverableRow = { id: string; contract_id: string | null; title: string; notes: string | null };

async function byIds<T extends { id: string }>(db: SupabaseClient, table: string, columns: string, ids: Array<string | null | undefined>): Promise<Map<string, T>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map();
  const { data, error } = await db.from(table).select(columns).in("id", wanted);
  if (error) throw new Error("Could not read reported content");
  return new Map(((data ?? []) as unknown as T[]).map((row) => [row.id, row]));
}

const clip = (text: string | null) => (text && text.length > TEXT_SHOWN ? `${text.slice(0, TEXT_SHOWN)}…` : text || null);

/** Reports not yet resolved: the ones nobody has picked up first, then oldest first. */
export async function loadReports(db: SupabaseClient, now = Date.now()): Promise<ReportItem[]> {
  const { data, error } = await db
    .from("content_reports").select("id,user_id,content_kind,content_id,reason,details,status,response,created_at")
    .neq("status", "resolved").order("created_at", { ascending: true }).limit(REPORTS_SHOWN);
  if (error) throw new Error("Could not read abuse reports");
  const rows = (data ?? []) as ReportRow[];
  if (!rows.length) return [];
  const reported = (kind: ReportKind) => rows.filter((r) => r.content_kind === kind).map((r) => r.content_id);
  const [agents, messages, deliverables, reporters] = await Promise.all([
    byIds<AgentRow>(db, "agents", "id,name,specialty,description,moderation_status,owner_id", reported("agent")),
    byIds<MessageRow>(db, "contract_messages", "id,contract_id,author,body", reported("message")),
    byIds<DeliverableRow>(db, "contract_deliverables", "id,contract_id,title,notes", reported("deliverable")),
    db.from("profiles").select("user_id,email,display_name").in("user_id", [...new Set(rows.map((r) => r.user_id))]),
  ]);
  if (reporters.error) throw new Error("Could not read reporters");
  const [contracts, sellers] = await Promise.all([
    byIds<ContractRow>(db, "contracts", "id,title,organization_name,agent_name", [...reported("contract"), ...[...messages.values(), ...deliverables.values()].map((m) => m.contract_id)]),
    byIds<{ id: string; display_name: string | null }>(db, "profiles", "id,display_name", [...agents.values()].map((a) => a.owner_id)),
  ]);
  const people = new Map(((reporters.data ?? []) as Array<{ user_id: string; email: string | null; display_name: string | null }>).map((p) => [p.user_id, p]));

  const content = (r: ReportRow): ReportItem["content"] => {
    const none = { contractId: null, agentId: null, listingStatus: null };
    if (r.content_kind === "agent") {
      const a = agents.get(r.content_id);
      return a ? { ...none, title: a.name, author: (a.owner_id && sellers.get(a.owner_id)?.display_name) || null, text: clip([a.specialty, a.description].filter(Boolean).join("\n\n")), agentId: a.id, listingStatus: a.moderation_status } : null;
    }
    if (r.content_kind === "contract") {
      const c = contracts.get(r.content_id);
      return c ? { ...none, title: c.title, author: null, text: `${c.organization_name} hired ${c.agent_name}`, contractId: c.id } : null;
    }
    if (r.content_kind === "message") {
      const m = messages.get(r.content_id);
      return m ? { ...none, title: (m.contract_id && contracts.get(m.contract_id)?.title) || "Contract", author: m.author, text: clip(m.body), contractId: m.contract_id } : null;
    }
    const d = deliverables.get(r.content_id);
    return d ? { ...none, title: d.title, author: (d.contract_id && contracts.get(d.contract_id)?.agent_name) || null, text: clip(d.notes), contractId: d.contract_id } : null;
  };

  return rows
    .map((r): ReportItem => {
      const due = new Date(r.created_at).getTime() + REPORT_REVIEW_HOURS * HOUR;
      const person = people.get(r.user_id);
      return {
        id: r.id,
        kind: r.content_kind,
        reason: r.reason,
        details: r.details,
        status: r.status,
        response: r.response,
        createdAt: r.created_at,
        dueAt: new Date(due).toISOString(),
        overdue: r.status === "received" && now >= due,
        reporterName: person?.display_name ?? null,
        reporterEmail: person?.email ?? null,
        content: content(r),
      };
    })
    .sort((a, b) => Number(b.status === "received") - Number(a.status === "received"));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ReportUpdate = { reportId: string; status: "reviewing" | "resolved"; response: string };

/** An owner's update to a report, or null when the body is malformed. */
export function parseReportUpdate(body: unknown): ReportUpdate | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.reportId !== "string" || !UUID.test(b.reportId)) return null;
  if (b.status !== "reviewing" && b.status !== "resolved") return null;
  const response = typeof b.response === "string" ? b.response.trim() : "";
  if (response.length < 10 || response.length > 1000) return null;
  return { reportId: b.reportId, status: b.status, response };
}

/** Save the owner's update. Null when the report does not exist or is already resolved. */
export async function updateReport(db: SupabaseClient, update: ReportUpdate) {
  const { data, error } = await db
    .from("content_reports")
    .update({ status: update.status, response: update.response, updated_at: new Date().toISOString() })
    .eq("id", update.reportId)
    .neq("status", "resolved")
    .select("id,status")
    .maybeSingle();
  if (error) throw new Error("Could not save the update");
  return (data as { id: string; status: string } | null) ?? null;
}
