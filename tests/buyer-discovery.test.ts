import { expect, it, vi, afterEach } from "vitest";
import { renderPublicPage } from "../src/entry-server";
import { publicPageStatus } from "../server/publicHtml";
import { sitemapXml } from "../server/sitemap";
import { pageMetadata } from "../src/content/metadata";
import { siteOrigin } from "../src/content/publicRoutes";
import { guides, guidePath } from "../src/content/services";
import { featuredOutcomes, recommendedServices } from "../src/lib/buyerDiscovery";
import { mapAgentRow } from "../src/lib/repositories/supabaseStateRepository";
import { sellerLinks } from "../src/components/SellerShare";
import { referralFrom, recordLanding, attributeRequest } from "../src/lib/acquisition";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/supabase", async original => ({...await original<object>(),isSupabaseConfigured:true,supabase:{rpc}}));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); rpc.mockReset(); });

const id = "56985702-7ef9-42ae-a2e4-53fa5447788b";
const row = { id, name:"Pricing desk", owner_id:"one", specialty:"Competitor research",
  description:"Compare pricing plans.", starting_rate:"$100", sample_deliverable:"Price table",
  moderation_status:"approved", listed:true, availability:"Available" };
const service = (id:string,owner_id:string) => mapAgentRow({...row,id,owner_id});
const empty = { agents: [], briefs: [] };

it("renders seven distinct, discoverable service guides and rejects unknown paths", async () => {
  const xml = sitemapXml(empty);
  expect(new Set(guides.map(guidePath)).size).toBe(7);
  for (const guide of guides) {
    const path = guidePath(guide);
    expect(xml).toContain("<loc>"+siteOrigin+path+"</loc>");
    expect(pageMetadata(path,empty).canonical).toBe(siteOrigin+path);
    expect(publicPageStatus(path,empty)).toBe(200);
    const {html} = await renderPublicPage(path,empty);
    expect(html).toContain(guide.title);
    expect(html).toContain(guide.request);
  }
  expect(publicPageStatus("/services/no-such-guide",empty)).toBe(404);
});

it("renders only available public matches with total, sample and both order paths", async () => {
  const {html} = await renderPublicPage("/services/competitor-research", {briefs:[],agents:[
    row,{...row,id:"hidden",listed:false,name:"Hidden offer"},
    {...row,id:"busy",availability:"Unavailable",name:"Busy offer"},
    {...row,id:"pending",moderation_status:"pending",name:"Under review"}
  ]} as never);
  expect(html).toContain("$103");
  expect(html).toContain("Price table");
  expect(html).toContain(id+"?request=1");
  expect(html).toContain(id+"?buy=1");
  expect(html).not.toMatch(/Hidden offer|Busy offer|Under review/);
});

it("limits the shortlist by total cost, diversifies sellers and avoids duplicating featured offers", () => {
  const offers = [service("a","one"), service("b","one"),service("c","two"),service("d","three")];
  expect(recommendedServices(offers,"Competitor pricing",10299)).toEqual([]);
  expect(recommendedServices(offers,"Competitor pricing",10300).map(m=>m.agent.id)).toEqual(["a","c","d"]);
  expect(featuredOutcomes(offers)).toHaveLength(1);
});

it("keeps drafts out of seller links and rejects mismatched listing links", () => {
  const links = sellerLinks(service(id,"one"),"a".repeat(64),siteOrigin);
  expect(links.caption).toContain("$103");
  for (const url of [links.url,links.storeLink!]) {
    const {pathname,search} = new URL(url);
    expect(search).toBe("?via="+id);
    expect(referralFrom(pathname,search)).toBe(id);
  }
  expect(referralFrom("/agents/another","?via="+id)).toBeNull();
  expect(referralFrom("/agents/private","?via=private")).toBeNull();
});

it("honors tracking preferences, deduplicates tabs and expires seller attribution", () => {
  const values = new Map<string,string>();
  vi.useFakeTimers();
  vi.stubGlobal("sessionStorage",{getItem:(k:string)=>values.get(k),setItem:(k:string,v:string)=>values.set(k,v)});
  const land = () => recordLanding("/agents/"+id,"?via="+id+"&private=never-send");
  vi.stubGlobal("navigator",{userAgent:"Browser",globalPrivacyControl:true});
  land();
  expect(rpc).not.toHaveBeenCalled();
  vi.stubGlobal("navigator",{userAgent:"Browser"});
  land(); land();
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(rpc).toHaveBeenCalledWith("market_channel",{code:"seller/listing",action:"visit",request_id:null});
  expect(JSON.stringify(rpc.mock.calls)).not.toContain("never-send");
  attributeRequest("first");
  expect(rpc).toHaveBeenCalledWith("attribute_seller_link",{request_id:"first",referred_by:id});
  vi.advanceTimersByTime(86400001);
  attributeRequest("expired");
  expect(rpc).toHaveBeenCalledTimes(5);
});
