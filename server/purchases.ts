// One-step Buy (option C of the 2026-12-12 design).
//
// "Buy for $X" on a fixed-price listing used to be two visits: send a request,
// wait for the seller, come back and pay. Now the buyer finishes in one:
//
//   1. Buy. The browser sends the hire request as before, then POST
//      /api/purchases records the buyer's consent: a hold of the price plus the
//      service fee on their saved card, if the seller accepts within 24 hours.
//      authorizePurchase() checks the order and the amount the buyer was shown.
//   2. The seller accepts. afterContractAccepted() places that hold off-session
//      (placeBuyerHold, the same funding operation every hold uses, so it can
//      never double one) and emails the buyer. If the card refuses, the buyer
//      gets today's "fund the contract" email and pays through Checkout.
//   3. Backstop, every 5 minutes (api/reconcile-payments.ts): sweepPurchases()
//      places holds an acceptance call missed, and cancels orders the seller
//      left unanswered for 24 hours, telling the buyer nothing was charged.
//
// The consent lives in purchase_authorizations, written only by the service
// role. A hold is placed only for an acceptance inside the deadline, for the
// exact amount and card the buyer agreed to.
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatCents } from "../src/lib/money.js";
import { readServerEnv } from "./config.js";
import { loggedDispatch } from "./dispatch.js";
import { buyerHoldRef, CardHoldRefused, fundingAttemptKey, placeBuyerHold, type FundingDeps } from "./funding.js";
import { expiredKey, heldKey, purchaseExpiredEmail, purchaseHeldEmail } from "./hireRequestEmails.js";
import { supabaseLedger, type Ledger } from "./ledger.js";
import { failureLabel, MoneyOperationError, operationStore } from "./moneyOperations.js";
import { emailPipeline, notifierFromEnv, notifyContractAccepted, type Notice, type NoticeSource, type NotifierDeps } from "./notifications.js";
import { PLATFORM_FEE_BPS, quoteContract } from "./pricing.js";
import { serviceClient, serviceRoleConfigured } from "./service.js";
import { realStripe } from "./stripe.js";
import { profileEmail } from "./submissionReceipts.js";

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");

/** How long the seller has to accept an order that carries a card consent. */
export const PURCHASE_ACCEPT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Consent is given while ordering; an older request needs a new order. */
export const AUTHORIZE_WINDOW_MS = 60 * 60 * 1000;
/** Passing failures (network, Stripe 5xx) tried before the buyer is sent to Checkout. */
export const MAX_HOLD_ATTEMPTS = 6;
export const PURCHASE_PREFIX = "Purchase: ";

export class PurchaseError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// ── 1. Consent at Buy ───────────────────────────────────────────────────────

export type PurchaseConsent = { expiresAt: string; totalCents: number; card: { brand: string | null; last4: string | null } };

/**
 * Record the buyer's consent to a hold on their saved card for this order.
 * totalCents is what the Buy window showed; a different server total refuses,
 * so the buyer never agrees to an amount they didn't see. Safe to repeat.
 */
