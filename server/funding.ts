import {selectAgentPaymentMethod} from './agentCards.js';
// Fund on hire, hold, release on approval.
//
// Three operations, each pure over a Ledger and a StripeGateway so they can be
// proven without the network:
//   createFunding  — the organization asks to fund a contract; a Checkout
//                    session with a manual-capture PaymentIntent is created and
//                    a pending payment recorded.
//   handleStripeEvent — the webhook: the ONLY path that moves payment_status
//                    forward on Stripe's word, idempotent per event id.
//   releaseFunds   — the organization releases (captures) after approving all
//                    deliverables, or cancels an uncaptured hold.
import { MoneyOperationError, runMoneyOperation, type OperationStore } from "./moneyOperations.js";
import type { Ledger, PaymentStatus } from "./ledger.js";
import { quoteContract, type Quote } from "./pricing.js";
import type { StripeGateway } from "./stripe.js";

export interface FundingDeps {
  ledger: Ledger;
  operations: OperationStore;
  stripe: StripeGateway;
  appUrl: string;
  /** Tell the worker something happened (identifiers only). Best-effort. */
  notify?: (event: { event: "contract_funded" | "deliverable_decision"; contractId: string }) => Promise<unknown>;
}

/** Why a buyer can't take the money back once work is in. The web page and agent tools show it as is. */
export const HOLD_KEPT_AFTER_DELIVERY = "Work has been delivered, so this hold can't be cancelled. Approve the work, send it back or open a dispute. You aren't charged while work is sent back or in dispute.";

export class FundingError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

async function requireOrgSide(ledger: Ledger, contractId: string, callerProfileId: string) {
  const contract = await ledger.getContract(contractId);
  if (!contract) throw new FundingError(404, "contract not found");
  const owner = await ledger.organizationOwner(contract.organization_id);
  if (!owner || owner !== callerProfileId) throw new FundingError(403, "only the organization side may do this");
  return contract;
}

async function createFundingCore(
  deps: FundingDeps,
  input: { contractId: string; callerProfileId: string; customerEmail?: string },
  attemptKey: string,
): Promise<{ url: string; quote: Quote; sessionId: string }> {
  const contract = await requireOrgSide(deps.ledger, input.contractId, input.callerProfileId);
  if (contract.payment_status !== "unfunded") throw new FundingError(409, `contract is already ${contract.payment_status}`);
  if (contract.status === "Cancelled") throw new FundingError(409, "contract was cancelled and can't be funded");
  if (!contract.amount_cents) throw new FundingError(409, "contract has no agreed price");
  let quote: Quote;
  try {
    quote = quoteContract(contract.amount_cents, contract.platform_fee_bps, contract.currency);
  } catch (e) {
    throw new FundingError(409, e instanceof Error ? e.message : "invalid price");
  }
  const session = await deps.stripe.createCheckoutSession({
    // The attempt's key, so a new attempt after an ended one gets a new session
    // instead of Stripe replaying the old, expired one.
    idempotencyKey: attemptKey,
    contractId: contract.id,
    title: contract.title,
    currency: quote.currency,
    amountCents: quote.amountCents,
    buyerFeeCents: quote.buyerFeeCents,
    successUrl: `${deps.appUrl}/contracts/${contract.id}?funding=complete`,
    cancelUrl: `${deps.appUrl}/contracts/${contract.id}?funding=cancelled`,
    customerEmail: input.customerEmail,
  });
  if (!session.url) throw new FundingError(502, "Stripe returned no checkout URL");
  await deps.ledger.recordPayment({
    contractId: contract.id,
    providerRef: session.id,
    kind: "charge",
    amountCents: quote.totalCents,
    currency: quote.currency,
    status: "pending",
    metadata: { quote, checkoutSessionId: session.id },
    authorizedBy: "human",
  });
  return { url: session.url, quote, sessionId: session.id };
}

// ── Saved card: the human step (once) and the agent step (many) ─────────────

/**
 * Where a card setup started from a listing's Buy window returns: that listing,
 * with the Buy window reopened. Only a listing path qualifies, so the setup can
 * never send the buyer off-site.
 */
export const LISTING_RETURN_PATH = /^\/agents\/[0-9a-f-]{36}$/i;

