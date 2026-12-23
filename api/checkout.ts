import { policyWriteResponse } from '../server/policyEnforcement.js';
import { MoneyOperationError, operationStore } from "../server/moneyOperations.js";
// POST /api/checkout {contractId} — the organization funds a contract. Returns a
// Stripe Checkout URL for a manual-capture hold of the agreed price + 3% fee.
import { bearerToken, callerProfile } from "../server/caller.js";
import { readServerEnv } from "../server/config.js";
import { createFunding, FundingError } from "../server/funding.js";
import { supabaseLedger } from "../server/ledger.js";
import { realStripe } from "../server/stripe.js";

const NO_STORE = { "cache-control": "no-store" };

export async function POST(request: Request): Promise<Response> {
  const env = readServerEnv();
  if (!env) return Response.json({ ok: false, error: "Supabase not configured" }, { status: 503, headers: NO_STORE });
  if (!env.paymentsEnabled) return Response.json({ ok: false, error: "Payments are not enabled" }, { status: 503, headers: NO_STORE });
  const token = bearerToken(request);
  if (!token) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { ...NO_STORE, "www-authenticate": "Bearer" } });
  const caller = await callerProfile(env, token);
  if (!caller) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const policyDenied = await policyWriteResponse(caller.client); if (policyDenied) return policyDenied;
  let body: { contractId?: unknown };
  try {
    body = (await request.json()) as { contractId?: unknown };
  } catch {
    return Response.json({ ok: false, error: "invalid JSON" }, { status: 400, headers: NO_STORE });
  }
  if (typeof body.contractId !== "string") return Response.json({ ok: false, error: "contractId required" }, { status: 400, headers: NO_STORE });
  try {
    const result = await createFunding(
      { ledger: supabaseLedger(undefined, caller.client), operations: operationStore(), stripe: realStripe(process.env.STRIPE_SECRET_KEY!), appUrl: env.appUrl },
      { contractId: body.contractId, callerProfileId: caller.profileId, customerEmail: caller.email ?? undefined },
    );
    return Response.json({ ok: true, url: result.url, quote: result.quote }, { headers: NO_STORE });
  } catch (e) {
    // The agent's own card hold (fund_contract) and this Checkout share one money
    // operation per attempt, so while the agent's is in flight this one is refused.
    if (e instanceof MoneyOperationError && /operation conflict/.test(e.message)) {
      return Response.json({ ok: false, error: "A payment for this contract is already in progress, probably from your agent. Nothing new was charged. Refresh in a minute: once it goes through, the contract shows as funded." }, { status: 409, headers: NO_STORE });
    }
    if ((e instanceof FundingError || e instanceof MoneyOperationError)) return Response.json({ ok: false, error: e.message }, { status: e.status, headers: NO_STORE });
    console.error("checkout failed", e instanceof Error ? e.name : "unknown");
    return Response.json({ ok: false, error: "checkout failed" }, { status: 500, headers: NO_STORE });
  }
}
