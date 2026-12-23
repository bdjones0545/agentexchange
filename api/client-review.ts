import { mayPublish } from "../server/agencyBilling.js";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { bearerToken, callerProfile } from "../server/caller.js";
import { readServerEnv } from "../server/config.js";
import { serviceClient } from "../server/service.js";
import { sharedReport, type Portal, type SharedReport } from "../src/lib/sharedReport.js";

const secret = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.number().int().positive().max(2147483646);
const selection = {
  guest: secret, owner: secret, organizationId: z.uuid(),
  deliveryIds: z.array(z.uuid()).min(1).max(100),
  report: z.custom<SharedReport>(value => !!value && typeof value === "object"),
};
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("view"), guest: secret }),
  z.object({ action: z.literal("reply"), guest: secret, version,
    decision: z.enum(["approved", "changes"]), note: z.string().max(2000) }),
  z.object({ action: z.literal("create"), ...selection, days: z.literal([1, 7, 30]) }),
  z.object({ action: z.literal("update"), ...selection, version }),
  z.object({ action: z.literal("revoke"), guest: secret, owner: secret }),
]);

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const columns = "report,expires_at,published,version,reply";
const respond = (status: number, body: unknown = {}) => Response.json(body, {
  status, headers: { "cache-control": "private, no-store", "referrer-policy": "no-referrer" },
});

type Caller = NonNullable<Awaited<ReturnType<typeof callerProfile>>>;
type Publication = Extract<z.infer<typeof command>, { action: "create" | "update" }>;

// Use the buyer's session for every marketplace read. A link stores only the selected snapshot.
async function verifiedReport(caller: Caller, input: Publication) {
  let report: SharedReport;
  try { report = sharedReport(input.report); } catch { return null; }
  const { deliveryIds, organizationId } = input;
  if (new Set(deliveryIds).size !== deliveryIds.length || report.items.length !== deliveryIds.length) return null;
  const org = await caller.client.from("organizations").select("id")
    .eq("id", organizationId).eq("owner_id", caller.profileId).maybeSingle();
  if (org.error) throw org.error;
  if (!org.data) return null;
  const deliveries = await caller.client.from("contract_deliverables")
    .select("id,contract_id,title,notes,approved_at,submitted_at,created_at")
    .in("id", deliveryIds).eq("status", "approved");
  if (deliveries.error) throw deliveries.error;
  if (deliveries.data.length !== deliveryIds.length) return null;
  const ids = [...new Set(deliveries.data.map(row => row.contract_id))];
  const [orders, disputes] = await Promise.all([
    caller.client.from("contracts").select("id,title,organization_name,payment_status")
      .in("id", ids).eq("organization_id", organizationId).eq("status", "Completed"),
    caller.client.from("disputes").select("contract_id").in("contract_id", ids).neq("status", "Resolved").limit(1),
  ]);
  if (orders.error || disputes.error) throw new Error("Report data unavailable");
  if (disputes.data.length || orders.data.length !== ids.length) return null;
  const valid = report.items.every((item, i) => {
    const row = deliveries.data.find(d => d.id === deliveryIds[i]);
    const order = orders.data.find(o => o.id === row?.contract_id);
    return row && order && order.payment_status !== "refunded" &&
      report.client === order.organization_name.trim() && item.title === (row.title || order.title).trim() &&
      item.text === row.notes && item.date === (row.approved_at || row.submitted_at || row.created_at);
  });
  return valid ? report : null;
}

type Snapshot = Omit<Portal, "expires"> & { expires_at: number };
function snapshot(result: { data: Snapshot | null; error: unknown }, missing: number) {
  if (result.error) return respond(503);
  if (!result.data) return respond(missing);
  const { report, expires_at: expires, version, reply, published } = result.data;
  if (expires <= Date.now()) return respond(404);
  return respond(200, { report: sharedReport(report), expires, version, reply, published });
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return respond(400);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 2 * 1024 * 1024) return respond(413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return respond(400); }
  const parsed = command.safeParse(body);
  if (!parsed.success) return respond(400);
  const input = parsed.data;
  const hash = digest(input.guest);
  // Only the hash is sent to PostgREST. Review credentials never enter request URLs or logs.
  const links = () => serviceClient().from("client_report_links");
  try {
    if (input.action === "view") {
      return snapshot(await links().select(columns).eq("link_hash", hash)
        .gt("expires_at", Date.now()).maybeSingle(), 404);
    }
    if (input.action === "reply") {
      const note = input.note.trim();
      if (input.decision === "changes" && !note) return respond(400);
      const reply = { version: input.version, decision: input.decision, note, at: Date.now() };
      const result = await links().update({ reply }).eq("link_hash", hash)
        .gt("expires_at", reply.at).eq("version", input.version).is("reply", null).select(columns).maybeSingle();
      return snapshot(result, 409);
    }

    const token = bearerToken(request);
    if (!token) return respond(401);
    if (digest(input.owner) !== input.guest) return respond(404);
    const env = readServerEnv();
    if (!env) return respond(503);
    const caller = await callerProfile(env, token);
    if (!caller) return respond(401);
    if (input.action === "revoke") {
      const removed = await links().delete().eq("link_hash", hash).eq("owner_id", caller.profileId)
        .select("version").maybeSingle();
      return respond(removed.error ? 503 : removed.data ? 200 : 404);
    }
    const report = await verifiedReport(caller, input);
    if (!report) return respond(400);
    const published = Date.now();
    if (input.action === "create") {
      if (!await mayPublish(serviceClient(),caller.profileId)) return respond(403);
      const result = await links().insert({
        link_hash: hash, owner_id: caller.profileId, organization_id: input.organizationId,
        report, published, expires_at: published + input.days * 86400000,
      }).select(columns).maybeSingle();
      return snapshot(result, 409);
    }
    const result = await links().update({ report, published, version: input.version + 1, reply: null })
      .eq("link_hash", hash).eq("owner_id", caller.profileId).eq("organization_id", input.organizationId)
      .eq("version", input.version).gt("expires_at", published).select(columns).maybeSingle();
    return snapshot(result, 409);
  } catch {
    return respond(503);
  }
}

// The deadline is enforced on every read and write, independent of this daily cleanup.
export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  const token = bearerToken(request);
  if (!expected || !token || !timingSafeEqual(Buffer.from(digest(expected)), Buffer.from(digest(token)))) return respond(401);
  try {
    const { error } = await serviceClient().from("client_report_links").delete().lte("expires_at", Date.now());
    return respond(error ? 503 : 200);
  } catch { return respond(503); }
}
