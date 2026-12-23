// The slice of Stripe this product uses, behind an interface so the funding
// logic is testable without the network. `realStripe` is the only place the
// SDK is touched.
import { createHash } from "node:crypto";
import Stripe from "stripe";

export interface CheckoutSessionInput {
  idempotencyKey: string;
  contractId: string;
  title: string;
  currency: string;
  amountCents: number;
  buyerFeeCents: number;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
}

export interface OffSessionChargeInput {
  idempotencyKey: string;
  contractId: string;
  customerId: string;
  paymentMethodId: string;
  currency: string;
  amountCents: number;
  description: string;
  /** Who agreed to the hold: an agent under its key's caps (default), or the buyer at Buy. */
  authorizedBy?: "agent" | "buyer";
}

export interface StripeGateway {
  createCheckoutSession(input: CheckoutSessionInput): Promise<{ id: string; url: string | null }>;
  /** A Customer for an operator; called once, id stored on billing_accounts. */
  createCustomer(input: { email?: string; profileId: string }): Promise<{ id: string }>;
  /** Stripe-hosted page where a human saves a card to the Customer (mode=setup). */
  createSetupSession(input: { agentKeyId?:string; setupToken?:string; customerId: string; profileId: string; successUrl: string; cancelUrl: string }): Promise<{ id: string; url: string | null }>;
  /** The payment method a completed SetupIntent attached. */
  retrieveSetupIntentPaymentMethod(setupIntentId: string): Promise<string | null>;
  /** Details of a saved payment method, for display. */
  retrievePaymentMethod(paymentMethodId: string): Promise<{ id: string; brand: string | null; last4: string | null; expMonth: number | null; expYear: number | null }>;
  /** A manual-capture hold on a saved card with no human present. */
  createOffSessionHold(input: OffSessionChargeInput): Promise<{ id: string; status: string }>;
  /** Buyer holds on one contract that could still take money, for finding one whose answer never arrived. */
  openBuyerHolds(input: { customerId: string; contractId: string; since: number }): Promise<string[]>;
  capturePaymentIntent(paymentIntentId: string): Promise<{ id: string; status: string; amountReceived: number }>;
  cancelPaymentIntent(paymentIntentId: string): Promise<{ id: string; status: string }>;
  refundPaymentIntent(paymentIntentId: string): Promise<{ id: string; status: string | null }>;
  retrievePaymentIntent(id: string): Promise<PaymentSnapshot>;
  /** Where a Checkout session stands, for repairing one whose webhook was lost. */
  retrieveCheckoutSession(id: string): Promise<CheckoutSessionSnapshot>;
  constructEvent(rawBody: string, signature: string, webhookSecret: string): Stripe.Event;
}

export interface PaymentSnapshot {
  id: string; status: string; amount: number; amountReceived: number; currency: string;
  contractId: string | null; chargeId: string | null; captureBefore: number | null;
  /** Stripe's charge flag. It stays true after the platform wins, so it never decides on its own. */
  refunded: number; disputed: boolean;
  /** Where the card dispute stands: open or lost = Stripe holds the money; won = it came back. */
  dispute?: DisputeState;
}

export type DisputeState = 'none' | 'open' | 'won' | 'lost';

export interface CheckoutSessionSnapshot {
  id: string;
  /** Stripe's session status: open (not paid yet), complete or expired. */
  status: string | null;
  paymentIntentId: string | null;
  contractId: string | null;
}

/**
 * The card dispute's effect on the money. Inquiries (warning_*) and prevented
 * disputes never take funds; needs_response and under_review do until decided.
 * Several disputes: the worst one counts. Without a status, a disputed charge
 * is treated as open, the safe side.
 */
export function disputeState(payment: Pick<PaymentSnapshot, 'disputed' | 'dispute'>): DisputeState {
  return payment.dispute ?? (payment.disputed ? 'open' : 'none');
}