/** A Stripe-hosted page where the operator saves a card to their Customer. */
export async function createCardSetup(deps: FundingDeps, input: { profileId: string; email?: string; agentKeyId?:string; setupToken?:string; returnPath?: string }): Promise<{ url: string }> {
  if (input.returnPath !== undefined && (input.agentKeyId || !LISTING_RETURN_PATH.test(input.returnPath))) throw new FundingError(400, "invalid return path");
  let account = await deps.ledger.getBillingAccount(input.profileId);
  if (!account?.stripe_customer_id) {
    const customer = await deps.stripe.createCustomer({ email: input.email, profileId: input.profileId });
    await deps.ledger.upsertBillingAccount(input.profileId, { stripe_customer_id: customer.id });
    account = await deps.ledger.getBillingAccount(input.profileId);
  }
  const session = await deps.stripe.createSetupSession({
    customerId: account!.stripe_customer_id!,
    profileId: input.profileId,
    agentKeyId:input.agentKeyId, setupToken:input.setupToken,
    successUrl: input.returnPath ? `${deps.appUrl}${input.returnPath}?buy=1&card=saved` : `${deps.appUrl}/account?card=saved${input.agentKeyId ? `&agentSetup=${encodeURIComponent(input.agentKeyId)}` : ""}`,
    cancelUrl: input.returnPath ? `${deps.appUrl}${input.returnPath}?buy=1&card=cancelled` : `${deps.appUrl}/account?card=cancelled${input.agentKeyId ? `&agentSetup=${encodeURIComponent(input.agentKeyId)}` : ""}`,
  });
  if (!session.url) throw new FundingError(502, "Stripe returned no setup URL");
  return { url: session.url };
}

/**
 * An agent funds a contract with the operator's saved card: a manual-capture
 * hold placed off-session, within the operator's rolling 24-hour cap. Same
 * ledger effect as a completed Checkout, authorized_by = 'agent'.
 */
async function fundWithSavedCardCore(
  deps: FundingDeps,
  input: { contractId: string; callerProfileId: string; selectedPaymentMethod?:string },
  attemptKey: string,
): Promise<{ paymentStatus: PaymentStatus; quote: Quote; paymentIntentId: string }> {
  const contract = await requireOrgSide(deps.ledger, input.contractId, input.callerProfileId);
  if (contract.payment_status === 'authorized' || contract.payment_status === 'captured') {
    const id = await deps.ledger.authorizedPaymentRef(contract.id);
    if (!id) throw new FundingError(409, 'Payment requires reconciliation');
    return {paymentStatus:contract.payment_status,quote:quoteContract(contract.amount_cents ?? 0,contract.platform_fee_bps,contract.currency),paymentIntentId:id};
  }
  if (contract.payment_status !== "unfunded") throw new FundingError(409, `contract is already ${contract.payment_status}`);
  if (contract.status === "Cancelled") throw new FundingError(409, "contract was cancelled and can't be funded");
  if (!contract.amount_cents) throw new FundingError(409, "contract has no agreed price");
  const account = await deps.ledger.getBillingAccount(input.callerProfileId);
  if (!account?.stripe_customer_id || !(input.selectedPaymentMethod ?? account.default_payment_method_id)) {
    throw new FundingError(409, "no saved card: the operator must add one at /account before agents can fund contracts");
  }
  let quote: Quote;
  try {
    quote = quoteContract(contract.amount_cents, contract.platform_fee_bps, contract.currency);
  } catch (e) {
    throw new FundingError(409, e instanceof Error ? e.message : "invalid price");
  }
  const hold = await deps.stripe.createOffSessionHold({
    // The attempt's key: after a cancelled or lapsed hold, Stripe must place a new
    // hold rather than replay the cancelled PaymentIntent for 24 hours.
    idempotencyKey: attemptKey,
    contractId: contract.id,
    customerId: account.stripe_customer_id,
    paymentMethodId: input.selectedPaymentMethod ?? account.default_payment_method_id!,
    currency: quote.currency,
    amountCents: quote.totalCents,
    description: `AgentExchange contract ${contract.title}`,
  });
  if (hold.status !== "requires_capture") throw new FundingError(409, `card hold returned ${hold.status}; payment requires operator reconciliation before another funding attempt`);
  const snapshot = await deps.stripe.retrievePaymentIntent(hold.id);
  if (snapshot.status !== 'requires_capture' || snapshot.contractId !== contract.id || snapshot.amount !== quote.totalCents || snapshot.currency !== quote.currency) throw new FundingError(409, 'Payment does not match this contract');
  await deps.ledger.recordPayment({
    contractId: contract.id,
    providerRef: hold.id,
    kind: "charge",
    amountCents: quote.totalCents,
    currency: quote.currency,
    status: "authorized",
    metadata: { quote, offSession: true, captureBefore: snapshot.captureBefore },
    authorizedBy: "agent",
  });
  await deps.ledger.setPaymentStatus(contract.id, "authorized");
  try {
    await deps.notify?.({ event: "contract_funded", contractId: contract.id });
  } catch {
    // best-effort
  }
  return { paymentStatus: "authorized", quote, paymentIntentId: hold.id };
}

