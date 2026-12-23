import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { checkSellerBanks } from "../server/sellerBanks";

const {retrieve,list}=vi.hoisted(()=>({retrieve:vi.fn(),list:vi.fn()}));
vi.mock("stripe",()=>({default:class {
  v2={core:{accounts:{retrieve}}};
  payouts={list};
}}));
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();vi.clearAllMocks();});

it("skips payout history only for closed accounts and still records their disabled status",async()=>{
  vi.stubEnv("STRIPE_SECRET_KEY","rk_live_fixture");
  vi.stubEnv("VERCEL_ENV","production");
  vi.stubEnv("STRIPE_CONNECT_PAYOUT_HISTORY","true");
  retrieve.mockImplementation(async (id:string)=>({
    closed:id==="closed",configuration:{recipient:{capabilities:{stripe_balance:{
      stripe_transfers:{status:"active"},payouts:{status:id==="restricted"?"restricted":"active"}
    }}}}
  }));
  list.mockResolvedValue({data:[]});
  const saved: Record<string,unknown>={};
  const query={
    select(){return this;},or(){return this;},order(){return this;},
    limit(){return {data:["closed","restricted","ready"].map(stripe_account_id=>({stripe_account_id}))};},
    update(patch:unknown){return {eq(field:string,id:string){saved[id]=patch;return {error:null};}};}
  };
  const errors=vi.spyOn(console,"error").mockImplementation(()=>{});
  await checkSellerBanks({from:()=>query} as unknown as SupabaseClient);
  expect(list.mock.calls.map(call=>call[1].stripeAccount).sort()).toEqual(["ready","restricted"]);
  expect(saved).toMatchObject({
    closed:{live_transfers_ready:false,live_payouts_ready:false,bank_checked_at:expect.any(String)},
    restricted:{live_transfers_ready:true,live_payouts_ready:false},
    ready:{live_transfers_ready:true,live_payouts_ready:true},
  });
  expect(errors).not.toHaveBeenCalled();
});