export function disputeStateFromStatuses(statuses: string[]): DisputeState {
  // Includes appeals. Never infer a win from missing or unfamiliar evidence.
  const resolved = ['won', 'lost', 'prevented', 'warning_closed', 'warning_needs_response', 'warning_under_review'];
  if (!statuses.length || statuses.some((s) => !resolved.includes(s))) return 'open';
  if (statuses.includes('lost')) return 'lost';
  if (statuses.includes('won')) return 'won';
  return 'none';
}

export function integrationId(seed: string) {
  const suffix = Array.from(createHash('sha256').update(seed).digest().subarray(0,8), b => String.fromCharCode(97+b%26)).join('');
  return `agentexchange_${suffix}`;
}

type SessionCreateParams = Parameters<Stripe["checkout"]["sessions"]["create"]>[0];
type PaymentIntentCreateParams = Parameters<Stripe["paymentIntents"]["create"]>[0];

/**
 * Card-statement suffix on every AgentExchange charge. Payments run on the
 * Stripe account AgentExchange shares with TrainChat, whose shortened
 * descriptor is the prefix: "PREFIX* AGENTEXCHANGE". Stripe keeps 22
 * characters, so a prefix of 7 or fewer shows the whole name.
 */
export const STATEMENT_DESCRIPTOR_SUFFIX = "AGENTEXCHANGE";

/** The Checkout session that funds a contract. Pure, so the request is testable. */
export function checkoutSessionParams(input: CheckoutSessionInput): SessionCreateParams {
  return {
    mode: "payment",
    integration_identifier: integrationId(input.contractId),
    client_reference_id: input.contractId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: input.currency.toLowerCase(),
          unit_amount: input.amountCents,
          product_data: { name: input.title, description: "Agreed contract price, held on your card. Charged when you approve the work, or automatically at the review deadline on the contract page if you don't respond." },
        },
      },
      {
        quantity: 1,
        price_data: {
          currency: input.currency.toLowerCase(),
          unit_amount: input.buyerFeeCents,
          product_data: { name: "Service fee (3%)" },
        },
      },
    ],
    // Cards only. Without this Checkout also offers Affirm, Klarna, Cash App Pay
    // and bank debits, none of which is the expiring card authorization hold the
    // product describes and reconciles.
    payment_method_types: ["card"],
    // A hold, not a charge: captured when the organization approves the work, or
    // by the automatic-release rule in src/lib/autoRelease.ts if it doesn't respond.
    payment_intent_data: { capture_method: "manual", statement_descriptor_suffix: STATEMENT_DESCRIPTOR_SUFFIX, metadata: { contractId: input.contractId } },
    metadata: { contractId: input.contractId },
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  };
}

/** The Checkout session where an operator saves the card agents place holds on. */
export function setupSessionParams(input: Parameters<StripeGateway["createSetupSession"]>[0]): SessionCreateParams {
  return {
    mode: "setup",
    currency: "usd",
    // Off-session holds are manual-capture card authorizations, so only a card will do.
    payment_method_types: ["card"],
    integration_identifier: integrationId(input.profileId),
    customer: input.customerId,
    metadata: { profileId: input.profileId, purpose: "agent_card", ...(input.agentKeyId ? {agentKeyId:input.agentKeyId,setupToken:input.setupToken!} : {}) },
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  };
}

/** The manual-capture hold an agent places on a saved card. Pure, so the request is testable. */
export function offSessionHoldParams(input: OffSessionChargeInput): PaymentIntentCreateParams {
  return {
    amount: input.amountCents,
    currency: input.currency.toLowerCase(),
    customer: input.customerId,
    payment_method: input.paymentMethodId,
    off_session: true,
    confirm: true,
    capture_method: "manual",
    description: input.description,
    statement_descriptor_suffix: STATEMENT_DESCRIPTOR_SUFFIX,
    metadata: { contractId: input.contractId, authorizedBy: input.authorizedBy ?? "agent" },
  };
}

