import type {SupabaseClient} from "@supabase/supabase-js";
import {sellerGateway} from "./connect.js";
import {billingStripe} from "./agencyCatalog.js";
import {currentStripeMode} from "./stripeMode.js";

// Stripe may combine many transfers in one bank payout. Read the connected
// account independently of the contract ledger. Never initiate a bank payout.
export async function checkSellerBanks(db:SupabaseClient) {
  if(process.env.VERCEL_ENV!=="production" || currentStripeMode()!=="live") return;
  const {data,error}=await db.from("seller_accounts").select("stripe_account_id")
    .or("bank_checked_at.is.null,bank_checked_at.lt."+new Date(Date.now()-3600000).toISOString())
    .order("bank_checked_at",{nullsFirst:true}).order("profile_id").limit(8);
  if(error) throw error;
  const stripe=billingStripe();
  const seller=sellerGateway(process.env.STRIPE_SECRET_KEY!);
  const checks=await Promise.allSettled((data??[]).map(async row=>{
    const account=row.stripe_account_id;
    const observed=new Date().toISOString();
    let ready=null;
    try {
      ready=await seller.readiness(account);
      // Transfer readiness is available even without connected-account Payouts Read.
      if(ready.closed || process.env.STRIPE_CONNECT_PAYOUT_HISTORY!=="true") return;
      const payouts=await stripe.payouts.list({limit:5},{stripeAccount:account});
      await Promise.all(payouts.data.filter(p=>p.livemode).map(async p=>{
        const {error}=await db.rpc("observe_bank_payout",{
          p_account:account,p_payout:p.id,p_amount:p.amount,p_currency:p.currency,p_status:p.status,
          p_automatic:p.automatic,p_arrival:new Date(p.arrival_date*1000).toISOString(),
          p_failure:p.failure_code??null,p_observed:observed,
        });
        if(error) throw error;
      }));
    } finally {
      const {error}=await db.from("seller_accounts").update({
        live_transfers_ready:ready?.transfers??null,live_payouts_ready:ready?.payouts??null,bank_checked_at:observed,
      }).eq("stripe_account_id",account);
      if(error) throw error;
    }
  }));
  const failed=checks.filter(c=>c.status==="rejected").length;
  if(failed) console.error(JSON.stringify({event:"seller_bank_checks",failed}));
}