/**
 * A paid Checkout session becomes the contract's hold. The webhook calls this,
 * and so does reconcile for a session whose completion webhook never arrived,
 * so it is safe to run more than once for one session.
 */
export async function applyCheckoutCompletion(deps: FundingDeps, input: { sessionId: string; paymentIntentId: string; contractId: string }): Promise<string> {
  const { sessionId, paymentIntentId, contractId } = input;
  const contract = await deps.ledger.getContract(contractId);
  if (!contract) return "ignored: contract not found";
  const snapshot = await deps.stripe.retrievePaymentIntent(paymentIntentId);
  const quote = quoteContract(contract.amount_cents ?? 0, contract.platform_fee_bps, contract.currency);
  if (snapshot.contractId !== contract.id || snapshot.amount !== quote.totalCents || snapshot.currency !== quote.currency) throw new FundingError(409, 'Checkout payment does not match contract');
  // The pending row is keyed by the session until it becomes the hold, then by the PaymentIntent.
  const bySession = await deps.ledger.findPaymentByRef(sessionId);
  const prior = bySession ?? await deps.ledger.findPaymentByRef(paymentIntentId);
  if (!prior || prior.contract_id !== contract.id) throw new FundingError(409,'Checkout ledger is not ready; retry event');
  const ref = bySession ? sessionId : paymentIntentId;
  if (snapshot.status === 'canceled') {
    await deps.ledger.updatePayment(ref,{status:'failed'});
    await deps.ledger.setPaymentStatus(contractId,'unfunded');
    return 'hold released';
  }
  if (!['requires_capture','succeeded'].includes(snapshot.status)) throw new FundingError(409, `Checkout is not authorized: ${snapshot.status}`);
  if (contract.status === "Cancelled") {
    // The contract was cancelled while its Checkout page was open. Session
    // creation refuses a cancelled contract, but completion is the only check
    // that runs after the buyer pays, so the hold is released here.
    if (snapshot.status === "succeeded") throw new FundingError(409, "Captured Checkout payment on a cancelled contract needs review");
    await deps.stripe.cancelPaymentIntent(paymentIntentId);
    await deps.ledger.updatePayment(ref, { status: "failed", providerRef: paymentIntentId, metadata: { checkoutSessionId: sessionId, releasedBecause: "contract cancelled" } });
    return "hold released: contract cancelled";
  }
  // The session's pending payment becomes the authorized hold, keyed by the PaymentIntent.
  await deps.ledger.updatePayment(ref, { status: snapshot.status === "succeeded" ? "captured" : "authorized", providerRef: paymentIntentId, metadata: { checkoutSessionId: sessionId, captureBefore: snapshot.captureBefore } });
  const newlyFunded = contract.payment_status === "unfunded";
  if (newlyFunded) {
    await deps.ledger.setPaymentStatus(contractId, snapshot.status === "succeeded" ? "captured" : "authorized");
  }
  if (snapshot.status === "succeeded") await ensurePayout(deps,contract,paymentIntentId);
  // Tell the worker once: a second run for the same session finds the contract already funded.
  if (newlyFunded) {
    try {
      await deps.notify?.({ event: "contract_funded", contractId });
    } catch {
      // best-effort
    }
  }
  return "authorized";
}

type StripeLikeEvent = {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
};

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A contract id carried by an event, or null. The Stripe account is shared
 * with TrainChat, whose Checkout sessions can carry their own
 * client_reference_id; anything that is not a UUID cannot be one of ours.
 */
function contractIdFrom(v: unknown): string | null {
  const s = str(v);
  return s && UUID.test(s) ? s : null;
}

