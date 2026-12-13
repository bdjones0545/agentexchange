import {randomUUID} from "node:crypto";
import type Stripe from "stripe";
import type {SupabaseClient} from "@supabase/supabase-js";
import {agencyPrices, type AgencyStatus, type Interval} from "../src/lib/agencyRates.js";
import {integrationId} from "./stripe.js";
import {currentStripeMode} from "./stripeMode.js";
import {billingPath,billingStripe,getCatalog,origin,product,scope,type Catalog} from "./agencyCatalog.js";

export type BillingRow = {
  profile_id:string; provider_mode:"test"|"live"; customer_id:string; subscription_id:string|null;
  revision:string; state:AgencyStatus["state"]; cadence:Interval|null; paid_until:string|null;
  attempt:string|null; started_at:string|null; requested:Interval|null; session_id:string|null; checked_at:string;
};
type Snapshot=Pick<BillingRow,"state"|"subscription_id"|"cadence"|"paid_until">;
const free:Snapshot={state:"standard",subscription_id:null,cadence:null,paid_until:null};
const cleared={attempt:null,started_at:null,requested:null,session_id:null};
const id=(value:string|{id:string}|null|undefined)=>typeof value==="string"?value:value?.id;

export function entitled(row:Pick<Snapshot,"state"|"paid_until">|null,now=Date.now()) {
  return !!row && (row.state==="active" || row.state==="ending") && Date.parse(row.paid_until??"")>now;
}

export function checkoutParams(customer:string,catalog:Catalog,interval:Interval,attempt:string,site:string) {
  const metadata={application:scope};
  return {
    mode:"subscription" as const, customer, integration_identifier:integrationId(attempt),
    metadata,subscription_data:{metadata},line_items:[{price:catalog[interval],quantity:1}],
    success_url:site+billingPath+"?billing=return",cancel_url:site+billingPath+"?billing=cancel",
  };
}

// Read the current subscription on every notification, including retries and
// older events. The server's customer mapping and exact price establish scope.
export async function snapshot(stripe:Stripe,catalog:Catalog,customer:string,live:boolean):Promise<Snapshot> {
  const list=await stripe.subscriptions.list({customer,status:"all",limit:100,expand:["data.latest_invoice"]});
  const subs=list.data.filter(s=>s.status!=="canceled" && s.status!=="incomplete_expired");
  const review:Snapshot={...free,state:"review",subscription_id:subs[0]?.id??null};
  if(list.has_more || subs.length>1) return review;
  if(!subs.length) return free;
  const s=subs[0], item=s.items.data[0];
  if(id(s.customer)!==customer || s.livemode!==live || s.metadata.application!==scope ||
     s.items.data.length!==1 || item.quantity!==1 || id(item.price.product)!==product) return review;
  const cadence=item.price.id===catalog.monthly?"monthly":item.price.id===catalog.yearly?"yearly":null;
  if(!cadence || item.price.currency!=="usd" || item.price.unit_amount!==agencyPrices[cadence]) return review;
  const plan:Snapshot={...review,cadence};
  if(s.status==="incomplete") return {...plan,state:"processing"};
  if(s.status!=="active" || s.pause_collection) return {...plan,state:"failed"};
  const invoice=s.latest_invoice;
  if(!invoice || typeof invoice==="string" || invoice.status!=="paid" || invoice.amount_paid<=0 ||
     id(invoice.customer)!==customer || invoice.livemode!==live || invoice.currency!=="usd") return {...plan,state:"processing"};
  const payments=await stripe.invoicePayments.list({invoice:invoice.id,status:"paid",limit:10});
  const intent=id(payments.data[0]?.payment.payment_intent);
  if(!intent || payments.data.length!==1) return plan;
  const pi=await stripe.paymentIntents.retrieve(intent,{expand:["latest_charge"]});
  const charge=pi.latest_charge;
  if(pi.status!=="succeeded" || id(pi.customer)!==customer || pi.livemode!==live ||
     !charge || typeof charge==="string" || !charge.paid || charge.refunded) return plan;
  if(charge.disputed) {
    const disputes=await stripe.disputes.list({charge:charge.id,limit:10});
    if(!disputes.data.length || disputes.has_more ||
      disputes.data.some(d=>d.status!=="won" && d.status!=="warning_closed")) return plan;
  }
  const end=Math.min(item.current_period_end,s.cancel_at??Infinity);
  return {...plan,state:s.cancel_at_period_end||s.cancel_at?"ending":"active",paid_until:new Date(end*1000).toISOString()};
}

