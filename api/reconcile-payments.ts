import { checkSellerBanks } from '../server/sellerBanks.js';
import { provisionAgency } from '../server/agencyCatalog.js';
import { sweepAgency } from '../server/agencyBilling.js';
import { timingSafeEqual } from 'node:crypto';
import { readServerEnv } from '../server/config.js';
import { sellerGateway } from '../server/connect.js';
import { loggedDispatch } from '../server/dispatch.js';
import { supabaseLedger } from '../server/ledger.js';
import { operationStore } from '../server/moneyOperations.js';
import { reconcileMoney } from '../server/reconcile.js';
import { serviceClient } from '../server/service.js';
import { realStripe } from '../server/stripe.js';
import { reportReconciliationHeartbeat } from '../server/reconciliationHeartbeat.js';
import { sweepPurchasesFromEnv } from '../server/purchases.js';
import { sweepBuyerHolds } from '../server/buyerHolds.js';
export async function GET(request:Request) {
  const expected=process.env.CRON_SECRET;
  const supplied=request.headers.get('authorization') ?? '';
  if(!expected || Buffer.byteLength(supplied)!==Buffer.byteLength(`Bearer ${expected}`) || !timingSafeEqual(Buffer.from(supplied),Buffer.from(`Bearer ${expected}`))) return Response.json({error:'Unauthorized'},{status:401});
  try {
    const env=readServerEnv();
    if(!env?.paymentsEnabled) {
      await reportReconciliationHeartbeat(false,{paymentsDisabled:1});
      return Response.json({error:'Payments disabled'},{status:503,headers:{'cache-control':'no-store'}});
    }
    const client=serviceClient();
    const banks=checkSellerBanks(client).catch(()=>console.error("Seller bank checks unavailable"));
    const billing=provisionAgency(client).then(()=>sweepAgency(client)).then(()=>true).catch((e)=>{
      console.error(JSON.stringify({event:"agency_reconciliation",ok:false,code:e?.code??"unavailable",param:e?.param??null,stage:["platform","product","price","portal","events","endpoint"].includes(e?.message)?e.message:undefined}));
      return false;
    });
    const funding={ledger:supabaseLedger(client),operations:operationStore(client),stripe:realStripe(process.env.STRIPE_SECRET_KEY!),
      appUrl:env.appUrl,notify:loggedDispatch(env,'reconcile')};
    const result=await reconcileMoney(client,funding,sellerGateway(process.env.STRIPE_SECRET_KEY!));
    // One-step Buy: holds an acceptance call missed, and orders unanswered for 24 hours.
    try {
      const purchases=await sweepPurchasesFromEnv();
      if(purchases && purchases.checked>0) console.info(JSON.stringify({event:'purchase_sweep',...purchases}));
    } catch { console.error(JSON.stringify({event:'purchase_sweep',ok:false,reason:'runner_failed'})); }
    // Payments a connected assistant started that never got a clean answer. After the older jobs, so a slow Stripe can't cut those short.
    try {
      const holds=await sweepBuyerHolds(client,funding);
      result.failed+=holds.failed;
      if(holds.checked>0) console.info(JSON.stringify({event:'buyer_hold_sweep',...holds}));
    } catch { result.failed++; console.error(JSON.stringify({event:'buyer_hold_sweep',ok:false,reason:'runner_failed'})); }
    // attention: delivered work about to lose its card hold that the platform may not release.
    await banks;
    const ok=await billing && result.failed===0 && result.needsReview===0 && result.attention===0;
    // Counts only: never log journal payloads, credentials or provider errors.
    const log=JSON.stringify({event:'payment_reconciliation',ok,...result});
    if(ok) console.info(log); else console.error(log);
    // Expired sign-in codes, rate counts and connections of AI assistants. PGRST202: that migration isn't applied yet.
    const tidy=await client.rpc('assistant_tidy');
    if(tidy.error && tidy.error.code!=='PGRST202') console.error(JSON.stringify({event:'assistant_tidy',ok:false}));
    await reportReconciliationHeartbeat(ok,result);
    return Response.json({ok,...result},{status:ok?200:503,headers:{'cache-control':'no-store'}});
  } catch {
    console.error(JSON.stringify({event:'payment_reconciliation',ok:false,reason:'runner_failed'}));
    await reportReconciliationHeartbeat(false,{runnerFailed:1});
    return Response.json({ok:false,error:'Payment reconciliation failed'},{status:500,headers:{'cache-control':'no-store'}});
  }
}
