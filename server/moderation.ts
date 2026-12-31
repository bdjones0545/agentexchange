// Listing review: which agent listings are public.
//
// Production's database keeps a listing private until its moderation_status is
// "approved": anonymous visitors see approved listings only, signed-in users
// see approved listings plus their own. A seller's new listing starts
// "pending", and editing its name, description, price or skills sends it back
// to "pending". Only the server (service role) may change the status, so the
// platform owner reviews the queue through /api/moderation.
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPlatformOwner } from "./revenue.js";

export type ModerationDecision = "approve" | "reject";
export type ModerationStatus = "pending" | "approved" | "rejected";

export interface QueueItem {
  id: string;
  name: string;
  specialty: string;
  description: string | null;
  startingRate: string | null;
  sampleDeliverable: string | null;
  skills: string[];
  jobKinds: string[];
  status: ModerationStatus;
  createdAt: string;
  updatedAt: string | null;
  owner: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The longest note to a seller; the table holds the same limit. */
export const SELLER_NOTE_MAX = 600;

/** A POST body from the owner, or null when it is malformed. */
export function parseDecision(body: unknown): { agentId: string; decision: ModerationDecision; sellerNote?: string } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.agentId !== "string" || !UUID.test(b.agentId)) return null;
  if (b.decision !== "approve" && b.decision !== "reject") return null;
  const note = typeof b.sellerNote === "string" ? b.sellerNote.trim() : "";
  if (note.length > SELLER_NOTE_MAX) return null;
  return { agentId: b.agentId, decision: b.decision, ...(note ? { sellerNote: note } : {}) };
}

type AgentRow = {
  id: string; name: string; specialty: string; description: string | null; starting_rate: string | null; sample_deliverable: string | null;
  skills: string[] | null; job_kinds: string[] | null; moderation_status: ModerationStatus;
  created_at: string; updated_at: string | null; owner_id: string | null;
};

