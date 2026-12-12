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
    const result=await reconcileMoney(client,{ledger:supabaseLedger(client),operations:operationStore(client),stripe:realStripe(process.env.STRIPE_SECRET_KEY!),
      appUrl:env.appUrl,notify:loggedDispatch(env,'reconcile')},sellerGateway(process.env.STRIPE_SECRET_KEY!));
    // attention: delivered work about to lose its card hold that the platform may not release.
    const ok=result.failed===0 && result.needsReview===0 && result.attention===0;
    // Counts only: never log journal payloads, credentials or provider errors.
    const log=JSON.stringify({event:'payment_reconciliation',ok,...result});
    if(ok) console.info(log); else console.error(log);
    // One-step Buy: holds an acceptance call missed, and orders unanswered for 24 hours.
    try {
      const purchases=await sweepPurchasesFromEnv();
      if(purchases && purchases.checked>0) console.info(JSON.stringify({event:'purchase_sweep',...purchases}));
    } catch { console.error(JSON.stringify({event:'purchase_sweep',ok:false,reason:'runner_failed'})); }
    await reportReconciliationHeartbeat(ok,result);
    return Response.json({ok,...result},{status:ok?200:503,headers:{'cache-control':'no-store'}});
  } catch {
    console.error(JSON.stringify({event:'payment_reconciliation',ok:false,reason:'runner_failed'}));
    await reportReconciliationHeartbeat(false,{runnerFailed:1});
    return Response.json({ok:false,error:'Payment reconciliation failed'},{status:500,headers:{'cache-control':'no-store'}});
  }
}