/** Apply one Stripe event. Returns what happened, for the response body and the log. */
async function handleStripeEventCore(deps: FundingDeps, event: StripeLikeEvent): Promise<{ outcome: string; contractId?: string }> {
  const obj = event.data.object;
  const metadata = (obj.metadata ?? {}) as Record<string, unknown>;
  const contractIdHint = contractIdFrom(metadata.contractId) ?? contractIdFrom(obj.client_reference_id);
  await deps.ledger.claimEvent(event.id, event.type, contractIdHint);

  const finish = async (outcome: string, contractId?: string) => {
    await deps.ledger.finishEvent(event.id, outcome);
    return { outcome, contractId };
  };

  switch (event.type) {
    case "checkout.session.completed": {
      if (str(obj.mode) === "setup") {
        // The operator saved a card. Record the payment method for their agents.
        const profileId = str(metadata.profileId);
        if (metadata.purpose !== 'agent_card' || !profileId) return finish('ignored: unrelated setup');
        const billing = await deps.ledger.getBillingAccount(profileId);
        if (!billing || billing.stripe_customer_id !== str(obj.customer)) throw new FundingError(409, 'Setup customer does not match billing account');
        const setupIntent = obj.setup_intent as unknown;
        const paymentMethodId =
          typeof setupIntent === "string"
            ? await deps.stripe.retrieveSetupIntentPaymentMethod(setupIntent)
            : typeof setupIntent === "object" && setupIntent !== null
              ? str((setupIntent as Record<string, unknown>).payment_method)
              : null;
        if (!profileId) return finish("ignored: setup without profile");
        if (!paymentMethodId) return finish("ignored: setup without payment method", profileId);
        const pm = await deps.stripe.retrievePaymentMethod(paymentMethodId);
        if(metadata.agentKeyId) {
          if(!metadata.setupToken || !deps.ledger.saveAgentCard) throw new FundingError(409,'Agent card setup metadata is incomplete');
          const saved=await deps.ledger.saveAgentCard(profileId,str(metadata.agentKeyId)!,str(metadata.setupToken)!,pm);
          return finish(saved ? 'agent card saved' : 'ignored: superseded or revoked agent card setup');
        }
        await deps.ledger.upsertBillingAccount(profileId, {
          default_payment_method_id: pm.id,
          card_brand: pm.brand,
          card_last4: pm.last4,
          card_exp_month: pm.expMonth,
          card_exp_year: pm.expYear,
        });
        return finish("card saved");
      }
      const sessionId = str(obj.id);
      const paymentIntentId = str(obj.payment_intent);
      const contractId = contractIdHint;
      if (!sessionId || !paymentIntentId || !contractId) return finish("ignored: missing ids");
      return finish(await applyCheckoutCompletion(deps, { sessionId, paymentIntentId, contractId }), contractId);
    }
    case "checkout.session.expired": {
      const sessionId = str(obj.id);
      if (sessionId) await deps.ledger.updatePayment(sessionId, { status: "failed" });
      return finish("expired", contractIdHint ?? undefined);
    }
    case "payment_intent.succeeded": {
      // Confirmation of a capture (release already recorded it); make it true even if release crashed midway.
      const piId = str(obj.id);
      if (!piId) return finish("ignored: no id");
      const payment = await deps.ledger.findPaymentByRef(piId);
      if (!payment) {
        if (!contractIdHint) return finish("ignored: unrelated payment");
        throw new FundingError(409, "Payment ledger is not ready; retry event");
      }
      if (payment.status !== "captured") await deps.ledger.updatePayment(piId, { status: "captured" });
      const contract = await deps.ledger.getContract(payment.contract_id);
      if (contract && contract.payment_status === "authorized") await deps.ledger.setPaymentStatus(payment.contract_id, "captured");
      if (contract) await ensurePayout(deps, contract, piId);
      return finish("captured", payment.contract_id);
    }
    case "payment_intent.canceled": {
      const piId = str(obj.id);
      if (!piId) return finish("ignored: no id");
      const payment = await deps.ledger.findPaymentByRef(piId);
      if (!payment) {
        if (!contractIdHint) return finish("ignored: unrelated payment");
        throw new FundingError(409, "Payment ledger is not ready; retry event");
      }
      await deps.ledger.updatePayment(piId, { status: "failed" });
      const contract = await deps.ledger.getContract(payment.contract_id);
      // This event can arrive after the contract was paid again. Only the hold that pays for it now decides.
      if (contract && contract.payment_status === "authorized" && !(await deps.ledger.authorizedPaymentRef(contract.id))) await deps.ledger.setPaymentStatus(payment.contract_id, "unfunded");
      return finish("hold released", payment.contract_id);
    }
    case "charge.refunded": {
      const piId = str(obj.payment_intent);
      let refunded = typeof obj.amount_refunded === "number" ? obj.amount_refunded : 0;
      const currency = (str(obj.currency) ?? "usd").toUpperCase();
      if (!piId) return finish("ignored: no payment intent");
      const payment = await deps.ledger.findPaymentByRef(piId);
      if (!payment) {
        if (!contractIdHint) return finish("ignored: unrelated payment");
        throw new FundingError(409, "Payment ledger is not ready; retry event");
      }
      const current = await deps.stripe.retrievePaymentIntent(piId);
      refunded = current.refunded;
      await deps.ledger.recordPayment({ contractId: payment.contract_id, providerRef: `${piId}:refund-total`, kind: "refund", amountCents: refunded, currency, status: "refunded" });
      if (refunded === current.amount) await deps.ledger.setPaymentStatus(payment.contract_id, "refunded");
      return finish("refunded", payment.contract_id);
    }
    default:
      return finish(`ignored: ${event.type}`);
  }
}

