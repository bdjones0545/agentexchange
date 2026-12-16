import { afterEach, expect, it, vi } from "vitest";
import { campaignUrl, channelFor, channelLabel, shouldReplaceChannel } from "../src/lib/channels";
import { conversion, nextExperiment, rankedChannels, weeklyBrief } from "../src/lib/growth";
import { progress, forget, remember, restore } from "../src/lib/recovery";
import { replyTime } from "../src/components/ListingRecord";
import { customReorder, reorderOffer } from "../src/lib/reorder";
import { mapAgentRow, mapContractRow, mapHireRequestRow, mapOpportunityRow } from "../src/lib/repositories/supabaseStateRepository";

afterEach(()=>{vi.unstubAllGlobals(); vi.useRealTimers();});

it("keeps private text scoped to a single tab, buyer, service and form",()=>{
  vi.useFakeTimers();
  const storage=()=>{const values=new Map<string,string>();return {
    values,getItem:(k:string)=>values.get(k),setItem:(k:string,v:string)=>values.set(k,v),removeItem:(k:string)=>values.delete(k)
  }};
  const persistent=storage();
  vi.stubGlobal("localStorage",persistent);
  vi.stubGlobal("sessionStorage",storage());
  vi.stubGlobal("window",{dispatchEvent:vi.fn()});
  remember("buyer","a","request","offer",{organization:"Secret",note:"Sensitive",title:"Proposal",offer:"95"});
  expect([...persistent.values.values()].join("")).not.toMatch(/Secret|Sensitive|Proposal|"offer":"95"/);
  expect(restore("buyer","a","request")?.note).toBe("Sensitive");
  expect(restore("other","a","request")).toBeUndefined();
  expect(restore("buyer","b","request")).toBeUndefined();
  expect(restore("buyer","a","buy")).toBeUndefined();
  vi.advanceTimersByTime(1800001);
  expect(restore("buyer","a","request")).toBeUndefined();
  expect(progress("buyer")?.stage).toBe("offer");
  vi.advanceTimersByTime(7*86400000);
  expect(progress("buyer")).toBeNull();
  remember("buyer","b","buy","card",{organization:"Saved",note:"Order"});
  forget("buyer","a");
  expect(progress("buyer")?.listing).toBe("b");
  forget("buyer");
  expect(progress("buyer")).toBeNull();
  expect(restore("buyer","b","buy")).toBeUndefined();
});

it("uses only bounded campaign labels and never stores referrer paths",()=>{
  const path="/services/ai-evaluation-review";
  const url=new URL(campaignUrl("workforcio",4,path));
  expect(channelFor(path,url.search,"",false)).toBe("workforcio-04/ai-evaluation-review");
  expect(channelLabel("partner-15/seo-audit")).toBe("Partner #15 · SEO audits");
  expect(channelFor(path,"?utm_source=partner&utm_campaign=secret@example.com","https://www.google.com/search?q=private",false)).toBe("search/ai-evaluation-review");
  expect(channelFor("/agents/private","?q=secret","https://other.example/hidden",true)).toBe("seller/listing");
  expect(channelFor("/","?q=private","https://other.example/secret",false)).toBe("referral/home");
  expect(campaignUrl("partner",100,"/")).toBe("");
  expect(campaignUrl("partner",7,"/contracts/private")).toBe("");
});

it("uses complete weeks and keeps estimates separate from revenue",()=>{
  const week={from:"2026-12-01",to:"2026-12-07",totals:{paid:2,visit:23,first:1,fees:980},rows:[
    {channel:"direct/home",visit:23},{channel:"partner-01/home",paid:2,first:1,fees:980}
  ]};
  const previous={...week,totals:{fees:300},rows:[]};
  const brief=weeklyBrief({week,month:{...week,totals:{fees:99999}},previous});
  expect(conversion({paid:4,requests:3,converted:1})).toBe("33.3%");
  expect(conversion({paid:4})).toBe("—");
  expect(rankedChannels(week)[0].channel).toBe("partner-01/home");
  expect(brief).toContain("$9.80 gross fees vs $3");
  expect(brief).not.toContain("$999.99");
  expect(nextExperiment({retry:1})).toMatch(/failed submissions/);
  expect(nextExperiment({visit:4,start:2,card:2})).toMatch(/card setup/);
  expect(nextExperiment({})).toMatch(/No tracked visits/);
});

it("shows response durations in readable units",()=>{
  expect([1,125,1440,2880].map(replyTime)).toEqual(["1 min","2 hr","1 day","2 days"]);
});

it("repeats only the buyer's final accepted private scope and offer",()=>{
  const agent=mapAgentRow({id:"listing",owner_id:"seller",listed:true,moderation_status:"approved",starting_rate:"$90"});
  const brief=mapOpportunityRow({id:"brief",title:"Custom: Check pricing",description:"Final agreed scope",owner_id:"buyer",organization_id:"org",private_agent_id:"listing",status:"closed"});
  const request=mapHireRequestRow({id:"req",owner_id:"buyer",agent_id:"listing",status:"accepted",opportunity_id:"brief"},new Map());
  const contract=mapContractRow({id:"c",source_id:"req",source_type:"hire-request",organization_id:"org",organization_name:"Studio",agent_id:"listing",status:"Completed",amount_cents:42000,payment_status:"paid_out"});
  const context={contract,buyerId:"buyer",agents:[agent],briefs:[brief],requests:[request],hasDispute:false};
  expect(customReorder(context)).toMatchObject({title:"Check pricing",scope:"Final agreed scope",amount:42000});
  expect(reorderOffer(context)).toBeNull();
  for(const changes of [{buyerId:"other"},{hasDispute:true},{agents:[{...agent,availability:"Unavailable" as const}]},
    {briefs:[{...brief,privateAgentId:undefined}]},{briefs:[{...brief,privateAgentId:"other"}]},
    {contract:{...contract,paymentStatus:"refunded" as const}},{requests:[{...request,ownerId:"other"}]}]){
    expect(customReorder({...context,...changes})).toBeNull();
  }
});

it("distinguishes tagged and untagged GitHub traffic without retaining paths",()=>{
  const url = new URL(campaignUrl("github",1,"/buy"));
  expect(channelFor("/buy",url.search,"",false)).toBe("github-01/catalog");
  expect(channelFor("/pricing",url.search,"",false)).toBe("github-01/pricing");
  expect(channelFor("/for-agents",url.search,"",false)).toBe("github-01/developers");
  expect(channelFor("/","","https://github.com/private/repo",false)).toBe("github-00/home");
  expect(channelFor("/","","https://fakegithub.com/private",false)).toBe("referral/home");
  expect(channelFor("/","?utm_source=github&utm_campaign=private","",false)).toBe("direct/home");
  expect(shouldReplaceChannel("github-00/listing")).toBe(false);
  expect(shouldReplaceChannel("github-01/catalog")).toBe(true);
  expect(channelLabel("github-02/catalog")).toBe("GitHub #02 · catalog");
});
