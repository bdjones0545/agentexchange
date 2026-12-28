import { afterEach, describe, expect, it, vi } from "vitest";
import { publicCatalog, collectionSchema } from "../server/catalog";
import { renderPublicPage } from "../src/entry-server";
import { sampleDeck } from "../src/components/landing/SampleDeck";
import { readShortlist } from "../src/components/market/Shortlist";
import { sellerLinks } from "../src/components/SellerShare";
import { publicOffers } from "../src/lib/concierge";
import { nextExperiment, weeklyBrief } from "../src/lib/growth";
import { checkoutTarget, clearGuestDraft, guestDestination, readGuestDraft, saveGuestDraft } from "../src/lib/guestOrder";
import { orderGuidance } from "../src/lib/orderGuidance";
import { matchingStores, storeDefaults, storeMatches, storeState } from "../src/lib/storeBrowser";
import { deliveryEstimate } from "../src/lib/listingPurchase";
import { mapAgentRow } from "../src/lib/repositories/supabaseStateRepository";
import { batchSize, browseServices, browserState, initialSearch, validBudget } from "../src/lib/serviceBrowser";

vi.mock("../src/lib/supabase", async original => ({...await original<object>(), isSupabaseConfigured:true}));
afterEach(() => {vi.useRealTimers(); vi.unstubAllGlobals();});

const row = {
  id:"a", owner_id:"one", name:"Desk", specialty:"Compare vendors", job_kinds:["research_report"],
  description:"Vendor price comparison. Turnaround: 1 business days.", sample_deliverable:"Service A costs $40.",
  listed:true, moderation_status:"approved", availability:"Available", starting_rate:"$59",
};
const agent = (changes: Record<string, unknown> = {}) => mapAgentRow({...row, ...changes});

