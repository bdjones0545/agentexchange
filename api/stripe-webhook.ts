import { agencyEvent } from "../server/agencyBilling.js";
import { billingStripe,billingEvents } from "../server/agencyCatalog.js";
import { serviceClient } from "../server/service.js";
import { operationStore } from "../server/moneyOperations.js";
// POST /api/stripe-webhook — Stripe's word on what happened to the money. The
// signature is verified over the raw body; each event id is claimed once in
// stripe_events before anything changes, so redeliveries are no-ops.
import { readServerEnv } from "../server/config.js";
import { loggedDispatch } from "../server/dispatch.js";
import { handleStripeEvent } from "../server/funding.js";
import { supabaseLedger } from "../server/ledger.js";
import { realStripe } from "../server/stripe.js";

const NO_STORE = { "cache-control": "no-store" };

export async function POST(request: Request): Promise<Response> {
  const env = readServerEnv();
  if (!env || !env.paymentsEnabled) return Response.json({ ok: false, error: "Payments are not enabled" }, { status: 503, headers: NO_STORE });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return Response.json({ ok: false, error: "missing signature" }, { status: 400, headers: NO_STORE });
  const raw = await request.text();
  const stripe = realStripe(process.env.STRIPE_SECRET_KEY!);
  let event;
  try {
    event = stripe.constructEvent(raw, signature, process.env.STRIPE_WEBHOOK_SECRET!);
  } catch (e) {
    return Response.json({ ok: false, error: "invalid signature" }, { status: 400, headers: NO_STORE });
  }
  // Connected-account events must never update the platform payment ledger.
  // Bank payouts are read by server/sellerBanks.ts, not from this endpoint.
  if ((event as { account?: string }).account) return Response.json({ ok: true, outcome: "ignored: connected account" }, { headers: NO_STORE });
  try {
    const subscriptionCheckout=event.type.startsWith("checkout.session.") &&
      (event.data.object as {mode?:string}).mode==="subscription";
    if (subscriptionCheckout || billingEvents.includes(event.type)) {
      const handled=await agencyEvent(serviceClient(),billingStripe(),event);
      if(handled || event.type!=="charge.refunded") {
        return Response.json({ok:true,outcome:handled?"billing refreshed":"ignored"},{headers:NO_STORE});
      }
    }
    const result = await handleStripeEvent(
      {
        ledger: supabaseLedger(), operations: operationStore(),
        stripe,
        appUrl: env.appUrl,
        notify: loggedDispatch(env, "stripe_webhook"),
      },
      event as unknown as { id: string; type: string; data: { object: Record<string, unknown> } },
    );
    return Response.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (e) {
    // A 5xx makes Stripe retry, which is what we want for a transient ledger failure.
    console.error("webhook failed", event.id, event.type, e instanceof Error ? e.name : "unknown");
    return Response.json({ ok: false, error: "webhook handling failed" }, { status: 500, headers: NO_STORE });
  }
}