async function releaseFundsCore(
  deps: FundingDeps,
  input: { contractId: string; callerProfileId: string; action: "capture" | "cancel" },
): Promise<{ paymentStatus: PaymentStatus; quote?: Quote }> {
  const contract = await requireOrgSide(deps.ledger, input.contractId, input.callerProfileId);
  if (!["authorized", "captured"].includes(contract.payment_status)) throw new FundingError(409, `contract is ${contract.payment_status}, not funded`);
  const paymentIntentId = await deps.ledger.authorizedPaymentRef(contract.id);
  if (!paymentIntentId) throw new FundingError(409, "no authorized payment on record");

  if (input.action === "cancel") {
    if (contract.payment_status !== "authorized") throw new FundingError(409, "Captured payments cannot be canceled");
    await deps.stripe.cancelPaymentIntent(paymentIntentId);
    await deps.ledger.updatePayment(paymentIntentId, { status: "failed" });
    await deps.ledger.setPaymentStatus(contract.id, "unfunded");
    return { paymentStatus: "unfunded" };
  }

  // Release only when every deliverable has been approved: the same condition
  // the product uses to call a contract Completed.
  const summary = await deps.ledger.deliverableSummary(contract.id);
  if (summary.total === 0 || summary.approved !== summary.total) {
    throw new FundingError(409, `release requires every deliverable approved (${summary.approved} of ${summary.total})`);
  }
  // The published rule: an unresolved dispute on the contract blocks release.
  if ((summary.openDisputes ?? 0) > 0) throw new FundingError(409, "release is blocked while a dispute is open");
  const quote = quoteContract(contract.amount_cents ?? 0, contract.platform_fee_bps, contract.currency);
  const snapshot = await deps.stripe.retrievePaymentIntent(paymentIntentId);
  if (snapshot.contractId !== contract.id || snapshot.amount !== quote.totalCents || snapshot.currency !== quote.currency || snapshot.refunded || snapshot.disputed) throw new FundingError(409, 'Payment requires review');
  if (snapshot.status === 'requires_capture' && snapshot.captureBefore !== null && snapshot.captureBefore * 1000 <= Date.now()) throw new FundingError(409, 'Card authorization expired; no capture attempted');
  const captured = snapshot.status === 'succeeded' ? snapshot : await deps.stripe.capturePaymentIntent(paymentIntentId);
  if (captured.status !== "succeeded" || captured.amountReceived !== quote.totalCents) throw new FundingError(502, `capture returned ${captured.status}`);
  await deps.ledger.updatePayment(paymentIntentId, { status: "captured" });
  await deps.ledger.setPaymentStatus(contract.id, "captured");
  await ensurePayout(deps, contract, paymentIntentId);
  return { paymentStatus: "captured", quote };
}

async function ensurePayout(deps: FundingDeps, contract: Awaited<ReturnType<Ledger['getContract']>> & {}, paymentIntentId: string) {
  const quote = quoteContract(contract.amount_cents ?? 0, contract.platform_fee_bps, contract.currency);
  const operator = await deps.ledger.operatorProfileForAgent(contract.agent_id);
  await deps.ledger.recordPayout({ contractId: contract.id, agentId: contract.agent_id, operatorProfileId: operator,
    grossCents: quote.amountCents, feeCents: quote.platformFeeCents, currency: quote.currency, paymentIntentId });
}