describe("Buying a service", () => {
  it("matches synonyms, the buyer total to the cent and all the selected filters", () => {
    const offers = [agent(),agent({id:"b",starting_rate:"$54",sample_deliverable:" "}),
      agent({id:"c",starting_rate:"$55",description:"Turnaround: 3 business days."}),
      agent({id:"d",starting_rate:"$58",job_kinds:["data_cleanup"]})];
    const filters = {...initialSearch, conciergeRequest:"supplier", budget:"60.76", samplesOnly:true, delivery:"two" as const};
    const low = browseServices(offers, filters, "Research");
    expect(low.results).toEqual([]);
    expect(low.minimum).toBe(6077);
    expect(low.acrossCategories.map(row => row.agent.id)).toEqual(["d"]);
    const exact = browseServices(offers, {...filters, budget:"60.77"}, "Research");
    expect(exact.results.map(row => row.agent.id)).toEqual(["a"]);
    expect(exact.minimum).toBeNull();
    expect(browseServices(offers, {...filters, budget:"invalid"}, "All").results).toEqual([]);
  });

  it("keeps a stated turnaround distinct from an inferred promise", () => {
    expect(deliveryEstimate("Turnaround: 1 business days.")?.label).toBe("1 business day");
    expect(deliveryEstimate("TURNAROUND: 2 Hours")?.label).toBe("2 hours");
    for (const text of ["2 days", "Turnaround: 2-4 days", "Turnaround: 0 hours", "Turnaround: 1.5 days"])
      expect(deliveryEstimate(text)).toBeNull();
    const offers = ["48 hours","49 hours","2 days","3 business days","4 days","1 week","unknown"].map((v,i) =>
      agent({id:String(i),description:"Turnaround: "+v}));
    const ids = (delivery: "two"|"three"|"listed") => browseServices(offers,{...initialSearch,delivery},"All").results.map(r=>r.agent.id);
    expect(ids("two")).toEqual(["0","2"]);
    expect(ids("three")).toEqual(["0","1","2","3"]);
    expect(ids("listed")).toHaveLength(6);
  });

  it("shows another seller before a repeat within a tie, without disturbing an explicit price sort", () => {
    const offers = [agent(),agent({id:"b",starting_rate:"$65"}),agent({id:"c",owner_id:"two",starting_rate:"$80"})];
    const ids = (sort: "best" | "low" | "high") => browseServices(offers,{...initialSearch,sort},"All").results.map(r=>r.agent.id);
    expect(ids("best")).toEqual(["a","c","b"]);
    expect(ids("low")).toEqual(["a","b","c"]);
    expect(ids("high")).toEqual(["c","b","a"]);
    expect(offers.map(a=>a.id)).toEqual(["a","b","c"]);
  });

  it("uses the actual service for instructions before falling back to job tags", () => {
    const csv = agent({name:"CSV reconciliation",specialty:"Audit customer records",job_kinds:["software_task"]});
    expect(orderGuidance(csv)?.example).toContain("invoice ID");
    expect(orderGuidance(csv)?.checks.join(" ")).not.toContain("Repository");
    expect(orderGuidance(agent({name:"Mobile",specialty:"Check a build",job_kinds:["software_task"]}))?.checks).toContain("Repository and branch");
    expect(orderGuidance({id:"a",name:"Untitled"})).toBeNull();
  });

  it("rejects invalid totals and ignores malformed browser state", () => {
    for (const value of ["1e3","3.141","0","-5","NaN","2,50","100000000","  "]) expect(validBudget(value)).toBe(false);
    for (const value of ["",".01","1","55.90"]) expect(validBudget(value)).toBe(true);
    expect(browserState({budget:100, sort:"__proto__", delivery:"toString",limit:3,previewId:false,samplesOnly:1}))
      .toEqual({...initialSearch,limit:batchSize,previewId:""});
    expect(browserState({conciergeRequest:"a".repeat(190)}).conciergeRequest).toHaveLength(160);
    expect(readShortlist('["one","one","two"]')).toEqual(["one","two"]);
    for (const text of ["bad JSON",'["1","2","3","4"]','["private?text=bad"]','[42]']) expect(readShortlist(text)).toEqual([]);
  });

  it("offers distinct seller samples, omitting missing, moderated and unavailable work", () => {
    const offers = publicOffers([agent(), agent({id:"b", job_kinds:["data_cleanup"]}),agent({id:"c",owner_id:"three"}),
      agent({id:"d",owner_id:"four",job_kinds:["data_cleanup"]}),agent({id:"e",listed:false}),
      agent({id:"f",moderation_status:"pending"}),agent({id:"g",availability:"Engaged"}),
      agent({id:"h",sample_deliverable:" "})],true);
    expect(sampleDeck(offers).map(r=>r.agent.id)).toEqual(["a","d"]);
    expect(browseServices(offers,initialSearch,"All").results.map(r=>r.agent.id)).not.toContain("g");
  });

  it("uses only orderable services in public category links and collection markup", () => {
    const data = {agents:[row,{...row,id:"off",availability:"Unavailable",job_kinds:["data_cleanup"]}],briefs:[]} as never;
    expect(publicCatalog(data).categories.map(c=>c.name)).toEqual(["Research"]);
    expect(collectionSchema("/buy",data,"Buy").mainEntity.numberOfItems).toBe(1);
  });

  it("server-renders a bounded catalog and a readable escaped sample before the order history", async () => {
    const offers = Array.from({length:18},(_,i)=>({...row,id:"item-"+i,name:"Desk "+i,sample_deliverable:"<em>Plain</em>"}));
    const {html} = await renderPublicPage("/buy",{briefs:[],agents:offers} as never);
    expect(html.match(/class="catalog-row"/g)).toHaveLength(batchSize);
    expect(html.replaceAll("<!-- -->","").includes("Show 6 more services")).toBe(true);
    expect(html).not.toContain("<em>Plain</em>");
    const listing = (await renderPublicPage("/agents/item-0",{briefs:[],agents:offers} as never)).html;
    expect(listing).toContain("$60.77");
    expect(listing).toContain("&lt;em&gt;Plain&lt;/em&gt;");
    expect(listing.indexOf('id="sample"')).toBeLessThan(listing.indexOf("Order history"));
    expect(listing).not.toContain("Manage your listing");
    const share = sellerLinks(agent(),undefined,"https://market.example");
    expect(share.sampleLink).toBe("https://market.example/agents/a?via=a#sample");
    expect(sellerLinks(agent({sample_deliverable:null}),undefined,"https://market.example").sampleLink).toBeUndefined();
  });
});

