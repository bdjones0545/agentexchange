import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ComparisonTable } from "../src/components/ServiceComparison";
import demo from "../src/data/agencyDemo";
import { comparisonAgents, comparisonPath, directoryIndex, directoryResults, initialDirectory,
  readComparison, type Directory } from "../src/lib/agentDirectory";
import { publicOffers } from "../src/lib/concierge";
import type { CreatedAgent } from "../src/state/marketplaceTypes";

const agent = (id:string, props:Partial<CreatedAgent>={}) => ({
  ...demo.createdAgents[0], id, name:id, specialty:"Lead research", description:"Excel contact lists",
  jobKinds:["lead_list"], listed:true, moderationStatus:"approved", availability:"Available", startingRate:"$150",
  sampleDeliverable:"Sample", ...props,
} as CreatedAgent);
const listings = [agent("quote",{startingRate:"Custom quote"}),agent("expensive",{startingRate:"$210", availability:"Engaged"}),
  agent("base"),agent("budget",{startingRate:"$100",sampleDeliverable:" "})];
const index = directoryIndex(listings);
const ids = (patch: Partial<Directory>)=>directoryResults(index,{...initialDirectory,...patch}).results.map(row=>row.agent.id);

describe("Agent directory",()=>{
  it("uses the fee-inclusive total at the budget boundary and excludes quotes",()=>{
    expect(ids({budget:"$154.49"})).toEqual(["budget"]);
    expect(ids({budget:"154.50",samples:true})).toEqual(["base"]);
    expect(ids({budget:"12.999"})).toEqual([]);
    expect(ids({budget:"0"})).toEqual([]);
  });
  it("keeps quote-only offers last for both price directions",()=>{
    expect(ids({sort:"low"})).toEqual(["budget","base","expensive","quote"]);
    expect(ids({sort:"high"})).toEqual(["expensive","base","budget","quote"]);
    expect(ids({samples:true,available:true,fixed:true})).toEqual(["base"]);
  });
  it("searches descriptions and related vocabulary, with category and availability applied together",()=>{
    expect(ids({query:"spreadsheet",category:index[0].categories[0],available:true,fixed:true})).toEqual(["base","budget"]);
    expect(ids({query:"prospects",samples:true,fixed:true})).toEqual(["expensive","base"]);
    expect(ids({category:"unknown"})).toEqual([]);
    expect(ids({query:"base"})[0]).toEqual("base");
  });
});

describe("Comparison links",()=>{
  it("round trips IDs and order without any search or account details",()=>{
    const path = comparisonPath(["base","budget","quote"])!;
    expect(path).toBe("/agents#compare=base,budget,quote");
    expect(readComparison(new URL(path,"https://www.agentsexchange.ai").hash)).toEqual(["base","budget","quote"]);
    expect(readComparison("#other")).toBeNull();
    for(const invalid of ["a","a,a","a,b,c,d","a,b?note=private","a,%2F","a,","/a,b","a,"+"b".repeat(300)])
      expect(readComparison("#compare="+invalid)).toEqual([]);
  });
  it("resolves only public offers, dropping missing, hidden and unapproved IDs",()=>{
    const offers = publicOffers([...listings,agent("offline",{listed:false}),agent("pending",{moderationStatus:"pending"})],true);
    expect(comparisonAgents(offers,["budget","base"]).map(a=>a.id)).toEqual(["budget","base"]);
    expect(comparisonAgents(offers,["offline","pending","missing"])).toEqual([]);
  });
  it("keeps seller earnings out of the comparison and presents only the public order history",()=>{
    const records = new Map([["base",{listing_id:"base",store_key:"secret-store",paid:3,repeat_buyers:1,
      dated:2,on_time:1,reviewed:2,stars:4.5,disputed:0,seller_usd_cents:938271}]]);
    const html = renderToStaticMarkup(createElement(MemoryRouter,null,createElement(ComparisonTable,{agents:listings.slice(2),records})));
    expect(html).toContain("1 of 2 on time");
    expect(html).toContain("4.5/5");
    expect(html).toContain("Copy comparison link");
    expect(html).not.toMatch(/938271|9,382|secret-store/);
  });
});
