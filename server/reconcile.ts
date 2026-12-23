import type { SupabaseClient } from '@supabase/supabase-js';
import { applyCheckoutCompletion, createFunding, fundWithSavedCard, handleStripeEvent, releaseFunds, type FundingDeps } from './funding.js';
import { transferPayout, type PayoutRow, type SellerGateway } from './connect.js';
import { quoteContract } from './pricing.js';
import { currentStripeMode, type StripeMode } from './stripeMode.js';
import { runAutoRelease, supabaseAutoReleaseStore } from './autoRelease.js';

/** How long a Checkout payment may stay pending before reconcile asks Stripe about it. */
export const PENDING_CHECKOUT_GRACE_MS = 15 * 60_000;

/** Bounded runner over the durable journal. Failed work remains visible and retryable. */
export async function reconcileMoney(client: SupabaseClient, deps: FundingDeps, sellers: SellerGateway, now = () => Date.now(), mode: StripeMode = currentStripeMode()) {
  const deadline=now()+20_000;
  const report={replayed:0,transfers:0,checked:0,failed:0,needsReview:0,autoReleased:0,attention:0};
  const {data: jobs,error} = await client.from('money_operations').select('*').is('completed_at',null)
    .in('kind',['webhook','fund_agent','fund_human','capture','cancel']).lte('next_attempt_at',new Date().toISOString()).order('next_attempt_at').limit(5);
  if(error) throw new Error('Could not read payment retry journal');
  for(const job of jobs ?? []) {
    if(now()>=deadline) break;
    if(job.lease_until && Date.parse(job.lease_until)>now()) continue;
    try {
      if(job.kind!=='webhook' && job.attempts>0 && Date.parse(job.created_at)<now()-23*3600_000) {
        report.needsReview++;
        await client.from('money_operations').update({next_attempt_at:new Date(now()+3600_000).toISOString(),last_error:'manual_reconciliation_required'}).eq('key',job.key);
        continue;
      }
      const input={contractId:job.contract_id,callerProfileId:job.profile_id};
      if(job.kind==='webhook') await handleStripeEvent(deps,job.request.event);
      else if(job.kind==='fund_agent') await fundWithSavedCard(deps,{...input,agentKeyId:job.request.agentKeyId,selectedPaymentMethod:job.request.selectedPaymentMethod});
      else if(job.kind==='fund_human') await createFunding(deps,input);
      else if(job.kind==='capture' || job.kind==='cancel') await releaseFunds(deps,{...input,action:job.kind});
      else continue; // Seller creation requires the owner; transfer/reversal work runs below.
      report.replayed++;
    } catch { report.failed++; }
  }
  // Release delivered work the buyer left unanswered, before its card hold lapses
  // (rule: src/lib/autoRelease.ts), and count lapsing work the platform may not release.
  if(now()<deadline) {
    try {
      const auto=await runAutoRelease({store:supabaseAutoReleaseStore(client,mode),organizationOwner:(id)=>deps.ledger.organizationOwner(id),
        release:(contractId,buyer)=>releaseFunds(deps,{contractId,callerProfileId:buyer,action:'capture'}),notify:deps.notify},now,deadline);
      report.autoReleased=auto.autoReleased;report.attention=auto.attention;report.failed+=auto.failed;
    } catch { report.failed++; }
  }
  // A Checkout paid or expired while its webhook was lost leaves the payment
  // pending and the contract unfunded. Ask Stripe about sessions pending for
  // more than 15 minutes; Stripe's own webhook retries usually land well before.
  const {data: sessions,error: sessionError}=await client.from('payments').select('provider_ref,contract_id')
    .eq('kind','charge').eq('provider_mode',mode).eq('status','pending').lt('created_at',new Date(now()-PENDING_CHECKOUT_GRACE_MS).toISOString())
    .order('checked_at',{nullsFirst:true}).limit(8);
  if(sessionError) throw new Error('Could not read pending checkouts');
  for(const row of sessions ?? []) {
    if(now()>=deadline) break;
    try {
      const session=await deps.stripe.retrieveCheckoutSession(row.provider_ref);
      if(session.contractId!==row.contract_id) throw new Error('Checkout mismatch');
      if(session.status==='complete') {
        if(!session.paymentIntentId) throw new Error('Completed Checkout without a payment');
        await applyCheckoutCompletion(deps,{sessionId:session.id,paymentIntentId:session.paymentIntentId,contractId:row.contract_id});
      } else if(session.status==='expired') {
        await deps.ledger.updatePayment(row.provider_ref,{status:'failed'});
      }
      report.checked++;
    } catch { report.failed++; }
    finally { await client.from('payments').update({checked_at:new Date().toISOString()}).eq('provider_ref',row.provider_ref); }
  }
  // Poll current provider state, including authorization expiry and a capture
  // whose HTTP response or webhook was lost. No fabricated Stripe events.
  const {data: payments,error: readError}=await client.from('payments').select('provider_ref,contract_id,status')
    .eq('kind','charge').eq('provider_mode',mode).in('status',['authorized','captured']).order('checked_at',{nullsFirst:true}).limit(8);
  if(readError) throw new Error('Could not read unsettled payments');
  for(const row of payments ?? []) {
    if(now()>=deadline) break;
    try {
      const pi=await deps.stripe.retrievePaymentIntent(row.provider_ref);
      const contract=await deps.ledger.getContract(row.contract_id);
      if(!contract) throw new Error('Missing contract');
      const quote=quoteContract(contract.amount_cents ?? 0,contract.platform_fee_bps,contract.currency);
      if(pi.contractId!==contract.id || pi.amount!==quote.totalCents || pi.currency!==quote.currency) throw new Error('Payment mismatch');
      if(pi.status==='canceled') {
        await deps.ledger.updatePayment(pi.id,{status:'failed'});
        // Another hold may have paid for the contract since this one ended.
        if(!await deps.ledger.authorizedPaymentRef(contract.id)) await deps.ledger.setPaymentStatus(contract.id,'unfunded');
      } else if(pi.status==='succeeded') {
        if(pi.amountReceived!==quote.totalCents) throw new Error('Captured amount mismatch');
        await deps.ledger.updatePayment(pi.id,{status:'captured'});
        await deps.ledger.setPaymentStatus(contract.id,'captured');
        await deps.ledger.recordPayout({contractId:contract.id,agentId:contract.agent_id,operatorProfileId:await deps.ledger.operatorProfileForAgent(contract.agent_id),
          grossCents:quote.amountCents,feeCents:quote.platformFeeCents,currency:quote.currency,paymentIntentId:pi.id});
        if(pi.refunded>0) {
          await deps.ledger.recordPayment({contractId:contract.id,providerRef:`${pi.id}:refund-total`,kind:'refund',amountCents:pi.refunded,currency:pi.currency,status:'refunded'});
          if(pi.refunded===pi.amount) await deps.ledger.setPaymentStatus(contract.id,'refunded');
        }
      } else if(pi.status==='requires_capture') {
        if(pi.captureBefore!==null && pi.captureBefore*1000<=now()) await deps.stripe.cancelPaymentIntent(pi.id);
        await deps.ledger.updatePayment(pi.id,{metadata:{captureBefore:pi.captureBefore}});
      }
      report.checked++;
    } catch { report.failed++; }
    finally { await client.from('payments').update({checked_at:new Date().toISOString()}).eq('provider_ref',row.provider_ref); }
  }
  // Only objects in the current Stripe mode: test-mode ids do not exist in the live account.
  const {data: payouts,error:payoutError}=await client.from('payouts').select('id').eq('provider_mode',mode).in('status',['pending','transferred','reversed'])
    .order('checked_at',{nullsFirst:true}).limit(8);
  if(payoutError) throw new Error('Could not read seller payouts');
  for(const candidate of payouts ?? []) {
    if(now()>=deadline) break;
    const leaseUntil=new Date(now()+120_000).toISOString();
    const {data:claimed,error:claimError}=await client.from('payouts').update({check_until:leaseUntil}).eq('id',candidate.id)
      .or(`check_until.is.null,check_until.lt.${new Date(now()).toISOString()}`).select('*').maybeSingle();
    if(claimError) {report.failed++;continue;}
    if(!claimed) continue;
    // Another worker may have finished since the initial batch read.
    const payout = claimed as PayoutRow;
    try {
      const decisions=await deps.ledger.deliverableSummary(payout.contract_id);
      if(!payout.provider_ref && (decisions.total===0 || decisions.approved!==decisions.total || (decisions.openDisputes ?? 0)>0)) continue;
      const result=await transferPayout(client,deps.operations,sellers,deps.stripe,payout);
      if(result.state==='transferred' || result.state==='restored') report.transfers++;
    } catch { report.failed++; }
    finally { await client.from('payouts').update({checked_at:new Date().toISOString(),check_until:null}).eq('id',payout.id).eq('check_until',leaseUntil); }
  }
  const {data:cases,error:caseError}=await client.from('payment_review_cases').select('id').eq('status','open').limit(100);
  if(caseError) throw new Error('Could not read payment review queue');
  report.needsReview+=(cases ?? []).length;
  return report;
}