export async function authorizePurchase(
  db: SupabaseClient,
  ledger: Pick<Ledger, "getBillingAccount">,
  input: { hireRequestId: string; buyerProfileId: string; totalCents: number },
  now: number = Date.now(),
): Promise<PurchaseConsent> {
  const { data, error } = await db
    .from("hire_requests")
    .select("id,owner_id,agent_id,opportunity_id,amount_cents,currency,status,created_at")
    .eq("id", input.hireRequestId)
    .maybeSingle();
  if (error) throw new PurchaseError(503, "Could not read the order. Try again.");
  const hireRequest = data as Row | null;
  if (!hireRequest || hireRequest.owner_id !== input.buyerProfileId) throw new PurchaseError(404, "Order not found");
  if (hireRequest.status !== "pending") throw new PurchaseError(409, "This order is no longer waiting for the seller.");
  const created = Date.parse(str(hireRequest.created_at));
  if (!Number.isFinite(created) || now - created > AUTHORIZE_WINDOW_MS) throw new PurchaseError(409, "This order is too old for a card hold. Place a new order.");
  const { data: brief } = await db.from("opportunities").select("id,title").eq("id", str(hireRequest.opportunity_id)).maybeSingle();
  if (!str((brief as Row | null)?.title).startsWith(PURCHASE_PREFIX)) throw new PurchaseError(409, "Only a listing purchase can carry a card hold.");
  const { data: agent } = await db.from("agents").select("id,owner_id").eq("id", str(hireRequest.agent_id)).maybeSingle();
  if (!agent || (agent as Row).owner_id === input.buyerProfileId) throw new PurchaseError(409, "You can't buy your own listing.");
  const currency = str(hireRequest.currency) || "USD";
  if (currency !== "USD") throw new PurchaseError(409, "Only USD orders can be paid by card for now.");
  let totalCents: number;
  let amountCents: number;
  try {
    const quote = quoteContract(Number(hireRequest.amount_cents), PLATFORM_FEE_BPS, currency);
    totalCents = quote.totalCents;
    amountCents = quote.amountCents;
  } catch {
    throw new PurchaseError(409, "This order has no valid price.");
  }
  if (totalCents !== input.totalCents) throw new PurchaseError(409, "The total changed. Close this window and check the price again.");
  const billing = await ledger.getBillingAccount(input.buyerProfileId);
  if (!billing?.stripe_customer_id || !billing.default_payment_method_id) throw new PurchaseError(409, "Add a card first.");

  const { error: insertError } = await db.from("purchase_authorizations").insert({
    hire_request_id: input.hireRequestId,
    profile_id: input.buyerProfileId,
    payment_method_id: billing.default_payment_method_id,
    card_brand: billing.card_brand,
    card_last4: billing.card_last4,
    amount_cents: amountCents,
    total_cents: totalCents,
    currency,
    expires_at: new Date(now + PURCHASE_ACCEPT_WINDOW_MS).toISOString(),
  });
  // 23505: this order already has its consent (a retried request).
  if (insertError && insertError.code !== "23505") throw new PurchaseError(503, "Could not save your card for this order. Try again.");
  const { data: saved } = await db
    .from("purchase_authorizations")
    .select("hire_request_id,profile_id,total_cents,expires_at,card_brand,card_last4")
    .eq("hire_request_id", input.hireRequestId)
    .maybeSingle();
  const row = saved as Row | null;
  if (!row || row.profile_id !== input.buyerProfileId) throw new PurchaseError(409, "Could not save your card for this order. Try again.");
  return {
    expiresAt: str(row.expires_at),
    totalCents: Number(row.total_cents),
    card: { brand: (row.card_brand as string | null) ?? null, last4: (row.card_last4 as string | null) ?? null },
  };
}

// ── 2. The hold when the seller accepts ─────────────────────────────────────

export type PurchaseHold =
  /** The buyer's card is held; the contract is funded. */
  | { status: "held"; contractId: string; buyerProfileId: string; title: string; totalCents: number; currency: string; card: string | null }
  /** The card refused, or the saved-card path gave up: the buyer funds through Checkout. */
  | { status: "failed"; reason: string }
  /** A passing failure; the 5-minute job tries again under the same key. */
  | { status: "retry"; reason: string }
  /** No consent applies to this contract: today's flow. */
  | { status: "none"; reason: string };

export interface PurchaseDeps {
  db: SupabaseClient;
  funding: FundingDeps;
}

export function cardLabel(brand: unknown, last4: unknown): string | null {
  if (typeof last4 !== "string" || !/^\d{4}$/.test(last4)) return null;
  const name = typeof brand === "string" && brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : "Card";
  return `${name === "Amex" ? "American Express" : name} ending ${last4}`;
}

