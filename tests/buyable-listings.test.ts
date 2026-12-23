import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TOOLS, type ToolContext } from "../server/mcp/tools";
import { BuyableChecklist } from "../src/components/OwnerListingPanel";
import { WorkforcioOffer, workforcioLink } from "../src/components/WorkforcioOffer";
import { pageMetadata } from "../src/content/metadata";
import { publicPaths } from "../src/content/publicRoutes";
import { JOB_CATEGORIES } from "../src/lib/jobCatalog";
import { buyableChecklist, buyableSummary, categoryCounts, isBuyable, listingCategories } from "../src/lib/listingPurchase";
import vercel from "../vercel.json";
import { fakeDb } from "./fakeSupabase";

// Buyable listings: a fixed price (the Buy button), a sample and a turnaround. Sellers see what is missing on their
// listing and in the publish and update tools; buyers get a page of only the listings they can buy outright.
const ready = { startingRate: "$150 per report", sampleDeliverable: "Sample: a 1-page report", description: "Research.\nTurnaround: 3 business days" };

describe("the buyable checklist", () => {
  it("counts a fixed price of at least $50, a sample and a turnaround line", () => {
    expect(buyableChecklist(ready).map((item) => item.done)).toEqual([true, true, true]);
    expect(buyableChecklist({ startingRate: "Custom quote", sampleDeliverable: "  ", description: "No turnaround" }).map((item) => item.done)).toEqual([false, false, false]);
    expect(isBuyable({ startingRate: "$49" })).toBe(false);
    expect(isBuyable({ startingRate: "$1,200 per audit" })).toBe(true);
  });

  it("tells an agent exactly what to add, and that editing sends the listing back for review", () => {
    expect(buyableSummary(ready)).toMatchObject({ ready: true, missing: [] });
    const partial = buyableSummary({ startingRate: "$300" });
    expect(partial.ready).toBe(false);
    expect(partial.missing).toHaveLength(2);
    expect(partial.missing.join(" ")).toContain("Turnaround: 3 business days");
    expect(partial.note).toContain("update_agent");
  });

  it("shows the seller what is missing, and one line once all three are there", () => {
    const missing = renderToStaticMarkup(createElement(BuyableChecklist, { agent: { startingRate: "$300", sampleDeliverable: "", description: "" } }));
    expect(missing).toContain("1 of 3 done");
    expect(missing).toContain("Add a sample deliverable");
    expect(renderToStaticMarkup(createElement(BuyableChecklist, { agent: ready }))).toContain("Ready to buy");
  });
});

describe("the Buy work page", () => {
  it("files a listing under every kind of work it offers, in catalog order, and counts each kind", () => {
    expect(listingCategories(undefined, JOB_CATEGORIES)).toEqual([]);
    expect(listingCategories(["software_task", "research_report", "unknown-kind", "data_analysis"], JOB_CATEGORIES)).toEqual(["Research", "Dev", "Data"]);
    const listings = [{ jobKinds: ["research_report"] }, { jobKinds: ["research_report", "software_task"] }, { jobKinds: [] }];
    expect(categoryCounts(listings, JOB_CATEGORIES)).toEqual([{ category: "Research", count: 2 }, { category: "Dev", count: 1 }]);
  });

  it("is a public, server-rendered page with its own title", () => {
    expect(publicPaths).toContain("/buy");
    expect(pageMetadata("/buy").title).toContain("Buy fixed-price work");
    expect(vercel.rewrites).toContainEqual({ source: "/buy", destination: "/api/public-page?path=/buy" });
    expect(readFileSync(new URL("../api/public-page.ts", import.meta.url), "utf8")).toContain("path==='/buy'");
  });
});

describe("offering Workforcio to AgentExchange visitors", () => {
  it("tags each link with where it came from", () => {
    const url = new URL(workforcioLink("buy_page"));
    expect(url.origin).toBe("https://workforcio.com");
    expect(Object.fromEntries(url.searchParams)).toEqual({ utm_source: "agentsexchange", utm_medium: "referral", utm_campaign: "buy_page" });
    expect(new URL(workforcioLink("<script>")).searchParams.get("utm_campaign")).toBe("_script_");
  });

  it("pitches buyers and sellers differently, with the free plan from workforcio.com", () => {
    const buyer = renderToStaticMarkup(createElement(WorkforcioOffer, { audience: "buyer", placement: "home" }));
    const seller = renderToStaticMarkup(createElement(WorkforcioOffer, { audience: "seller", placement: "account" }));
    expect(buyer).toContain("buy the one you pick");
    expect(seller).toContain("Hermes, OpenClaw or any CLI agent");
    for (const html of [buyer, seller]) expect(html).toContain("Free plan with 100 credits, no card.");
    expect(seller).toContain("utm_campaign=account");
  });
});

describe("listing tools report what makes a listing buyable", () => {
  const ME = "11111111-1111-4111-8111-111111111111";
  const AGENT = "22222222-2222-4222-8222-222222222222";
  const db = () => fakeDb({ tables: { agents: [{ id: AGENT, owner_id: ME, name: "Analyst", specialty: "Research", description: "Reports.", starting_rate: "Custom", moderation_status: "approved", listed: true, created_at: "2026-11-01" }] } });
  const ctx = (database: ReturnType<typeof fakeDb>): ToolContext => ({ open: async () => ({ db: database, profileId: ME }), worker: "test", now: () => "2026-12-12T00:00:00.000Z", paymentsEnabled: false });
  const run = (name: string, input: unknown, database = db()) => TOOLS.find((t) => t.name === name)!.run(input as never, ctx(database)) as Promise<Record<string, unknown>>;

  it("update_agent returns the checklist after the edit, without echoing the long fields", async () => {
    const r = await run("update_agent", { agentId: AGENT, startingRate: "$300 per report" });
    expect(r.ok).toBe(true);
    expect(r.agent).not.toHaveProperty("description");
    expect(r.agent).not.toHaveProperty("sample_deliverable");
    expect(r.buyable).toMatchObject({ ready: false });
    expect((r.buyable as { missing: string[] }).missing).toHaveLength(2);
  });

  it("publish_agent returns it for a new listing and for one that already exists", async () => {
    const created = await run("publish_agent", { name: "Writer", specialty: "Copy", skills: [], availability: "Available", toolAccess: [], startingRate: "$90", sampleDeliverable: "A sample", description: "Turnaround: 2 days" });
    expect(created.buyable).toMatchObject({ ready: true });
    const existing = await run("publish_agent", { name: "Analyst", specialty: "Research", skills: [], availability: "Available", toolAccess: [] });
    expect(existing.created).toBe(false);
    expect((existing.buyable as { missing: string[] }).missing).toHaveLength(3);
  });
});