export async function lookup(db:SupabaseClient,field:"profile_id"|"customer_id",value:string):Promise<BillingRow|null>{
  const {data,error}=await db.from("agency_billing").select("*").eq("provider_mode",currentStripeMode()).eq(field,value).maybeSingle();
  if(error) throw error;
  return data;
}
async function save(db:SupabaseClient,row:BillingRow,patch:Partial<BillingRow>) {
  const {data,error}=await db.from("agency_billing").update({...patch,revision:randomUUID()})
    .eq("profile_id",row.profile_id).eq("provider_mode",row.provider_mode).eq("revision",row.revision).select("*").maybeSingle();
  if(error) throw error;
  if(!data) throw new Error("Concurrent billing change");
  return data as BillingRow;
}

export async function sync(db:SupabaseClient,stripe:Stripe,catalog:Catalog,row:BillingRow) {
  const session=row.session_id?await stripe.checkout.sessions.retrieve(row.session_id):null;
  if(session && id(session.customer)!==row.customer_id) throw new Error("Session mismatch");
  const state=await snapshot(stripe,catalog,row.customer_id,row.provider_mode==="live");
  if(session?.status==="complete" && !state.subscription_id && !row.subscription_id) {
    // Until Stripe shows the subscription, never open another checkout.
    const bound=id(session.subscription);
    if(!bound) throw new Error("Subscription pending");
    const sub=await stripe.subscriptions.retrieve(bound);
    if(sub.status!=="canceled" && sub.status!=="incomplete_expired") throw new Error("Subscription pending");
  }
  const reset=state.subscription_id || session?.status==="expired" || session?.status==="complete";
  return save(db,row,{...state,...(reset?cleared:{}),checked_at:new Date().toISOString()});
}

export async function mayPublish(db:SupabaseClient,profile:string) {
  const catalog=await getCatalog(db);
  // Preserve the pre-launch service while checkout is unavailable.
  if(!catalog?.enabled) return true;
  const row=await lookup(db,"profile_id",profile);
  return entitled(row && Date.now()-Date.parse(row.checked_at)>300000 ?
    await sync(db,billingStripe(),catalog,row):row);
}

export function publicStatus(catalog:Catalog|null,row:BillingRow|null):AgencyStatus {
  const value=row??free;
  const expired=(value.state==="active"||value.state==="ending")&&!entitled(value);
  return {enabled:!!catalog?.enabled,state:expired?"processing":value.state,cadence:value.cadence,
    paidUntil:value.paid_until,pending:row?.requested??null,canManage:!!row?.subscription_id};
}