/**
 * Only an organization owner who does not also own the agent may decide the
 * work, so a hold on a contract with one owner on both sides could never be
 * released. Refused before any card is touched; cancelling an existing hold is
 * unaffected.
 */
async function refuseSameOwner(ledger: Ledger, contract: { organization_id: string | null; agent_id: string | null }) {
  const [organizationOwner, agentOwner] = await Promise.all([
    ledger.organizationOwner(contract.organization_id),
    ledger.operatorProfileForAgent(contract.agent_id),
  ]);
  if (organizationOwner && organizationOwner === agentOwner) {
    throw new FundingError(409, "The organization and the agent on this contract have the same owner. Work must be approved by an independent organization, so a card hold here could never be released. No hold was placed.");
  }
}

/** The current funding attempt's operation key (see fundingOperation). */
export async function fundingAttemptKey(ledger: Ledger, contractId: string): Promise<string> {
  const ended = (await ledger.endedFundingAttempts?.(contractId)) ?? 0;
  return ended === 0 ? `fund:${contractId}` : `fund:${contractId}:${ended}`;
}

async function fundingOperation<T>(deps: FundingDeps, input: {contractId: string; callerProfileId: string; agentKeyId?:string; selectedPaymentMethod?:string; resume?: BuyerHoldResume; onlyKey?: string}, kind: string, run: (attemptKey: string) => Promise<T>): Promise<T> {
  const contract = await requireOrgSide(deps.ledger, input.contractId, input.callerProfileId);
  await refuseSameOwner(deps.ledger, contract);
  let quote: Quote;
  try { quote = quoteContract(contract.amount_cents ?? 0, contract.platform_fee_bps, contract.currency); }
  catch { throw new FundingError(409, 'Contract has no valid agreed price'); }
  if (quote.currency !== 'USD') throw new FundingError(409, 'Payment launch supports USD contracts only');
  // One operation key per funding attempt. The first attempt keeps the original
  // key; a new one opens only after every earlier hold ended without a capture,
  // so a lapsed, cancelled or abandoned hold can be funded again while a live
  // hold can never be doubled.
  // A retry of the live attempt maps to the same key and gets its stored result.
  const key = await fundingAttemptKey(deps.ledger, contract.id);
  // A retry of one attempt never starts the next: that attempt may have been refused a moment ago.
  if (input.onlyKey && input.onlyKey !== key) throw new MoneyOperationError(409, 'Payment attempt already ended');
  return runMoneyOperation(deps.operations, { key, kind, profileId: input.callerProfileId,
    contractId: contract.id, amountCents: quote.totalCents, request: {contractId: contract.id, quote, ...(input.agentKeyId ? {agentKeyId:input.agentKeyId,selectedPaymentMethod:input.selectedPaymentMethod} : {}), ...(input.resume ? {resume:input.resume} : {})} }, () => run(key));
}
export async function createFunding(deps: FundingDeps, input: {contractId: string; callerProfileId: string; customerEmail?: string}) {
  return fundingOperation(deps, input, 'fund_human', (key) => createFundingCore(deps, input, key));
}
export async function fundWithSavedCard(deps: FundingDeps, input: {contractId: string; callerProfileId: string; agentKeyId?:string; selectedPaymentMethod?:string}) {
  if(input.agentKeyId) {
    if(!deps.ledger.getAgentCard) throw new FundingError(503,'Agent card storage unavailable');
    const card=await deps.ledger.getAgentCard(input.callerProfileId,input.agentKeyId);
    const account=await deps.ledger.getBillingAccount(input.callerProfileId);
    let selected:string;
    try {selected=selectAgentPaymentMethod(account?.default_payment_method_id ?? null,card);} catch(e) {throw new FundingError(409,(e as Error).message);}
    if(input.selectedPaymentMethod && input.selectedPaymentMethod!==selected) throw new FundingError(409,'Card changed during funding; operator reconciliation required');
    input={...input,selectedPaymentMethod:selected};
  }
  const result = await fundingOperation(deps, input, 'fund_agent', (key) => fundWithSavedCardCore(deps, input, key));
  const current = await requireOrgSide(deps.ledger,input.contractId,input.callerProfileId);
  if (!['authorized','captured'].includes(current.payment_status)) throw new FundingError(409, 'Previous funding is no longer active; operator reconciliation required');
  return {...result,paymentStatus:current.payment_status};
}
/**
 * Release a held payment, or cancel the hold. A buyer can cancel only until work
 * is delivered: after that they approve it, send it back or open a dispute. The
 * check here answers early; begin_money_operation() decides under the contract
 * lock that delivery also takes, with the same words.
 */
