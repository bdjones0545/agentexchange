import type Stripe from "stripe";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {fakeDb} from "./fakeSupabase";
import {agencyEvent,agencyMetrics,agencyRequest,checkoutParams,entitled,publicStatus,snapshot,sync,type BillingRow} from "../server/agencyBilling";
import {account,origin,priceParams,product,scope,setupCatalog,provisionAgency,portalParams} from "../server/agencyCatalog";

const env=vi.hoisted(()=>({stripe:{} as Stripe}));
vi.mock("../server/agencyCatalog.js",async importOriginal=>({
  ...await importOriginal<typeof import("../server/agencyCatalog")>(),billingStripe:()=>env.stripe,
}));
const catalog={provider_mode:"test",monthly:"price_m",yearly:"price_y",portal:"bpc_local",enabled:true};
const customer="cus_agency";
const until=new Date(Date.now()+86400000).toISOString();
const row:BillingRow={profile_id:"buyer",provider_mode:"test",customer_id:customer,state:"standard",paid_until:null,
  subscription_id:null,cadence:null,requested:null,attempt:null,started_at:null,session_id:null,revision:"r1",checked_at:new Date().toISOString()};
function fixture() {
  const invoice={customer,id:"in",amount_paid:4900,status:"paid",currency:"usd",livemode:false};
  const item={price:{id:catalog.monthly,product,currency:"usd",unit_amount:4900},quantity:1,current_period_end:Math.ceil(Date.parse(until)/1000)};
  const sub={customer,id:"sub",metadata:{application:scope},items:{data:[item]},latest_invoice:invoice,
    livemode:false,status:"active",cancel_at_period_end:false};
  const charge={id:"ch",paid:true,refunded:false,disputed:false};
  const list=vi.fn(async()=>({data:[sub]}));
  const create=vi.fn(async()=>({id:"cs_once",url:"https://checkout.stripe.com/demo",status:"open"}));
  const stripe={
    subscriptions:{list},invoicePayments:{list:async()=>({data:[{payment:{payment_intent:"pi"}}]})},
    paymentIntents:{retrieve:async()=>({customer,livemode:false,status:"succeeded",latest_charge:charge})},
    disputes:{list:async()=>({data:[{status:"needs_response"}]})},
    checkout:{sessions:{create,retrieve:async()=>({customer,...await createResult()})}},
  } as unknown as Stripe;
  async function createResult(){return {id:"cs_once",url:"https://checkout.stripe.com/demo",status:"open"};}
  env.stripe=stripe;
  const tables={agency_billing:[{...row}],agency_catalog:[catalog]};
  const db=fakeDb({tables});
  return {stripe,sub,invoice,charge,item,db,tables,list,create,read:()=>snapshot(stripe,catalog,customer,false)};
}
beforeEach(()=>vi.stubEnv("STRIPE_SECRET_KEY",""));
afterEach(()=>vi.unstubAllEnvs());