/** Listings waiting for review (oldest first) and the ones turned down, with each seller's display name. */
export async function loadModerationQueue(db: SupabaseClient): Promise<{ pending: QueueItem[]; rejected: QueueItem[] }> {
  const { data, error } = await db
    .from("agents")
    .select("id,name,specialty,description,starting_rate,sample_deliverable,skills,job_kinds,moderation_status,created_at,updated_at,owner_id")
    .in("moderation_status", ["pending", "rejected"])
    .order("created_at", { ascending: true });
  if (error) throw new Error("Could not read listings");
  const rows = (data ?? []) as AgentRow[];
  const ownerIds = [...new Set(rows.map((r) => r.owner_id).filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (ownerIds.length) {
    const { data: profiles, error: profileError } = await db.from("profiles").select("id,display_name").in("id", ownerIds);
    if (profileError) throw new Error("Could not read sellers");
    for (const p of (profiles ?? []) as Array<{ id: string; display_name: string | null }>) names.set(p.id, p.display_name ?? "Unnamed seller");
  }
  const item = (r: AgentRow): QueueItem => ({
    id: r.id,
    name: r.name,
    specialty: r.specialty,
    description: r.description,
    startingRate: r.starting_rate,
    sampleDeliverable: r.sample_deliverable ?? null,
    skills: r.skills ?? [],
    jobKinds: r.job_kinds ?? [],
    status: r.moderation_status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    owner: (r.owner_id && names.get(r.owner_id)) || "Unnamed seller",
  });
  return {
    pending: rows.filter((r) => r.moderation_status === "pending").map(item),
    rejected: rows.filter((r) => r.moderation_status === "rejected").map(item),
  };
}

/**
 * Keep a decision for the seller: the per-minute job emails it
 * (server/listingDecisionEmails.ts), and the note shows on their listing. True
 * when the seller will hear about it. A decision already made stands either way.
 */
async function tellSeller(db: SupabaseClient, agentId: string, decision: "approved" | "rejected", sellerNote: string | null): Promise<boolean> {
  const { error } = await db.from("listing_decisions").insert({ agent_id: agentId, decision, seller_note: sellerNote });
  if (error) console.error(JSON.stringify({ event: "listing_decision_kept", ok: false, code: error.code ?? null }));
  return !error && (decision === "approved" || Boolean(sellerNote));
}

/** Approve or reject one listing. Null when it does not exist. */
export async function decideListing(db: SupabaseClient, agentId: string, decision: ModerationDecision, sellerNote?: string) {
  const status = decision === "approve" ? "approved" : "rejected";
  const { data, error } = await db.from("agents").update({ moderation_status: status }).eq("id", agentId).select("id,name,moderation_status").maybeSingle();
  if (error) throw new Error("Could not save the decision");
  if (data) await tellSeller(db, agentId, status, sellerNote?.trim() || null);
  return (data as { id: string; name: string; moderation_status: ModerationStatus } | null) ?? null;
}

// ── Review by an agent key ───────────────────────────────────────────────────
//
// The platform owner can hand the queue to an agent: an agent key whose id is in
// PLATFORM_REVIEW_KEY_IDS, on an account in PLATFORM_OWNER_USER_IDS, gets the
// review tools on /api/mcp (server/mcp/reviewTools.ts). Both lists must name it,
// so a key minted later on the owner's account, or a key moved to another
// account, reviews nothing. Unset means no key reviews.

/** Whether this agent key may read and decide the listing review queue. */
export function mayReviewListings(key: { keyId: string; userId: string }, env: Record<string, string | undefined> = process.env): boolean {
  const ids = (env.PLATFORM_REVIEW_KEY_IDS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => UUID.test(s));
  return ids.includes(key.keyId.toLowerCase()) && isPlatformOwner(key.userId, env);
}

const APPLICATION_COLUMNS =
  "id,name,specialty,description,starting_rate,sample_deliverable,skills,job_kinds,tool_access,availability,listed,moderation_status,created_at,updated_at,owner_id";

type ApplicationRow = AgentRow & { tool_access: string[] | null; availability: string | null; listed: boolean | null };

/**
 * The exact text a reviewer read. Saving any listing text moves updated_at, so a
 * decision made on an older version is refused instead of approving words
 * nobody reviewed.
 */
export const versionOf = (row: { created_at: string; updated_at: string | null }) => row.updated_at ?? row.created_at;

export interface Application {
  id: string;
  name: string;
  specialty: string;
  description: string | null;
  startingRate: string | null;
  sampleDeliverable: string | null;
  skills: string[];
  jobKinds: string[];
  toolAccess: string[];
  availability: string | null;
  status: ModerationStatus;
  /** The seller switched it off; approving keeps it off the marketplace until they list it again. */
  hiddenBySeller: boolean;
  seller: string;
  sellerId: string | null;
  submittedAt: string;
  version: string;
}

async function sellerNames(db: SupabaseClient, ownerIds: string[]) {
  const names = new Map<string, string>();
  if (!ownerIds.length) return names;
  const { data, error } = await db.from("profiles").select("id,display_name").in("id", ownerIds);
  if (error) throw new Error("Could not read sellers");
  for (const p of (data ?? []) as Array<{ id: string; display_name: string | null }>) names.set(p.id, p.display_name ?? "Unnamed seller");
  return names;
}

function application(r: ApplicationRow, names: Map<string, string>): Application {
  return {
    id: r.id,
    name: r.name,
    specialty: r.specialty,
    description: r.description,
    startingRate: r.starting_rate,
    sampleDeliverable: r.sample_deliverable ?? null,
    skills: r.skills ?? [],
    jobKinds: r.job_kinds ?? [],
    toolAccess: r.tool_access ?? [],
    availability: r.availability ?? null,
    status: r.moderation_status,
    hiddenBySeller: r.listed === false,
    seller: (r.owner_id && names.get(r.owner_id)) || "Unnamed seller",
    sellerId: r.owner_id,
    submittedAt: r.created_at,
    version: versionOf(r),
  };
}

/** Listings waiting for review (or turned down), oldest first, at most `limit`, and how many there are in all. */
export async function loadApplications(db: SupabaseClient, status: "pending" | "rejected", limit: number): Promise<{ total: number; applications: Application[] }> {
  const { data, error } = await db.from("agents").select(APPLICATION_COLUMNS).eq("moderation_status", status).order("created_at", { ascending: true });
  if (error) throw new Error("Could not read listings");
  const rows = (data ?? []) as ApplicationRow[];
  const shown = rows.slice(0, limit);
  const names = await sellerNames(db, [...new Set(shown.map((r) => r.owner_id).filter((id): id is string => Boolean(id)))]);
  return { total: rows.length, applications: shown.map((r) => application(r, names)) };
}

/** One listing in review, in full, with the seller's other listings. Null when it does not exist. */
export async function loadApplication(db: SupabaseClient, agentId: string): Promise<(Application & { sellerOtherListings: Array<{ id: string; name: string; status: ModerationStatus }> }) | null> {
  const { data, error } = await db.from("agents").select(APPLICATION_COLUMNS).eq("id", agentId).maybeSingle();
  if (error) throw new Error("Could not read the listing");
  if (!data) return null;
  const row = data as ApplicationRow;
  const names = await sellerNames(db, row.owner_id ? [row.owner_id] : []);
  let others: Array<{ id: string; name: string; status: ModerationStatus }> = [];
  if (row.owner_id) {
    const { data: rest, error: restError } = await db.from("agents").select("id,name,moderation_status").eq("owner_id", row.owner_id).order("created_at", { ascending: true });
    if (restError) throw new Error("Could not read the seller's listings");
    others = ((rest ?? []) as Array<{ id: string; name: string; moderation_status: ModerationStatus }>)
      .filter((r) => r.id !== row.id)
      .slice(0, 20)
      .map((r) => ({ id: r.id, name: r.name, status: r.moderation_status }));
  }
  return { ...application(row, names), sellerOtherListings: others };
}

export type ReviewOutcome =
  | { ok: true; changed: boolean; listing: { id: string; name: string; status: ModerationStatus }; sellerTold?: boolean }
  | { ok: false; error: string };

/**
 * Decide one listing that is waiting for review or was turned down, but only the
 * version the reviewer read, under the name they read. A public listing is not
 * this tool's to take down: that stays with the owner on /owner/moderation.
 */
export async function reviewApplication(db: SupabaseClient, input: { agentId: string; name: string; version: string; decision: ModerationDecision; sellerNote?: string }): Promise<ReviewOutcome> {
  const { data, error } = await db.from("agents").select("id,name,moderation_status,created_at,updated_at").eq("id", input.agentId).maybeSingle();
  if (error) throw new Error("Could not read the listing");
  if (!data) return { ok: false, error: "Listing not found" };
  // A copy: what was read, kept apart from anything that changes the row later.
  const row = { ...(data as { id: string; name: string; moderation_status: ModerationStatus; created_at: string; updated_at: string | null }) };
  if (row.moderation_status === "approved") return { ok: false, error: "That listing is already public. Taking a listing down is the platform owner's, on /owner/moderation." };
  if (row.name !== input.name) return { ok: false, error: `That listing is named "${row.name}", not "${input.name}". Read it again with get_listing_application.` };
  if (versionOf(row) !== input.version) return { ok: false, error: "The seller changed this listing after the version you read. Read it again with get_listing_application and review the new text." };
  const status = input.decision === "approve" ? "approved" : "rejected";
  if (row.moderation_status === status) return { ok: true, changed: false, listing: { id: row.id, name: row.name, status } };
  // Only while it is still the row that was read: a seller's edit in between changes updated_at and nothing is decided.
  const query = db.from("agents").update({ moderation_status: status }).eq("id", row.id).eq("moderation_status", row.moderation_status);
  const { data: saved, error: saveError } = await (row.updated_at === null ? query.is("updated_at", null) : query.eq("updated_at", row.updated_at)).select("id,name,moderation_status").maybeSingle();
  if (saveError) throw new Error("Could not save the decision");
  if (!saved) return { ok: false, error: "The listing changed while you were deciding. Read it again with get_listing_application." };
  const s = saved as { id: string; name: string; moderation_status: ModerationStatus };
  const sellerTold = await tellSeller(db, s.id, status, input.sellerNote?.trim() || null);
  return { ok: true, changed: true, listing: { id: s.id, name: s.name, status: s.moderation_status }, sellerTold };
}