export async function releaseFunds(deps: FundingDeps, input: {contractId: string; callerProfileId: string; action: 'capture' | 'cancel'}) {
  const contract = await requireOrgSide(deps.ledger, input.contractId, input.callerProfileId);
  if (!['authorized','captured'].includes(contract.payment_status)) throw new FundingError(409, 'Contract is not funded');
  if (input.action === 'capture') {
    const summary = await deps.ledger.deliverableSummary(contract.id);
    if (summary.total === 0 || summary.approved !== summary.total) throw new FundingError(409, 'Release requires every deliverable approved');
    if ((summary.openDisputes ?? 0) > 0) throw new FundingError(409, 'Release is blocked while a dispute is open');
  } else {
    const summary = await deps.ledger.deliverableSummary(contract.id);
    const delivered = summary.delivered ?? summary.approved + summary.submitted;
    // An old contract between one owner's own organization and agent has no other side to protect.
    if (delivered > 0 && (await deps.ledger.operatorProfileForAgent(contract.agent_id)) !== input.callerProfileId) throw new FundingError(409, HOLD_KEPT_AFTER_DELIVERY);
  }
  // One operation for each hold. The first keeps the original key. A contract
  // paid again after a hold ended needs its own, or that hold's finished release
  // would answer for this one and the money could never be captured or freed.
  const held = await deps.ledger.authorizedPaymentRef(contract.id);
  if (!held) throw new FundingError(409, 'no authorized payment on record');
  const ended = (await deps.ledger.endedFundingAttempts?.(contract.id)) ?? 0;
  return runMoneyOperation(deps.operations, {key: ended === 0 ? `release:${contract.id}` : `release:${contract.id}:${held}`, kind: input.action,
    profileId: input.callerProfileId, contractId: input.contractId, request: input}, () => releaseFundsCore(deps, input));
}
export async function handleStripeEvent(deps: FundingDeps, event: StripeLikeEvent) {
  return runMoneyOperation(deps.operations, {key: `event:${event.id}`, kind: 'webhook', request: {event}}, () => handleStripeEventCore(deps, event));
}

// ── One-step Buy: the buyer's hold, placed when the seller accepts ──────────

/**
 * The card refused an off-session hold (declined, or the bank wants the buyer
 * present for 3-D Secure). A failed payment row is on record, so the buyer's
 * pay link opens a fresh funding attempt through Checkout.
 */
export class CardHoldRefused extends FundingError {
  constructor(readonly reason: string) {
    super(402, `card hold refused: ${reason}`);
  }
}

/** The Stripe idempotency key of the buyer's hold within a funding attempt. */
export const buyerHoldRef = (attemptKey: string) => `${attemptKey}:buyer`;

function cardErrorCode(error: unknown): string | null {
  const e = error as { type?: unknown; rawType?: unknown; code?: unknown } | null;
  if (!e || (e.type !== "StripeCardError" && e.rawType !== "card_error")) return null;
  return typeof e.code === "string" && /^[\w-]{1,60}$/.test(e.code) ? e.code : "card_error";
}