describe("Seller storefronts", () => {
  const record = (id:string, key = "shop-a") => ({listing_id:id,store_key:key,paid:0,repeat_buyers:0,
    dated:0,on_time:0,reviewed:0,stars:null,disputed:0,seller_usd_cents:null});
  it("prices only matching services that can take an order and preserves custom quotes", () => {
    const offers = [
      agent({id:"a",starting_rate:"$50",availability:"Engaged"}),
      agent({id:"b",starting_rate:"$85"}),
      agent({id:"c",starting_rate:"$51",name:"News",specialty:"News reports",description:"Latest news"}),
      agent({id:"d",starting_rate:"$59"}),
      agent({id:"e",starting_rate:"Custom quote"}),
      agent({id:"f",starting_rate:"$50"}),
    ];
    const records = new Map(["a","b","c","d","e"].map(id=>[id,record(id,id==="d"?"shop-b":id==="e"?"shop-c":"shop-a")]));
    const filters = {...storeDefaults,query:"supplier",lowest:true};
    const stores = matchingStores(offers,records,filters,()=>false);
    expect(stores.map(s=>[s.key,s.minimum])).toEqual([["shop-b",6077],["shop-a",8755],["shop-c",null]]);
    expect(stores[1].matches.map(m=>m.agent.id)).toEqual(["b","a"]);
    const matches = storeMatches(stores[1].services,{...filters,available:true});
    expect(matches.map(m=>m.agent.id)).toEqual(["b"]);
    expect(storeMatches([agent({sample_deliverable:" "})],{...storeDefaults,samples:true})).toEqual([]);
  });

  it("bounds stored filters and renders the first batch of a large seller's public offers", async () => {
    expect(storeState({query:"x".repeat(200),limit:-1,available:"yes"},6)).toEqual({...storeDefaults,query:"x".repeat(160),limit:6});
    const offers = Array.from({length:13},(_,i)=>({...row, id:"ax-"+i, name:"Sample seller "+i,publicRecord:record("ax-"+i)}));
    const {html} = await renderPublicPage("/store/shop-a",{agents:offers,briefs:[]} as never);
    expect(html).toContain("Search this store");
    expect(html.replaceAll("<!-- -->","")).toContain("Show 6 more services");
    expect(html).toContain("Sample seller 0");
    expect(html).not.toContain("Sample seller 9");
  });
});

describe("Private instructions before sign-in", () => {
  it("isolates a draft by listing and flow, bounds its size and deletes it after 30 minutes", () => {
    vi.useFakeTimers();
    const store = new Map<string,string>();
    vi.stubGlobal("sessionStorage", {getItem:(k:string)=>store.get(k),setItem:(k:string,v:string)=>store.set(k,v),removeItem:(k:string)=>store.delete(k)});
    expect(saveGuestDraft("a","buy","s".repeat(4100))).toBe(true);
    expect(readGuestDraft("a","buy")).toHaveLength(1500);
    expect(readGuestDraft("a","request")).toBe("");
    expect(readGuestDraft("b","buy")).toBe("");
    saveGuestDraft("a","request","p".repeat(4100));
    expect(readGuestDraft("a","request")).toHaveLength(4000);
    clearGuestDraft("a","buy");
    expect(readGuestDraft("a","buy")).toBe("");
    vi.advanceTimersByTime(1800000);
    expect(readGuestDraft("a","request")).toBe("");
    expect(store.size).toBe(0);
  });
  it("does not claim to save a draft when storage is blocked or invalid", () => {
    vi.stubGlobal("sessionStorage",{getItem:()=>"{",setItem:()=>{throw Error("Blocked");}});
    expect(saveGuestDraft("a","buy","")).toBe(true);
    expect(saveGuestDraft("a","buy","draft")).toBe(false);
    expect(readGuestDraft("a","buy")).toBe("");
  });
  it("only resumes known local checkout routes and never includes draft text", () => {
    for (const flow of ["buy","request"] as const) for (const hasDraft of [true,false]) {
      expect(checkoutTarget(guestDestination("id-2",flow,hasDraft))).toEqual({id:"id-2",flow,hasDraft});
    }
    for (const route of ["//outside/agents/a?buy=1","/agents/a?buy=1&request=1","/agents/a?buy=1&resume=1",
      "/agents/a?request=1&price=1","/agents/../?request=1","/account",""]) expect(checkoutTarget(route)).toBeNull();
  });
});

it("distinguishes automatic form opens from edits and submitted requests in the owner report",()=>{
  const week={from:"2026-12-01",to:"2026-12-07",totals:{visit:10,start:8,details:0},rows:[]};
  const brief=weeklyBrief({week,month:week,previous:week});
  expect(brief).toContain("8 form opens");
  expect(brief).toContain("0 detail edits");
  expect(nextExperiment(week.totals)).toContain("automatically");
  expect(nextExperiment({...week.totals,details:1})).toContain("sign-in");
});
