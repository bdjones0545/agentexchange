import Stripe from 'stripe';
import { sellerRefundCents } from './pricing.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runMoneyOperation, type OperationStore } from './moneyOperations.js';
import { disputeState, type PaymentSnapshot, type StripeGateway } from './stripe.js';

/**
 * What we tell Stripe about the seller's business up front, so onboarding
 * doesn't ask a seller with no website of their own for one. Stripe accepts a
 * seller-specific profile page on the marketplace as the business website.
 */
export interface SellerProfile { businessUrl?: string; name?: string }

export const SELLER_PRODUCT_DESCRIPTION =
  'Fixed-price AI agent services (research, writing, data, software and marketing work) sold to businesses through the AgentExchange marketplace. AgentExchange charges the buyer and transfers the seller their share after the work is approved.';

/**
 * Stripe replays a v2 create for 30 days per idempotency key, returning the
 * account it made the first time. The country is part of the key so that when
 * support resets a seller who picked the wrong country (Stripe can't change an
 * account's country), their next setup gets a new account instead of the old one.
 */
export function sellerAccountIdempotencyKey(profileId: string, country: string): string {
  return `seller:${profileId}:${country}`;
}

export interface SellerGateway {
  createAccount(profileId: string, email: string, country: string, profile?: SellerProfile): Promise<string>;
  /** Fill in the business website and description on an existing account that has none. Never overwrites. */
  ensureProfile(accountId: string, profile: SellerProfile): Promise<void>;
  onboarding(accountId: string, appUrl: string): Promise<string>;
  readiness(accountId: string): Promise<{ transfers: boolean; payouts: boolean; closed?: boolean }>;
  transfer(input: { payoutId: string; destination: string; amount: number; currency: string; chargeId: string }): Promise<string>;
  /** Send a seller back a share taken during a card dispute the platform then won. From the platform balance; once per payout. */
  restoreTransfer(input: { payoutId: string; destination: string; amount: number; currency: string }): Promise<string>;
  retrieveTransfer(id: string): Promise<{ reversed: number; amount: number; destination: string }>;
  reverseTransfer(id: string, amount: number, target: number): Promise<void>;
}
export function sellerGateway(key: string): SellerGateway {
  const stripe = new Stripe(key, { apiVersion: '2026-08-26.dahlia', timeout: 5000, maxNetworkRetries: 1 });
  return {
    async createAccount(profileId, email, country, profile) {
      const a = await stripe.v2.core.accounts.create({
        dashboard: 'express', identity: { country }, contact_email: email, metadata: { profileId },
        defaults: {
          responsibilities: { fees_collector: 'application', losses_collector: 'application' },
          profile: {
            product_description: SELLER_PRODUCT_DESCRIPTION,
            ...(profile?.businessUrl ? { business_url: profile.businessUrl } : {}),
            ...(profile?.name ? { doing_business_as: profile.name.slice(0, 100) } : {}),
          },
        },
        configuration: { merchant: { capabilities: { card_payments: { requested: true } } }, recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      }, {
        idempotencyKey: sellerAccountIdempotencyKey(profileId, country),
        // Making an account takes Stripe up to 10 seconds, so the client's 5-second limit
        // showed sellers an error for a setup that had worked. One long try, inside the function's 30.
        timeout: 15_000, maxNetworkRetries: 0,
      });
      return a.id;
    },
    async ensureProfile(accountId, profile) {
      const a = await stripe.v2.core.accounts.retrieve(accountId, { include: ['defaults'] });
      const current = a.defaults?.profile;
      const update: { business_url?: string; product_description?: string } = {};
      if (!current?.business_url && profile.businessUrl) update.business_url = profile.businessUrl;
      if (!current?.product_description) update.product_description = SELLER_PRODUCT_DESCRIPTION;
      if (Object.keys(update).length) await stripe.v2.core.accounts.update(accountId, { defaults: { profile: update } });
    },
    async onboarding(accountId, appUrl) {
      const link = await stripe.v2.core.accountLinks.create({ account: accountId,
        use_case: { type: 'account_onboarding', account_onboarding: { configurations: ['merchant', 'recipient'],
          refresh_url: `${appUrl}/account?seller=refresh#earnings`, return_url: `${appUrl}/account?seller=return#earnings` } } });
      return link.url;
    },
    async readiness(accountId) {
      const a = await stripe.v2.core.accounts.retrieve(accountId, { include: ['configuration.recipient'] });
      const caps = a.configuration?.recipient?.capabilities?.stripe_balance;
      if (a.closed) return { closed: true, transfers: false, payouts: false };
      return { transfers: caps?.stripe_transfers?.status === 'active', payouts: caps?.payouts?.status === 'active' };
    },
    async transfer(input) {
      const transfer = await stripe.transfers.create({ amount: input.amount, currency: input.currency.toLowerCase(),
        destination: input.destination, source_transaction: input.chargeId, metadata: { payoutId: input.payoutId } },
        { idempotencyKey: `transfer:${input.payoutId}` });
      return transfer.id;
    },
    async restoreTransfer(input) {
      const transfer = await stripe.transfers.create({ amount: input.amount, currency: input.currency.toLowerCase(),
        destination: input.destination, metadata: { payoutId: input.payoutId, reason: 'dispute_won' } },
        { idempotencyKey: `restore:${input.payoutId}` });
      return transfer.id;
    },
    async retrieveTransfer(id) {
      const t = await stripe.transfers.retrieve(id);
      const destination = typeof t.destination === 'string' ? t.destination : t.destination?.id;
      if (!destination) throw new Error('Missing transfer destination');
      return { reversed: t.amount_reversed, amount: t.amount, destination };
    },
    async reverseTransfer(id, amount, target) {
      await stripe.transfers.createReversal(id, { amount }, { idempotencyKey: `reverse:${id}:${target}` });
    },
  };
}
export interface PayoutRow {
  id: string; contract_id: string; operator_profile_id: string | null; payment_intent_id: string | null;
  net_cents: number; currency: string; provider_ref: string | null; status: string;
  reversed_cents?: number | null;
  /** A second transfer that sent the seller back what a won card dispute had taken. */
  restore_ref?: string | null; restored_cents?: number | null;
}
/** A card dispute is holding the money: still open, or lost. A won dispute or an inquiry is not. */
export function fundsInDispute(payment: Pick<PaymentSnapshot, 'disputed' | 'dispute'>): boolean {
  const state = disputeState(payment);
  return state === 'open' || state === 'lost';
}

/** Total reduction from the original seller net, before or after transfer. */
function payoutReduction(payment: PaymentSnapshot, payout: PayoutRow): number {
  if (payment.id !== payout.payment_intent_id || payment.status !== 'succeeded' ||
      payment.contractId !== payout.contract_id || payment.currency !== payout.currency ||
      payment.amountReceived !== payment.amount || !payment.chargeId || payout.net_cents <= 0) {
    throw new Error('Payment is not eligible for seller transfer');
  }
  const share = sellerRefundCents(payout.net_cents, payment.refunded, payment.amount);
  return fundsInDispute(payment) ? payout.net_cents : share;
}

export function assertTransferable(payment: PaymentSnapshot, payout: PayoutRow, expectedRefund = 0) {
  const reduction = payoutReduction(payment, payout);
  if (payment.refunded !== expectedRefund || reduction === payout.net_cents) {
    throw new Error('Payment is not eligible for seller transfer');
  }
  return payout.net_cents - reduction;
}

/** The seller's public listing page (their oldest approved, listed agent), used as the business website. */
export async function sellerProfile(client: SupabaseClient, profileId: string, appUrl: string): Promise<SellerProfile> {
  const { data } = await client.from('agents').select('id,name').eq('owner_id', profileId).eq('moderation_status', 'approved').eq('listed', true)
    .order('created_at', { ascending: true }).limit(1);
  const agent = (data ?? [])[0] as { id: string; name: string } | undefined;
  return agent ? { businessUrl: `${appUrl}/agents/${agent.id}`, name: agent.name } : {};
}

export async function onboardSeller(client: SupabaseClient, operations: OperationStore, gateway: SellerGateway, profileId: string, appUrl: string, email: string, country: string) {
  const { data: existing, error } = await client.from('seller_accounts').select('stripe_account_id').eq('profile_id', profileId).maybeSingle();
  if (error) throw new Error('Could not read seller account');
  const profile = await sellerProfile(client, profileId, appUrl);
  if (existing?.stripe_account_id) {
    // Older accounts were created without a website, so Stripe asks the seller for
    // one. Best effort: a failure here must not block the seller finishing setup.
    await gateway.ensureProfile(existing.stripe_account_id, profile).catch(() => {});
  }
  const accountId = existing?.stripe_account_id ?? await runMoneyOperation(operations,
    { key: `seller:${profileId}`, kind: 'seller', profileId, request: { profileId } }, async () => {
      const id = await gateway.createAccount(profileId, email, country, profile);
      const { error: saveError } = await client.from('seller_accounts').upsert({ profile_id: profileId, stripe_account_id: id }, {onConflict:'profile_id', ignoreDuplicates:true});
      if (saveError) throw new Error('Could not save seller account');
      return id;
    });
  return { url: await gateway.onboarding(accountId, appUrl) };
}

/** Connect transfer != bank payout. Never mark a contract paid_out here. */
export async function transferPayout(client: SupabaseClient, operations: OperationStore, gateway: SellerGateway, payments: StripeGateway, payout: PayoutRow) {
  if (!payout.payment_intent_id || !payout.operator_profile_id) throw new Error('Payout needs payment/operator reconciliation');
  const payment = await payments.retrievePaymentIntent(payout.payment_intent_id);
  const target = payoutReduction(payment, payout);
  if (payout.provider_ref) {
    // Refunds and disputes can arrive after a transfer. The seller must not keep
    // what a card dispute is holding (open or lost), or their share of a refund.
    // When the platform wins the dispute, what was taken is sent back once, by a
    // second transfer; a refund after that comes out of that transfer first.
    const original = await gateway.retrieveTransfer(payout.provider_ref);
    const restore = payout.restore_ref ? await gateway.retrieveTransfer(payout.restore_ref) : { amount: 0, reversed: 0 };
    // The original transfer may already exclude a pre-transfer refund.
    const withheld = payout.net_cents - original.amount;
    if (withheld < 0 || withheld > target || restore.amount > original.reversed) {
      throw new Error('Unexpected transfer amounts require review');
    }
    const takenBack = withheld + original.reversed - (restore.amount - restore.reversed);
    const reverseTo = async (transferId: string, cumulative: number) => runMoneyOperation(operations,
      {key:`reverse:${transferId}:${cumulative}`,kind:'reversal',contractId:payout.contract_id,request:{transferId,target:cumulative}}, async () => {
        const latest = await gateway.retrieveTransfer(transferId);
        if (cumulative > latest.reversed) await gateway.reverseTransfer(transferId, cumulative-latest.reversed, cumulative);
        return { reversed: cumulative };
      });
    const patch: Record<string, unknown> = {};
    let state = 'reconciled';
    if (target > takenBack) {
      let need = target - takenBack;
      if (payout.restore_ref) {
        const fromRestore = Math.min(need, restore.amount - restore.reversed);
        if (fromRestore > 0) { await reverseTo(payout.restore_ref, restore.reversed + fromRestore); need -= fromRestore; }
      }
      if (need > 0) await reverseTo(payout.provider_ref, original.reversed + need);
    } else if (target < takenBack) {
      // Only a won dispute gives money back: refunds never shrink.
      if (disputeState(payment) !== 'won') throw new Error('Unexpected reversal requires review');
      if (payout.restore_ref) throw new Error('Payout was already restored once; it needs review');
      const { data: seller, error } = await client.from('seller_accounts').select('stripe_account_id').eq('profile_id',payout.operator_profile_id).maybeSingle();
      if (error || !seller) throw new Error('Could not read seller account');
      if (seller.stripe_account_id !== original.destination) throw new Error('Seller account changed before restoration');
      const ready = await gateway.readiness(seller.stripe_account_id);
      if (!ready.transfers || !ready.payouts) return {state:'awaiting_verification'};
      const fresh = await payments.retrievePaymentIntent(payment.id);
      if (disputeState(fresh) !== 'won' || fresh.chargeId !== payment.chargeId || payoutReduction(fresh, payout) !== target) {
        throw new Error('Payment changed before restoration');
      }
      const amount = takenBack - target;
      const restoreRef = await runMoneyOperation(operations, {key:`restore:${payout.id}`,kind:'transfer',profileId:payout.operator_profile_id,
        contractId:payout.contract_id,request:{payoutId:payout.id,destination:seller.stripe_account_id,amount}}, async () =>
        gateway.restoreTransfer({payoutId:payout.id,destination:seller.stripe_account_id,amount,currency:payout.currency}));
      patch.restore_ref = restoreRef;
      patch.restored_cents = amount;
      state = 'restored';
    }
    if (target !== (payout.reversed_cents ?? 0) || Object.keys(patch).length) {
      const {error} = await client.from('payouts').update({...patch,reversed_cents:target,status:target>0?'reversed':'transferred'}).eq('id',payout.id);
      if(error) throw new Error('Could not record transfer reversal');
    }
    return {state};
  }
  // Record the adjustment even if the seller has not yet finished setup.
  // A previous attempt with an uncertain Stripe result must be reconciled
  // before changing its amount or treating the payout as fully withheld.
  if (target !== (payout.reversed_cents ?? 0)) {
    const prior = await client.from('money_operations').select('key').eq('key', `transfer:${payout.id}`).maybeSingle();
    if (prior.error || prior.data) throw new Error('Check prior transfer before adjusting payout');
    const { error } = await client.from('payouts').update({
      reversed_cents: target, status: target === payout.net_cents ? 'reversed' : 'pending',
    }).eq('id', payout.id);
    if (error) throw new Error('Could not record payout adjustment');
  }
  if (target === payout.net_cents) return {state:'withheld'};
  const amount = payout.net_cents - target;
  const { data: seller, error } = await client.from('seller_accounts').select('stripe_account_id').eq('profile_id',payout.operator_profile_id).maybeSingle();
  if(error) throw new Error('Could not read seller account');
  if(!seller) return {state:'awaiting_onboarding'};
  const ready = await gateway.readiness(seller.stripe_account_id);
  if(!ready.transfers || !ready.payouts) return {state:'awaiting_verification'};
  // Check before journaling so a changed refund cannot pin a stale amount
  // to the immutable transfer key when no Stripe call has happened yet.
  const fresh = await payments.retrievePaymentIntent(payment.id);
  if (fresh.chargeId !== payment.chargeId || assertTransferable(fresh, payout, payment.refunded) !== amount) {
    throw new Error('Payment changed before transfer');
  }
  return runMoneyOperation(operations, {key:`transfer:${payout.id}`,kind:'transfer',profileId:payout.operator_profile_id,
    contractId:payout.contract_id,request:{payoutId:payout.id,destination:seller.stripe_account_id,amount}}, async () => {
    const id = await gateway.transfer({payoutId:payout.id,destination:seller.stripe_account_id,amount,currency:payout.currency,chargeId:fresh.chargeId!});
    const {error: saveError} = await client.from('payouts').update({
      provider_ref: id, reversed_cents: target, status: target > 0 ? 'reversed' : 'transferred',
      transferred_at: new Date().toISOString(),
    }).eq('id',payout.id);
    if(saveError) throw new Error('Could not record seller transfer');
    return {state:'transferred',transferId:id};
  });
}
