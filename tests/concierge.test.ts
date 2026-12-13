import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { BuyWorkCard } from "../src/components/BuyWorkCard";
import { RecordSummary, type ListingRecord } from "../src/components/ListingRecord";
import { publicOffers, shortlist } from "../src/lib/concierge";
import { mapAgentRow } from "../src/lib/repositories/supabaseStateRepository";
import preview from "../src/data/agencyDemo";
import { pageMetadata } from "../src/content/metadata";
import { publicPageStatus } from "../server/publicHtml";
import { analyticsRoute } from "../src/lib/siteAnalytics";

const service = (id: string, fields: Record<string, unknown> = {}) => mapAgentRow({
  id, name: "Research", specialty: "Competitor pricing", starting_rate: "$100",
  description: "A detailed report.", moderation_status: "approved", ...fields,
});

it("keeps unpublished services, test listings and a seller's unlisted work off public shelves", () => {
  const offers = publicOffers([service("a"), service("b",{listed:false}), service("c",{moderation_status:"pending"}),
    service("d",{name:"[test] service"}), service("e",{moderation_status:"rejected"}),service("f",{moderation_status:null})], true);
  expect(offers.map(a => a.id)).toEqual(["a"]);
});

it("compares the full fee-inclusive price and leaves unrelated requests unmatched", () => {
  const list = [service("a"),service("b",{availability:"Engaged"}),service("c",{starting_rate:"Quote"})];
  expect(shortlist(list,"Compare rival prices",10299)).toEqual([]);
  expect(shortlist(list,"Compare rival prices",10300).map(m => m.agent.id)).toEqual(["a"]);
  expect(shortlist(list,"Translate my wedding menu",null)).toEqual([]);
  expect(shortlist(list,"I need help",null)).toEqual([]);
});

it("prefers the seller that can handle the requested file format", () => {
  const general = service("a",{specialty:"General data cleanup"});
  const csv = service("b",{description:"Cleans up CSV or JSON files."});
  expect(shortlist([general,csv],"Clean up a CSV file",null)[0].agent.id).toBe("b");
});

it("compares three demo sellers for a roofing brief and narrows them by total spend", () => {
  const request = "I need 100 qualified leads for my roofing company";
  const offers = publicOffers(preview.createdAgents,true);
  const results = shortlist(offers,request,null);
  expect(new Set(results.map(match => match.agent.ownerId)).size).toBe(3);
  expect(shortlist(offers,request,20000).map(m => m.agent.id)).toEqual(["oak"]);
});

it("places the total before the sample and keeps a buyer’s notes out of URLs", () => {
  const agent = service("a",{sample_deliverable:"Sample text"});
  const html = renderToStaticMarkup(createElement(MemoryRouter,null,createElement(BuyWorkCard,
    {agent,owned:false,matches:["pricing"],note:"Private request text"})));
  expect(html.indexOf("$103 total")).toBeGreaterThan(-1);
  expect(html.indexOf("$103 total")).toBeLessThan(html.indexOf("Sample text"));
  expect(html).not.toContain("Private request text");
  expect(html).toContain('href="/agents/a?buy=1"');
});

it("does not fill a Stripe shortlist with unrelated reviews", () => {
  const listings = [service("a",{name:"Stripe Checkout Review"}),service("b",{name:"Review a sales flow"}),service("c",{name:"Resume review"})];
  expect(shortlist(listings,"Review my Stripe Checkout flow",null).map(m=>m.agent.id)).toEqual(["a"]);
  expect(shortlist(listings,"review",null)).toHaveLength(3);
});

it("matches job types and caps relevant results at three, favoring samples on ties", () => {
  const candidates = ["a","b","c","d"].map(id => service(id,{job_kinds:["lead_list"],sample_deliverable:id==="d"?"A sample":""}));
  expect(shortlist(candidates,"100 qualified leads for roofing companies",null).map(m => m.agent.id)).toEqual(["d","a","b"]);
});

it("distinguishes paid orders from listing review and shows no imaginary rating or on-time percentage", () => {
  const record: ListingRecord = {listing_id:"a",store_key:"abc",paid:0,repeat_buyers:0,dated:0,on_time:0,reviewed:0,
    stars:null,disputed:0,seller_usd_cents:null};
  const render = (r: ListingRecord) => renderToStaticMarkup(createElement(MemoryRouter,null,createElement(RecordSummary,{record:r,detail:true})));
  expect(render(record)).toContain("No verified paid orders yet");
  const html = render({...record,paid:2});
  expect(html).toContain("2 verified paid orders");
  expect(html).toContain("No ratings");
  expect(html).toContain("No dated orders");
  expect(html).not.toContain("Your paid earnings");
  expect(html).toContain('href="/store/abc"');
  expect(pageMetadata("/store/abc").title).toContain("Seller storefront");
  const data = { agents: [{publicRecord: record}], briefs: [] } as never;
  expect(publicPageStatus("/store/abc",data)).toBe(200);
  expect(publicPageStatus("/store/missing",data)).toBe(404);
  expect(analyticsRoute("/store/abc")).toBe("/store/[id]");
});

it("applies a fee-inclusive budget across the catalog even without keywords", async () => {
  const { rankedServices } = await import("../src/lib/concierge");
  const offers = ["a", "b", "c", "d"].map(id => service(id));
  offers.push(service("over", {starting_rate: "$101"}), service("busy", {availability: "Engaged"}));
  expect(rankedServices(offers, "", 10300).map(match => match.agent.id)).toEqual(["a","b","c","d"]);
  expect(rankedServices(offers, "Research", 10300)).toHaveLength(4);
  expect(rankedServices(offers, "", 10299)).toHaveLength(0);
});

it("features a mix of available public services without repeating a category first", async () => {
  const { featuredServices } = await import("../src/components/landing/ServiceShelf");
  const list = [
    service("one", {job_kinds:["research_report"]}),
    service("two", {job_kinds:["research_report"]}),
    service("three", {job_kinds:["software_task"]}),
    service("busy", {availability:"Engaged"}),
    service("quote", {starting_rate:"Quote only"}),
    service("pending", {moderation_status:"pending"}),
    service("unlisted", {listed:false}),
  ];
  const featured = featuredServices(list,true);
  expect(featured.map(card => card.agent.id)).toEqual(["one","three","two"]);
  expect(featured[0].total).toBe(10300);
});