export function realStripe(secretKey: string): StripeGateway {
  const stripe = new Stripe(secretKey, { apiVersion: "2026-08-26.dahlia", typescript: true, timeout: 5000, maxNetworkRetries: 1 });
  return {
    async createCheckoutSession(input) {
      const session = await stripe.checkout.sessions.create(checkoutSessionParams(input), { idempotencyKey: input.idempotencyKey });
      return { id: session.id, url: session.url };
    },
    async createCustomer(input) {
      const c = await stripe.customers.create({ metadata: { profileId: input.profileId } }, { idempotencyKey: `customer:${input.profileId}` });
      return { id: c.id };
    },
    async createSetupSession(input) {
      const session = await stripe.checkout.sessions.create(setupSessionParams(input));
      return { id: session.id, url: session.url };
    },
    async retrieveSetupIntentPaymentMethod(setupIntentId) {
      const si = await stripe.setupIntents.retrieve(setupIntentId);
      return typeof si.payment_method === "string" ? si.payment_method : si.payment_method?.id ?? null;
    },
    async retrievePaymentMethod(paymentMethodId) {
      const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
      return { id: pm.id, brand: pm.card?.brand ?? null, last4: pm.card?.last4 ?? null, expMonth: pm.card?.exp_month ?? null, expYear: pm.card?.exp_year ?? null };
    },
    async createOffSessionHold(input) {
      const pi = await stripe.paymentIntents.create(offSessionHoldParams(input), { idempotencyKey: input.idempotencyKey });
      return { id: pi.id, status: pi.status };
    },
    async openBuyerHolds(input) {
      const open: string[] = [];
      // Listed rather than searched: Stripe's search can be a minute behind.
      for await (const pi of stripe.paymentIntents.list({ customer: input.customerId, created: { gte: input.since }, limit: 100 })) {
        const ours = pi.metadata.contractId === input.contractId && pi.metadata.authorizedBy === 'buyer';
        if (ours && !['canceled', 'succeeded', 'requires_payment_method'].includes(pi.status)) open.push(pi.id);
      }
      return open;
    },
    async capturePaymentIntent(id) {
      const pi = await stripe.paymentIntents.capture(id, {}, { idempotencyKey: `capture:${id}` });
      return { id: pi.id, status: pi.status, amountReceived: pi.amount_received };
    },
    async cancelPaymentIntent(id) {
      const pi = await stripe.paymentIntents.cancel(id, {}, { idempotencyKey: `cancel:${id}` });
      return { id: pi.id, status: pi.status };
    },
    async refundPaymentIntent(id) {
      const refund = await stripe.refunds.create({ payment_intent: id });
      return { id: refund.id, status: refund.status };
    },
    async retrievePaymentIntent(id) {
      const pi = await stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] });
      const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
      const statuses: string[] = [];
      if (charge?.disputed) {
        for await (const dispute of stripe.disputes.list({ charge: charge.id, limit: 100 })) {
          statuses.push(dispute.status);
        }
      }
      return { id: pi.id, status: pi.status, amount: pi.amount, amountReceived: pi.amount_received,
        currency: pi.currency.toUpperCase(), contractId: pi.metadata.contractId ?? null,
        chargeId: charge?.id ?? null, captureBefore: charge?.payment_method_details?.card?.capture_before ?? null,
        refunded: charge?.amount_refunded ?? 0, disputed: charge?.disputed ?? false,
        dispute: charge?.disputed ? disputeStateFromStatuses(statuses) : 'none' };
    },
    async retrieveCheckoutSession(id) {
      const session = await stripe.checkout.sessions.retrieve(id);
      const pi = session.payment_intent;
      return { id: session.id, status: session.status ?? null,
        paymentIntentId: typeof pi === "string" ? pi : pi?.id ?? null,
        contractId: session.metadata?.contractId ?? session.client_reference_id ?? null };
    },
    constructEvent(rawBody, signature, webhookSecret) {
      return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    },
  };
}

/** Test helper: a signed header for a payload, using the SDK's own signer. */
export function signTestEvent(payload: string, secret: string): string {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret });
}