export async function placePurchaseHold(deps: PurchaseDeps, contractId: string, now: number = Date.now()): Promise<PurchaseHold> {
  const { db, funding } = deps;
  const { data: c } = await db
    .from("contracts")
    .select("id,source_type,source_id,organization_id,title,amount_cents,currency,payment_status,status,platform_fee_bps,created_at")
    .eq("id", contractId)
    .maybeSingle();
  const contract = c as Row | null;
  if (!contract || contract.source_type !== "hire-request" || !contract.source_id) return { status: "none", reason: "not_a_purchase" };
  const { data: a, error } = await db.from("purchase_authorizations").select("*").eq("hire_request_id", str(contract.source_id)).maybeSingle();
  // An error here is most likely the table not being migrated yet: today's flow.
  if (error) return { status: "none", reason: "lookup" };
  const consent = a as Row | null;
  if (!consent) return { status: "none", reason: "no_consent" };
  const card = cardLabel(consent.card_brand, consent.card_last4);
  if (consent.status === "held") {
    return { status: "held", contractId, buyerProfileId: str(consent.profile_id), title: str(contract.title), totalCents: Number(consent.total_cents), currency: str(consent.currency) || "USD", card };
  }
  if (consent.status === "hold_failed") return { status: "failed", reason: str(consent.failure) || "hold_failed" };
  if (consent.status !== "awaiting_seller") return { status: "none", reason: str(consent.status) };

  const stamp = new Date(now).toISOString();
  const settle = (patch: Row) =>
    db
      .from("purchase_authorizations")
      .update({ ...patch, contract_id: contractId, updated_at: stamp })
      .eq("hire_request_id", str(consent.hire_request_id))
      .eq("status", "awaiting_seller");
  const stop = async (status: "skipped" | "hold_failed", reason: string): Promise<PurchaseHold> => {
    await settle({ status, failure: reason });
    return status === "skipped" ? { status: "none", reason } : { status: "failed", reason };
  };

  // The consent covers an acceptance inside the deadline. Acceptance and the
  // contract are one transaction, so the contract's creation time is when the
  // seller accepted.
  const accepted = Date.parse(str(contract.created_at));
  if (!Number.isFinite(accepted) || accepted > Date.parse(str(consent.expires_at))) return stop("skipped", "accepted_after_deadline");
  if (contract.status === "Cancelled") return stop("skipped", "contract_cancelled");
  if (contract.payment_status !== "unfunded") return stop("skipped", "already_funded");
  let totalCents: number;
  let currency: string;
  try {
    const quote = quoteContract(Number(contract.amount_cents), Number(contract.platform_fee_bps), str(contract.currency) || "USD");
    totalCents = quote.totalCents;
    currency = quote.currency;
  } catch {
    return stop("hold_failed", "no_price");
  }
  if (contract.amount_cents !== consent.amount_cents || totalCents !== consent.total_cents || currency !== consent.currency) return stop("hold_failed", "amount_mismatch");
  const buyer = await funding.ledger.organizationOwner(str(contract.organization_id));
  if (!buyer || buyer !== consent.profile_id) return stop("hold_failed", "buyer_mismatch");
  const billing = await funding.ledger.getBillingAccount(buyer);
  if (!billing?.stripe_customer_id) return stop("hold_failed", "no_customer");

  const attempts = Number(consent.attempts ?? 0) + 1;
  await settle({ attempts });
  try {
    const hold = await placeBuyerHold(funding, { contractId, buyerProfileId: buyer, paymentMethodId: str(consent.payment_method_id), hireRequestId: str(consent.hire_request_id) });
    await settle({ status: "held", payment_intent_id: hold.paymentIntentId, failure: null });
    return { status: "held", contractId, buyerProfileId: buyer, title: str(contract.title), totalCents, currency, card };
  } catch (error) {
    if (error instanceof CardHoldRefused) return stop("hold_failed", error.reason);
    const reason = failureLabel(error);
    const blocked = error instanceof MoneyOperationError ? error.message : "";
    if (attempts < MAX_HOLD_ATTEMPTS || /in progress/.test(blocked)) {
      await settle({ failure: reason });
      return { status: "retry", reason };
    }
    // The buyer is already paying another way: Checkout, or a connected assistant.
    // A failed row here would end that attempt and let the order be paid twice.
    if (/operation conflict/.test(blocked)) return stop("hold_failed", reason);
    // Give up on the saved card. A failed payment row ends this funding attempt,
    // so the buyer's own Checkout opens a fresh one instead of colliding with it.
    const key = await fundingAttemptKey(funding.ledger, contractId);
    await funding.ledger
      .recordPayment({
        contractId, providerRef: buyerHoldRef(key), kind: "charge", amountCents: totalCents, currency, status: "failed",
        metadata: { offSession: true, purchase: str(consent.hire_request_id), refused: "gave_up" }, authorizedBy: "human",
      })
      .catch(() => undefined);
    return stop("hold_failed", reason);
  }
}