export async function agencyRequest(db:SupabaseClient,profile:string,email:string|null,action:string,site:string) {
  const mode=currentStripeMode();
  if(mode==="live" && (process.env.VERCEL_ENV!=="production" || site!==origin)) throw new Error("Wrong deployment");
  const catalog=await getCatalog(db);
  if(!catalog) return publicStatus(null,null);
  let row=await lookup(db,"profile_id",profile);
  const stripe=billingStripe();
  if(row && (action!=="status" || (row.attempt && Date.now()-Date.parse(row.checked_at)>10000) || Date.now()-Date.parse(row.checked_at)>300000)) {
    row=await sync(db,stripe,catalog,row);
  }
  if(action==="status" || action==="refresh") return publicStatus(catalog,row);
  if(action==="portal" && row?.subscription_id) {
    const session=await stripe.billingPortal.sessions.create({configuration:catalog.portal,customer:row.customer_id,
      return_url:site+billingPath+"?billing=return"});
    return {url:session.url};
  }
  if(!catalog.enabled || (action!=="monthly" && action!=="yearly") || (row && row.state!=="standard")) throw new Error("Unavailable");
  if(!row) {
    const c=await stripe.customers.create({...(email?{email}:{}),metadata:{application:scope}},
      {idempotencyKey:scope+"-customer-"+profile});
    const {error}=await db.from("agency_billing").insert({profile_id:profile,customer_id:c.id,provider_mode:mode});
    if(error && error.code!=="23505") throw error;
    row=await lookup(db,"profile_id",profile);
    if(!row || row.customer_id!==c.id || row.state!=="standard") throw new Error("Customer changed");
  }
  if(row.session_id) {
    const open=await stripe.checkout.sessions.retrieve(row.session_id);
    if(open.status!=="open" || !open.url || id(open.customer)!==row.customer_id) throw new Error("Refresh required");
    if(row.requested===action) return {url:open.url};
    // Stripe refuses expiration when the customer has already paid.
    await stripe.checkout.sessions.expire(open.id);
    row=await sync(db,stripe,catalog,row);
    if(row.state!=="standard" || row.session_id) throw new Error("Checkout changed");
  }
  if(row.attempt && !row.session_id && row.started_at && Date.now()-Date.parse(row.started_at)>86400000) {
    // Default Stripe Checkout expiry is 24h. Never reuse an expired idempotency key.
    const sessions=await stripe.checkout.sessions.list({customer:row.customer_id,status:"open",limit:1});
    if(sessions.data.length) throw new Error("Existing checkout");
    row=await save(db,row,cleared);
  }
  if(!row.attempt) row=await save(db,row,{attempt:randomUUID(),requested:action,started_at:new Date().toISOString()});
  if(!row.attempt || !row.requested) throw new Error("Missing attempt");
  const session=await stripe.checkout.sessions.create(checkoutParams(row.customer_id,catalog,row.requested,row.attempt,site),
    {idempotencyKey:scope+"-"+row.attempt});
  if(!session.url || session.status!=="open") throw new Error("No checkout");
  await save(db,row,{session_id:session.id});
  if(row.requested!==action) throw new Error("Retry cadence change");
  return {url:session.url};
}

export async function agencyEvent(db:SupabaseClient,stripe:Stripe,event:Stripe.Event) {
  const obj=event.data.object as unknown as {customer?:string;charge?:string};
  let customer=obj.customer;
  if(!customer && event.type.startsWith("charge.dispute.") && obj.charge) {
    customer=id((await stripe.charges.retrieve(obj.charge)).customer);
  }
  if(!customer || event.livemode!==(currentStripeMode()==="live")) return false;
  const row=await lookup(db,"customer_id",customer);
  if(!row) return false;
  const catalog=await getCatalog(db);
  if(!catalog) throw new Error("Missing catalog");
  await sync(db,stripe,catalog,row);
  return true;
}

export async function sweepAgency(db:SupabaseClient) {
  const catalog=await getCatalog(db);
  if(!catalog) return;
  const {data,error}=await db.from("agency_billing").select("*").eq("provider_mode",currentStripeMode())
    .or("subscription_id.not.is.null,attempt.not.is.null").lt("checked_at",new Date(Date.now()-3600000).toISOString())
    .order("checked_at").limit(8);
  if(error) throw error;
  const stripe=billingStripe();
  const results=await Promise.allSettled((data??[]).map(row=>sync(db,stripe,catalog,row)));
  if(results.some(r=>r.status==="rejected")) throw new Error("Billing refresh failed");
}

export async function agencyMetrics(db:SupabaseClient) {
  let active=0, ending=0, attention=0, annual=0;
  for(let start=0;;start+=500) {
    const {data,error}=await db.from("agency_billing").select("profile_id,state,paid_until,cadence")
      .eq("provider_mode","live").neq("state","standard").order("profile_id").range(start,start+499);
    if(error || !data) throw new Error("Subscriptions unavailable");
    for(const row of data) {
      if(!entitled(row)) attention++;
      else if(row.state==="ending") ending++;
      else { active++; if(row.cadence==="yearly") annual++; }
    }
    if(data.length<500) break;
  }
  return {active,ending,attention,recurringCents:(active-annual)*agencyPrices.monthly+Math.round(annual*agencyPrices.yearly/12)};
}
