import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { agencyPrices, type Interval } from "../src/lib/agencyRates.js";
import { currentStripeMode } from "./stripeMode.js";

export const account = "acct_1RZLnXGOcsf8J09l";
export const product = "prod_agentexchange_agency_v1";
export const origin = "https://www.agentsexchange.ai";
export const billingPath = "/contracts/agency";
export const scope = "agentexchange_agency_v1";
export const requiredEvents = [
  "checkout.session.completed","checkout.session.expired","payment_intent.canceled","payment_intent.succeeded",
  "customer.subscription.created","customer.subscription.updated","customer.subscription.deleted",
  "invoice.paid","invoice.payment_failed","invoice.payment_action_required",
  "checkout.session.async_payment_succeeded","checkout.session.async_payment_failed",
  "charge.dispute.created","charge.dispute.closed","charge.refunded",
];
export const billingEvents = requiredEvents.filter(e=>!["checkout.session.completed","checkout.session.expired","payment_intent.canceled","payment_intent.succeeded"].includes(e));
export type Catalog = {monthly:string; yearly:string; portal:string; enabled:boolean};
export function billingStripe() {
  return new Stripe(process.env.STRIPE_SECRET_KEY!, {apiVersion:"2026-08-26.dahlia",timeout:5000,maxNetworkRetries:1});
}

export async function getCatalog(db:SupabaseClient):Promise<Catalog|null> {
  const {data,error}=await db.from("agency_catalog").select("monthly,yearly,portal,enabled")
    .eq("provider_mode",currentStripeMode()).maybeSingle();
  if(error) throw error;
  return data;
}
export const portalParams = {
  name:"AgentExchange Agency", metadata:{application:scope},
  business_profile:{headline:"Manage your AgentExchange Agency subscription", privacy_policy_url:origin+"/privacy",terms_of_service_url:origin+"/terms"},
  default_return_url:origin+billingPath,
  features:{
    invoice_history:{enabled:true},payment_method_update:{enabled:true},
    subscription_cancel:{enabled:true,mode:"at_period_end" as const},
    customer_update:{enabled:false},subscription_update:{enabled:false},
  },
};

export function priceParams(cadence:Interval) {
  return {product,lookup_key:scope+"_"+cadence,unit_amount:agencyPrices[cadence],currency:"usd",
    recurring:{ interval:cadence==="monthly"?"month" as const:"year" as const }};
}

// Run once via the authenticated production cron. A disabled row is an operator
// override. Do not re-enable it or reconfigure the shared account on later runs.
export async function setupCatalog(stripe:Stripe):Promise<Catalog> {
  const live=currentStripeMode()==="live";
  const platform=await stripe.accounts.retrieveCurrent();
  if(platform.id!==account || (live && !platform.charges_enabled)) throw new Error("platform");
  const endpoint=live ? await stripe.webhookEndpoints.retrieve("we_1UQeOBGOcsf8J09le71wGIFk") : null;
  if(live && (!endpoint?.livemode || endpoint.url!==origin+"/api/stripe-webhook" || endpoint.status!=="enabled")) throw new Error("endpoint");
  const item=await stripe.products.retrieve(product).catch(async (e:unknown)=>{
    if ((e as {code?:string}).code!=="resource_missing") throw e;
    return stripe.products.create({id:product,name:"AgentExchange Agency",metadata:{application:scope},
      statement_descriptor:"AGENTEXCHANGE"},{idempotencyKey:scope+"-product"});
  });
  if(!item.active || item.metadata.application!==scope || item.livemode!==live) throw new Error("product");
  async function price(cadence:Interval) {
    const params=priceParams(cadence);
    const matches=await stripe.prices.list({lookup_keys:[params.lookup_key],limit:1});
    const p=matches.data[0] ?? await stripe.prices.create(params,{idempotencyKey:params.lookup_key});
    if(p.product!==product || !p.active || p.livemode!==live || p.currency!=="usd" || p.type!=="recurring" ||
       p.unit_amount!==params.unit_amount || p.recurring?.interval!==params.recurring.interval ||
       p.recurring.interval_count!==1 || p.recurring.usage_type!=="licensed") throw new Error("price");
    return p.id;
  }
  const [monthly,yearly]=await Promise.all([price("monthly"),price("yearly")]);
  const configs=await stripe.billingPortal.configurations.list({active:true,limit:100});
  const config=configs.data.find(c=>c.metadata?.application===scope) ??
    await stripe.billingPortal.configurations.create(portalParams,{idempotencyKey:scope+"-portal"});
  if(!config.features.payment_method_update.enabled || !config.features.subscription_cancel.enabled ||
     config.features.subscription_cancel.mode!=="at_period_end" || config.features.subscription_update.enabled) throw new Error("portal");
  if(endpoint && !endpoint.enabled_events.includes("*")) {
    const enabled_events=Array.from(new Set([...endpoint.enabled_events,...requiredEvents]));
    if(enabled_events.length!==endpoint.enabled_events.length) {
      const updated=await stripe.webhookEndpoints.update(endpoint.id,{enabled_events:enabled_events as Stripe.WebhookEndpointUpdateParams['enabled_events']});
      if(!enabled_events.every(e=>(updated.enabled_events as string[]).includes(e))) throw new Error("events");
    }
  }
  return {monthly,yearly,portal:config.id,enabled:true};
}

export async function provisionAgency(db:SupabaseClient) {
  // Leave the marketplace running on Standard until the live key has billing access.
  // Existing subscribers are always reconciled independently of this setup flag.
  if(process.env.STRIPE_AGENCY_SETUP!=="true" || process.env.VERCEL_ENV!=="production" ||
     currentStripeMode()!=="live" || await getCatalog(db)) return;
  const config=await setupCatalog(billingStripe());
  const {error}=await db.from("agency_catalog").insert({...config,provider_mode:"live"});
  if(error && error.code!=="23505") throw error;
}