// ── After any acceptance: hold, then the right email ────────────────────────

export interface AcceptanceDeps {
  /** Null when payments or the service role are not configured. */
  purchases: () => PurchaseDeps | null;
  notifier: NotifierDeps;
  /** The existing "the seller accepted, fund the contract" email. */
  acceptedEmail: (contractId: string, source: NoticeSource) => Promise<Notice>;
  now?: () => number;
}

export type Acceptance = { hold: PurchaseHold["status"]; email: Notice };

/**
 * Call after every seller acceptance (web, MCP, the 5-minute job). An order
 * with the buyer's consent gets its hold and a "your card is held" email; any
 * other contract, or an order whose card refused, gets the funding email.
 * Never throws.
 */
export function acceptanceHandler(deps: AcceptanceDeps) {
  const pipe = emailPipeline(deps.notifier, "purchase_held");
  const appUrl = deps.notifier.appUrl.replace(/\/$/, "");
  const log = deps.notifier.log ?? ((line: string) => console.log(line));
  return async function afterContractAccepted(contractId: string, source: NoticeSource): Promise<Acceptance> {
    const purchase = deps.purchases();
    let hold: PurchaseHold;
    try {
      hold = purchase ? await placePurchaseHold(purchase, contractId, (deps.now ?? Date.now)()) : { status: "none", reason: "payments_off" };
    } catch {
      hold = { status: "retry", reason: "runner" };
    }
    if (hold.status !== "none") log(JSON.stringify({ event: "purchase_hold", source, status: hold.status, ...(hold.status === "held" ? {} : { reason: hold.reason }) }));
    if (hold.status === "retry") return { hold: hold.status, email: { status: "skipped", reason: "hold_pending" } };
    if (hold.status !== "held") return { hold: hold.status, email: await deps.acceptedEmail(contractId, source) };
    const db = pipe.open();
    if ("status" in db) return { hold: hold.status, email: pipe.outcome(source, db) };
    try {
      const to = await profileEmail(db, hold.buyerProfileId);
      if (!to) return { hold: hold.status, email: pipe.outcome(source, { status: "skipped", reason: "no_recipient" }) };
      const message = purchaseHeldEmail({
        to,
        key: heldKey(contractId),
        title: hold.title,
        total: formatCents(hold.totalCents, hold.currency),
        card: hold.card,
        contractUrl: `${appUrl}/contracts/${contractId}`,
      });
      return { hold: hold.status, email: await pipe.deliver(db, source, { contract_id: contractId }, message) };
    } catch {
      return { hold: hold.status, email: pipe.outcome(source, { status: "failed", reason: "lookup" }) };
    }
  };
}

// ── 3. The 5-minute backstop: missed holds and unanswered orders ────────────

export type PurchaseSweepReport = { checked: number; held: number; failed: number; retry: number; expired: number; declined: number };

export interface SweepDeps {
  db: SupabaseClient;
  afterContractAccepted: (contractId: string, source: NoticeSource) => Promise<Acceptance>;
  notifier: NotifierDeps;
}