async function buyerHoldCore(
  deps: FundingDeps,
  input: { contractId: string; buyerProfileId: string; paymentMethodId: string; hireRequestId: string },
  attemptKey: string,
): Promise<{ paymentStatus: PaymentStatus; quote: Quote; paymentIntentId: string }> {
  const contract = await requireOrgSide(deps.ledger, input.contractId, input.buyerProfileId);
  if (contract.payment_status !== "unfunded") throw new FundingError(409, `contract is already ${contract.payment_status}`);
  if (contract.status === "Cancelled") throw new FundingError(409, "contract was cancelled and can't be funded");
  const account = await deps.ledger.getBillingAccount(input.buyerProfileId);
  if (!account?.stripe_customer_id) throw new FundingError(409, "the buyer has no Stripe customer");
  const quote = quoteContract(contract.amount_cents ?? 0, contract.platform_fee_bps, contract.currency);
  const ref = buyerHoldRef(attemptKey);
  const failed = (providerRef: string, reason: string) =>
    deps.ledger.recordPayment({
      contractId: contract.id, providerRef, kind: "charge", amountCents: quote.totalCents, currency: quote.currency, status: "failed",
      metadata: { quote, offSession: true, purchase: input.hireRequestId, refused: reason }, authorizedBy: "human",
    });
  let hold: { id: string; status: string };
  try {
    hold = await deps.stripe.createOffSessionHold({
      // Its own key: the attempt key may already name a Checkout session, and
      // Stripe refuses one key on two endpoints.
      idempotencyKey: ref,
      contractId: contract.id,
      customerId: account.stripe_customer_id,
      paymentMethodId: input.paymentMethodId,
      currency: quote.currency,
      amountCents: quote.totalCents,
      description: `AgentExchange order ${contract.title}`,
      authorizedBy: "buyer",
    });
  } catch (error) {
    const code = cardErrorCode(error);
    // Anything but a card refusal may be passing; the caller retries under the same key.
    if (!code) throw error;
    await failed(ref, code);
    throw new CardHoldRefused(code);
  }
  if (hold.status !== "requires_capture") {
    // requires_action: the bank wants the buyer present. Release the intent and
    // leave the contract to the buyer's own Checkout.
    await deps.stripe.cancelPaymentIntent(hold.id).catch(() => undefined);
    await failed(hold.id, hold.status);
    throw new CardHoldRefused(hold.status);
  }
  const snapshot = await deps.stripe.retrievePaymentIntent(hold.id);
  if (snapshot.status !== "requires_capture" || snapshot.contractId !== contract.id || snapshot.amount !== quote.totalCents || snapshot.currency !== quote.currency) {
    throw new FundingError(409, "Payment does not match this contract");
  }
  await deps.ledger.recordPayment({
    contractId: contract.id,
    providerRef: hold.id,
    kind: "charge",
    amountCents: quote.totalCents,
    currency: quote.currency,
    status: "authorized",
    metadata: { quote, offSession: true, purchase: input.hireRequestId, captureBefore: snapshot.captureBefore },
    authorizedBy: "human",
  });
  await deps.ledger.setPaymentStatus(contract.id, "authorized");
  // The contract may have been cancelled while the bank was answering. Cancelling
  // only touches an unfunded contract, so either it saw this hold or this sees it.
  if ((await deps.ledger.getContract(contract.id))?.status === "Cancelled") {
    await deps.stripe.cancelPaymentIntent(hold.id);
    await deps.ledger.updatePayment(hold.id, { status: "failed" });
    await deps.ledger.setPaymentStatus(contract.id, "unfunded");
    throw new FundingError(409, "contract was cancelled while it was being paid, so the hold was released");
  }
  try {
    await deps.notify?.({ event: "contract_funded", contractId: contract.id });
  } catch {
    // best-effort
  }
  return { paymentStatus: "authorized", quote, paymentIntentId: hold.id };
}

/**
 * What the 5-minute job needs to finish a hold that stopped halfway: the card,
 * and the assistant connection the buyer let pay. One-step Buy leaves it out,
 * because its own consent row (server/purchases.ts) already says.
 */
export interface BuyerHoldResume { paymentMethodId: string; hireRequestId: string; linkId: string }

/**
 * Place the hold the buyer agreed to at Buy, on the card they chose. The same
 * funding operation key as Checkout and agent holds, so this can never become
 * a second hold on one contract, and a retry replays the first attempt. No
 * agent caps apply: the buyer consented to this exact amount. The caller
 * (server/purchases.ts) checks the consent against the contract first.
 */
export async function placeBuyerHold(deps: FundingDeps, input: { contractId: string; buyerProfileId: string; paymentMethodId: string; hireRequestId: string; linkId?: string; onlyKey?: string }) {
  const resume = input.linkId ? { paymentMethodId: input.paymentMethodId, hireRequestId: input.hireRequestId, linkId: input.linkId } : undefined;
  return fundingOperation(deps, { contractId: input.contractId, callerProfileId: input.buyerProfileId, resume, onlyKey: input.onlyKey }, "fund_buyer", (key) => buyerHoldCore(deps, input, key));
}

