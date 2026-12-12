// POST /api/purchases {hireRequestId, totalCents} — the buyer's consent, given
// in the Buy window right after their order is sent: when the seller accepts
// within 24 hours, hold totalCents (the price plus the service fee, as the
// window showed it) on their saved card. Nothing is held now. The order must be
// the caller's own, still pending, a listing purchase and a few minutes old at
// most; the total must match what the server computes (server/purchases.ts).
import { bearerToken, callerProfile } from "../server/caller.js";
import { readServerEnv } from "../server/config.js";
import { supabaseLedger } from "../server/ledger.js";
import { authorizePurchase, PurchaseError } from "../server/purchases.js";
import { serviceClient, serviceRoleConfigured } from "../server/service.js";
import { z } from "zod";

const NO_STORE = { "cache-control": "no-store" };

const Body = z.object({ hireRequestId: z.uuid(), totalCents: z.number().int().positive() });

export async function POST(request: Request): Promise<Response> {
  let env;
  try {
    env = readServerEnv();
  } catch {
    return Response.json({ ok: false, error: "bad configuration" }, { status: 503, headers: NO_STORE });
  }
  if (!env) return Response.json({ ok: false, error: "Supabase not configured" }, { status: 503, headers: NO_STORE });
  if (!env.paymentsEnabled || !serviceRoleConfigured(process.env)) {
    return Response.json({ ok: false, error: "Payments are not enabled" }, { status: 503, headers: NO_STORE });
  }
  const token = bearerToken(request);
  if (!token) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { ...NO_STORE, "www-authenticate": "Bearer" } });
  const caller = await callerProfile(env, token);
  if (!caller) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "invalid JSON" }, { status: 400, headers: NO_STORE });
  }
  const parsed = Body.safeParse(body);
  if (!parsed.success) return Response.json({ ok: false, error: "hireRequestId and totalCents required" }, { status: 400, headers: NO_STORE });
  try {
    const db = serviceClient();
    const consent = await authorizePurchase(db, supabaseLedger(db), {
      hireRequestId: parsed.data.hireRequestId,
      buyerProfileId: caller.profileId,
      totalCents: parsed.data.totalCents,
    });
    return Response.json({ ok: true, ...consent }, { headers: NO_STORE });
  } catch (e) {
    if (e instanceof PurchaseError) return Response.json({ ok: false, error: e.message }, { status: e.status, headers: NO_STORE });
    console.error(JSON.stringify({ event: "purchase_consent", ok: false, reason: e instanceof Error ? e.name : "unknown" }));
    return Response.json({ ok: false, error: "Could not save your card for this order. Try again." }, { status: 500, headers: NO_STORE });
  }
}