describe("Agency billing",()=>{
  it("keeps new users on Standard without creating a customer or starting checkout",async()=>{
    const f=fixture();
    f.tables.agency_billing.length=0;
    for(const action of ["status","refresh"]) {
      expect(await agencyRequest(f.db,"buyer",null,action,origin)).toMatchObject({
        enabled:true,state:"standard",pending:null,canManage:false,paidUntil:null,
      });
    }
    expect(f.tables.agency_billing).toHaveLength(0);
    expect(f.list).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
  });
  it("only creates recurring Checkout with the server price and a dedicated customer",()=>{
    for(const cadence of ["monthly","yearly"] as const){
      const params=checkoutParams(customer,catalog,cadence,"stable",origin);
      expect(params).toMatchObject({mode:"subscription",customer,line_items:[{price:catalog[cadence],quantity:1}]});
      expect(params.integration_identifier).toMatch(/_[a-z]{8}$/);
      expect(params).not.toHaveProperty("payment_method_types");
      expect(params.success_url).not.toContain("session_id");
    }
    expect(priceParams("monthly").unit_amount).toBe(4900);
    expect(priceParams("yearly").unit_amount).toBe(49000);
    expect(portalParams.features.subscription_cancel.mode).toBe("at_period_end");
  });
  it("leaves live setup off until explicitly enabled",async()=>{
    vi.stubEnv("VERCEL_ENV","production");
    vi.stubEnv("STRIPE_SECRET_KEY","rk_live_fixture");
    vi.stubEnv("STRIPE_AGENCY_SETUP",undefined);
    const f=fixture();
    await expect(provisionAgency(f.db)).resolves.toBeUndefined();
    expect(f.tables.agency_catalog).toEqual([catalog]);
  });
  it("rejects a different Stripe account before provisioning",async()=>{
    await expect(setupCatalog({accounts:{retrieveCurrent:async()=>({id:"other"})}} as unknown as Stripe)).rejects.toThrow("platform");
  });
  it("refuses an unrelated endpoint on the shared account",async()=>{
    vi.stubEnv("STRIPE_SECRET_KEY","sk_live_fixture");
    const update=vi.fn();
    const stripe={accounts:{retrieveCurrent:async()=>({id:account,charges_enabled:true})},
      webhookEndpoints:{retrieve:async()=>({livemode:true,status:"enabled",url:"https://other.example"}),update}};
    await expect(setupCatalog(stripe as unknown as Stripe)).rejects.toThrow("endpoint");
    expect(update).not.toHaveBeenCalled();
  });
  it("preserves existing webhook settings and adds the subscription events to only the expected destination",async()=>{
    vi.stubEnv("STRIPE_SECRET_KEY","sk_live_fixture");
    const endpoint={id:"we_live",livemode:true,status:"enabled",url:origin+"/api/stripe-webhook",enabled_events:["charge.refunded","payment_intent.succeeded"]};
    const update=vi.fn(async(id:string,params:object)=>({...endpoint,id,...params}));
    const stripe={accounts:{retrieveCurrent:async()=>({id:account,charges_enabled:true})},
      webhookEndpoints:{retrieve:async()=>endpoint,update},
      products:{retrieve:async()=>({active:true,metadata:{application:scope},livemode:true})},
      prices:{list:async({lookup_keys:[key]}:{lookup_keys:string[]})=>{
        const p=priceParams(key.endsWith("monthly")?"monthly":"yearly");
        return {data:[{...p,id:key,active:true,livemode:true,type:"recurring",recurring:{...p.recurring,interval_count:1,usage_type:"licensed"}}]};
      }},
      billingPortal:{configurations:{list:async()=>({data:[{...portalParams,id:"bpc"}]})}}};
    expect((await setupCatalog(stripe as unknown as Stripe)).enabled).toBe(true);
    expect(update).toHaveBeenCalledWith(endpoint.id,{enabled_events:expect.arrayContaining([
      "payment_intent.succeeded","charge.refunded","invoice.paid","customer.subscription.deleted","invoice.payment_failed"])});
  });
  it("requires paid, active and in-period status and retains access through the cancellation date",async()=>{
    const f=fixture();
    expect(entitled(await f.read())).toBe(true);
    f.sub.cancel_at_period_end=true;
    expect((await f.read()).state).toBe("ending");
    f.item.current_period_end=1;
    expect(entitled(await f.read())).toBe(false);
    f.sub.status="canceled";
    expect((await f.read()).state).toBe("standard");
  });
  it("blocks failed and unpaid renewals and restores a recovered payment",async()=>{
    const f=fixture();
    f.sub.status="past_due";
    expect((await f.read()).state).toBe("failed");
    f.sub.status="active";f.invoice.status="open";
    expect(entitled(await f.read())).toBe(false);
    f.invoice.status="paid";
    expect(entitled(await f.read())).toBe(true);
    f.charge.refunded=true;
    expect(entitled(await f.read())).toBe(false);
    f.charge.refunded=false;f.charge.disputed=true;
    expect(entitled(await f.read())).toBe(false);
  });
  it("does not trust a different customer, mode, price or product",async()=>{
    for(const mutate of [(f:ReturnType<typeof fixture>)=>f.sub.customer="other",f=>f.sub.livemode=true,
      f=>f.item.price.id="price_unrelated",f=>f.item.price.product="prod_other",f=>f.item.price.unit_amount=1]){
      const f=fixture();mutate(f);expect(entitled(await f.read())).toBe(false);
    }
  });
  it("ignores unrelated events and re-reads Stripe when old events arrive again",async()=>{
    const f=fixture();
    const event=(id:string)=>({type:"invoice.paid",livemode:false,data:{object:{customer:id}}} as unknown as Stripe.Event);
    expect(await agencyEvent(f.db,f.stripe,event("unrelated"))).toBe(false);
    expect(f.list).not.toHaveBeenCalled();
    expect(await agencyEvent(f.db,f.stripe,event(customer))).toBe(true);
    expect(f.tables.agency_billing[0].state).toBe("active");
    f.sub.status="canceled";
    await agencyEvent(f.db,f.stripe,event(customer));
    expect(f.tables.agency_billing[0].state).toBe("standard");
  });
  it("won't let an older writer overwrite a newer snapshot",async()=>{
    const f=fixture();
    await sync(f.db,f.stripe,catalog,{...row});
    await expect(sync(f.db,f.stripe,catalog,{...row})).rejects.toThrow("Concurrent");
  });
  it("resumes an unpaid session and refuses a duplicate subscription",async()=>{
    const f=fixture(); f.list.mockResolvedValue({data:[]});
    await agencyRequest(f.db,"buyer",null,"monthly",origin);
    await agencyRequest(f.db,"buyer",null,"monthly",origin);
    expect(f.create).toHaveBeenCalledTimes(1);
    const paid=fixture();
    await expect(agencyRequest(paid.db,"buyer",null,"yearly",origin)).rejects.toThrow();
    expect(paid.create).not.toHaveBeenCalled();
  });
  it("returns plan data without provider identifiers and counts only renewing live plans in MRR",async()=>{
    expect(JSON.stringify(publicStatus(catalog,row))).not.toMatch(/cus_|price_|buyer|bpc_/);
    const active={...row,provider_mode:"live",state:"active",paid_until:until,cadence:"monthly"};
    const db=fakeDb({tables:{agency_billing:[active,{...active,cadence:"yearly"},{...active,state:"ending"},
      {...active,state:"failed"},{...active,provider_mode:"test"}]}});
    expect(await agencyMetrics(db)).toEqual({active:2,ending:1,attention:1,recurringCents:8983});
  });
});
