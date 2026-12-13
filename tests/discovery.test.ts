import {it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {publicCatalog} from "../server/catalog";
import {sitemapXml} from "../server/sitemap";
import {publicDocument, publicPageStatus} from "../server/publicHtml";
import {pageMetadata} from "../src/content/metadata";
import {siteOrigin} from "../src/content/publicRoutes";
import type {PublicAgent} from "../server/publicData";

const key="a".repeat(64);
const service: PublicAgent = {
 id:"sample", name:"Market review", specialty:"Pricing", description:"Scope", availability:"Available",
 listed:true, verification_status:"Unverified", moderation_status:"approved", updated_at:"2026-12-10",
 starting_rate:"$450", job_kinds:["research_report"], sample_deliverable:"Example", skills:["pricing"],
 publicRecord:{listing_id:"sample",store_key:key,paid:2,repeat_buyers:1,on_time:1,dated:1,reviewed:0,
 stars:null, disputed:0,seller_usd_cents:987654}
};
const data={agents:[service,{...service,id:"other",starting_rate:null}],briefs:[]};
it("publishes only reviewed public services, with exact buyer costs and no seller finances",()=>{
 const catalog=publicCatalog({agents:[...data.agents,{...service,id:"paused",listed:false},
  {...service,id:"fixture",name:"[test] service"},{...service,id:"hidden",moderation_status:"pending"}],briefs:[]});
 expect(catalog.count).toBe(2);
 expect(catalog.services[0]).toMatchObject({price:{priceCents:45000,totalCents:46350,buyerFeeCents:1350},
   history:{paidOrders:2,rating:null}, storeUrl:siteOrigin+"/store/"+key,hasSample:true});
 expect(catalog.services[1].price).toBeNull();
 expect(JSON.stringify(catalog)).not.toMatch(/987654|seller_usd_cents|owner_id|sample_deliverable/);
});
it("indexes populated categories and storefronts once and rejects empty or unknown categories",()=>{
 const xml=sitemapXml(data);
 for (const path of ["/stores","/store/"+key,"/buy/research"]) {
   expect(xml.split("<loc>"+siteOrigin+path+"</loc>")).toHaveLength(2);
   expect(publicPageStatus(path,data)).toBe(200);
   expect(pageMetadata(path,data).noindex).toBeUndefined();
 }
 for (const path of ["/buy/dev","/buy/nothing","/store/unknown"]) expect(publicPageStatus(path,data)).toBe(404);
 expect(xml).not.toContain("/buy/dev");
});
it("renders the category and price in crawlable HTML without seller earnings",()=>{
 const html=(path:string)=>publicDocument('<head></head><div id="root"></div>',path,data,{html:"",initialState:{}});
 expect(html("/buy/research")).toContain('"numberOfItems":1');
 expect(html("/stores")).toContain(siteOrigin+"/store/"+key);
 expect(html("/agents/sample")).toContain('"price":"463.50"');
 expect(html("/agents/other")).not.toContain('"@type":"Offer"');
 expect(html("/store/"+key)).not.toMatch(/seller_usd_cents|987654/);
});
it("advertises real discovery routes to browsers and agents",()=>{
 const read=(p:string)=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
 const rewrites=JSON.parse(read("vercel.json")).rewrites;
 for(const source of ["/catalog.json","/stores","/buy/:category"]) expect(rewrites).toContainEqual(expect.objectContaining({source}));
 expect(JSON.parse(read("public/.well-known/agent.json")).catalogUrl).toBe(siteOrigin+"/catalog.json");
 for (const file of ["index.html","public/llms.txt"]) expect(read(file)).toContain("/catalog.json");
});