export function purchaseSweep(deps: SweepDeps, now: () => number = Date.now) {
  const expiredPipe = emailPipeline(deps.notifier, "purchase_expired");
  const appUrl = deps.notifier.appUrl.replace(/\/$/, "");

  async function tellBuyer(consent: Row, title: string): Promise<void> {
    const db = expiredPipe.open();
    if ("status" in db) return;
    const to = await profileEmail(db, str(consent.profile_id));
    if (!to) {
      expiredPipe.outcome("cron", { status: "skipped", reason: "no_recipient" });
      return;
    }
    const message = purchaseExpiredEmail({ to, key: expiredKey(str(consent.hire_request_id)), title, browseUrl: `${appUrl}/agents` });
    await expiredPipe.deliver(db, "cron", {}, message);
  }

  return async function sweepPurchases(): Promise<PurchaseSweepReport> {
    const report: PurchaseSweepReport = { checked: 0, held: 0, failed: 0, retry: 0, expired: 0, declined: 0 };
    const { db } = deps;
    const { data, error } = await db
      .from("purchase_authorizations")
      .select("hire_request_id,profile_id,expires_at,status")
      .eq("status", "awaiting_seller")
      .order("expires_at", { ascending: true })
      .limit(50);
    // Before the migration the table is missing: nothing to do.
    if (error) return report;
    const consents = (data as Row[] | null) ?? [];
    if (consents.length === 0) return report;
    const { data: requests } = await db
      .from("hire_requests")
      .select("id,status,agent_name,quick_job_title,opportunity_title")
      .in("id", consents.map((c) => str(c.hire_request_id)));
    const byId = new Map(((requests as Row[] | null) ?? []).map((r) => [str(r.id), r]));
    const stamp = () => new Date(now()).toISOString();

    for (const consent of consents) {
      const id = str(consent.hire_request_id);
      const hireRequest = byId.get(id);
      if (!hireRequest) continue;
      report.checked += 1;
      try {
        if (hireRequest.status === "accepted") {
          const { data: contract } = await db.from("contracts").select("id").eq("source_type", "hire-request").eq("source_id", id).maybeSingle();
          const contractId = str((contract as Row | null)?.id);
          if (!contractId) continue;
          const outcome = await deps.afterContractAccepted(contractId, "cron");
          if (outcome.hold === "held") report.held += 1;
          else if (outcome.hold === "failed") report.failed += 1;
          else if (outcome.hold === "retry") report.retry += 1;
        } else if (hireRequest.status === "rejected") {
          // The seller (or the buyer) said no; the decline path already told the buyer.
          await db.from("purchase_authorizations").update({ status: "declined", updated_at: stamp() }).eq("hire_request_id", id).eq("status", "awaiting_seller");
          report.declined += 1;
        } else if (hireRequest.status === "pending" && Date.parse(str(consent.expires_at)) <= now()) {
          // Only a still-pending request is cancelled; one the seller accepted a
          // moment ago keeps its acceptance and gets its hold on the next run.
          const { data: cancelled } = await db
            .from("hire_requests")
            .update({ status: "rejected", updated_at: stamp() })
            .eq("id", id)
            .eq("status", "pending")
            .select("id")
            .maybeSingle();
          if (!cancelled) continue;
          await db.from("purchase_authorizations").update({ status: "expired", updated_at: stamp() }).eq("hire_request_id", id).eq("status", "awaiting_seller");
          report.expired += 1;
          const listing = str(hireRequest.opportunity_title).startsWith(PURCHASE_PREFIX)
            ? str(hireRequest.opportunity_title).slice(PURCHASE_PREFIX.length)
            : str(hireRequest.quick_job_title) || str(hireRequest.agent_name);
          await tellBuyer(consent, listing);
        }
      } catch {
        report.failed += 1;
      }
    }
    return report;
  };
}

// ── Process-wide instances ──────────────────────────────────────────────────

function purchaseDepsFromEnv(): PurchaseDeps | null {
  let env: ReturnType<typeof readServerEnv>;
  try {
    env = readServerEnv();
  } catch {
    return null;
  }
  if (!env?.paymentsEnabled || !serviceRoleConfigured(process.env)) return null;
  const db = serviceClient();
  return {
    db,
    funding: {
      ledger: supabaseLedger(db),
      operations: operationStore(db),
      stripe: realStripe(process.env.STRIPE_SECRET_KEY!),
      appUrl: env.appUrl,
      notify: loggedDispatch(env, "purchase"),
    },
  };
}

let sharedAcceptance: ReturnType<typeof acceptanceHandler> | null = null;

/** After a seller accepts, on any path. Never throws. */
export function afterContractAccepted(contractId: string, source: NoticeSource): Promise<Acceptance> {
  sharedAcceptance ??= acceptanceHandler({ purchases: purchaseDepsFromEnv, notifier: notifierFromEnv(), acceptedEmail: notifyContractAccepted });
  return sharedAcceptance(contractId, source);
}

/** The 5-minute backstop, for api/reconcile-payments.ts. */
export async function sweepPurchasesFromEnv(): Promise<PurchaseSweepReport | null> {
  if (!serviceRoleConfigured(process.env)) return null;
  return purchaseSweep({ db: serviceClient(), afterContractAccepted, notifier: notifierFromEnv() })();
}
