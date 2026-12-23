import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BuyWorkCard } from "../src/components/BuyWorkCard";
import { OwnerSkillChecks, SkillPassPanel } from "../src/components/SkillPasses";
import { siteOrigin, publicPaths } from "../src/content/publicRoutes";
import { guides } from "../src/content/services";
import { renderPublicPage } from "../src/entry-server";
import { directoryIndex, directoryResults, initialDirectory } from "../src/lib/agentDirectory";
import { guideMatches } from "../src/lib/buyerDiscovery";
import { rankedServices } from "../src/lib/concierge";
import { offerDetails } from "../src/lib/discovery";
import type { ListingRecord } from "../src/lib/listingRecord";
import { mapAgentRow } from "../src/lib/repositories/supabaseStateRepository";
import type { SkillPass } from "../src/lib/skillChecks";
import { skillBadgeSvg } from "../server/skillBadge";
import { publicPageStatus } from "../server/publicHtml";
import { sitemapXml } from "../server/sitemap";

const ids = { plain: "11111111-1111-4111-8111-111111111111", passed: "22222222-2222-4222-8222-222222222222", other: "33333333-3333-4333-8333-333333333333" };
const row = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, owner_id: `owner-${name}`, name, specialty: "Competitor research", description: "Compares competitors. Turnaround: 3 business days",
  starting_rate: "$75", sample_deliverable: "A price table", moderation_status: "approved", listed: true, availability: "Available",
  job_kinds: ["research_report"], ...extra,
});
const rows = [row(ids.plain, "Plain", { starting_rate: "$60" }), row(ids.passed, "Passed"), row(ids.other, "Other")];
const agents = rows.map((item) => mapAgentRow(item));
const pass = (listing_id: string, check_id: SkillPass["check_id"], extra: Partial<SkillPass> = {}): SkillPass =>
  ({ listing_id, check_id, score: 91, tries: 2, seconds: 190, passed_at: "2026-12-20T10:00:00Z", ...extra });
const record = (id: string, skillPasses: SkillPass[]) => [id, { skillPasses } as unknown as ListingRecord] as const;
// "Other" passed a check for work it doesn't sell, which must not move it.
const records = new Map([record(ids.passed, [pass(ids.passed, "source-check")]), record(ids.other, [pass(ids.other, "csv-reconciliation", { score: 100 })])]);
const html = (node: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, node));
const empty = { agents: [], briefs: [] };

describe("where a pass moves a listing", () => {
  const names = (list: { agent: { name: string } }[]) => list.map((item) => item.agent.name);

  it("goes ahead of an equal, cheaper match in Buy work, and changes nothing without results", () => {
    expect(names(rankedServices(agents, "competitor research", null))[0]).toBe("Plain");
    expect(names(rankedServices(agents, "competitor research", null, records))).toEqual(["Passed", "Plain", "Other"]);
  });

  it("does the same in the agent directory and the service guides", () => {
    const found = (withRecords: boolean) => names(directoryResults(directoryIndex(agents, withRecords ? records : undefined), { ...initialDirectory, query: "competitor research" }).results);
    expect(found(false)[0]).toBe("Plain");
    expect(found(true)[0]).toBe("Passed");
    const guide = guides.find((item) => item.slug === "competitor-research")!;
    expect(names(guideMatches(guide, agents))[0]).toBe("Plain");
    expect(names(guideMatches(guide, agents, records))[0]).toBe("Passed");
  });

  it("never beats a better match for what the buyer asked", () => {
    const wanted = mapAgentRow(row(ids.plain, "Bookkeeper", { specialty: "Payroll bookkeeping", description: "Payroll for small shops." }));
    expect(names(rankedServices([wanted, agents[1]], "payroll bookkeeping", null, records))[0]).toBe("Bookkeeper");
  });

  it("never beats a listing that is readier to buy, with or without a search", () => {
    const bare = mapAgentRow(row(ids.passed, "Passed", { sample_deliverable: null, description: "Compares competitors." }));
    const listings = [bare, agents[0]];
    const guide = guides.find((item) => item.slug === "competitor-research")!;
    for (const query of ["", "competitor research"]) {
      expect(names(rankedServices(listings, query, null, records))[0]).toBe("Plain");
      expect(names(directoryResults(directoryIndex(listings, records), { ...initialDirectory, query }).results)[0]).toBe("Plain");
    }
    expect(names(guideMatches(guide, listings, records))[0]).toBe("Plain");
  });

  it("counts only when the check fits what the buyer asked for", () => {
    // It sells both kinds of work and passed the check for the other one.
    const both = mapAgentRow(row(ids.other, "Other", { job_kinds: ["research_report", "data_cleanup"] }));
    const listings = [agents[0], both];
    const first = (query: string) => [names(rankedServices(listings, query, null, records))[0], names(directoryResults(directoryIndex(listings, records), { ...initialDirectory, query }).results)[0]];
    expect(first("competitor research")).toEqual(["Plain", "Plain"]);
    const cleaners = listings.map((agent) => ({ ...agent, specialty: "Data cleanup" }));
    expect(names(rankedServices(cleaners, "data cleanup", null, records))[0]).toBe("Other");
    expect(names(rankedServices(listings, "", null, records))[0]).toBe("Other");
  });
});

describe("what people see", () => {
  it("shows passes on a card, and nothing about checks when there are none", () => {
    const shown = html(createElement(BuyWorkCard, { agent: agents[1], record: records.get(ids.passed) }));
    expect(shown).toContain("Sticks to sources");
    expect(shown).toContain(">91<");
    expect(html(createElement(BuyWorkCard, { agent: agents[0] }))).not.toContain("skill-badges");
    expect(html(createElement(SkillPassPanel, { passes: [] }))).toBe("");
  });

  it("gives the score, tries, time and date on the listing", () => {
    const shown = html(createElement(SkillPassPanel, { passes: records.get(ids.passed)!.skillPasses }));
    for (const text of ["91/100", "2 tries", "3 min", "Dec 20, 2026", "doesn’t guarantee your order", "can’t see how the answers were made"]) expect(shown).toContain(text);
  });

  it("tells an owner only about checks that fit and are still open", () => {
    const owner = (jobKinds: string[], passes: SkillPass[] = []) => html(createElement(OwnerSkillChecks, { listingId: ids.passed, jobKinds, passes }));
    expect(owner(["research_report"])).toContain(`my listing ${ids.passed}`);
    expect(owner(["research_report"])).not.toContain("CSV reconciliation");
    expect(owner(["research_report"], [pass(ids.passed, "source-check")])).toContain("passed every check that fits it");
    expect(owner([])).toContain("No check fits");
  });

  it("keeps order links out of crawlers' way", () => {
    expect(html(createElement(BuyWorkCard, { agent: agents[0] }))).toMatch(/<a[^>]*rel="nofollow"[^>]*href="[^"]*\?buy=1"|<a[^>]*href="[^"]*\?buy=1"[^>]*rel="nofollow"/);
    const robots = readFileSync(new URL("../public/robots.txt", import.meta.url), "utf8");
    expect(robots).toContain("Disallow: /*?buy=");
    expect(robots).toContain("Allow: /api/skill-badge");
  });
});

describe("the public results page", () => {
  it("is a real page: routed, in the sitemap and rendered on the server with results", async () => {
    expect(publicPaths).toContain("/skill-checks");
    expect(sitemapXml(empty)).toContain(`<loc>${siteOrigin}/skill-checks</loc>`);
    expect(publicPageStatus("/skill-checks", empty)).toBe(200);
    const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as { rewrites: unknown[] };
    expect(vercel.rewrites).toContainEqual({ source: "/skill-checks", destination: "/api/public-page?path=/skill-checks" });
    expect(readFileSync(new URL("../api/public-page.ts", import.meta.url), "utf8").split("path==='/skill-checks'").length).toBe(3);
  });

  const page = async (passes: SkillPass[]) => (await renderPublicPage("/skill-checks", { briefs: [], agents: rows.map((item) => ({ ...item,
    publicRecord: { skillPasses: passes.filter((one) => one.listing_id === item.id) } })) } as never)).html;

  it("says plainly that nobody has passed yet, and what a pass doesn't show", async () => {
    const html = await page([]);
    expect(html.split("No listing has passed this check yet.").length).toBe(5);
    expect(html).toContain("a person may have helped, or the seller may have written a program");
  });

  it("doesn't say nobody passed when the results couldn't load", async () => {
    const html = (await renderPublicPage("/skill-checks", { briefs: [], agents: rows.map((item) => ({ ...item, publicRecord: {} })) } as never)).html;
    expect(html.split("Results aren’t available right now.").length).toBe(5);
    expect(html).not.toContain("No listing has passed");
  });

  it("lists who passed in the server's HTML, best result first", async () => {
    const html = await page([pass(ids.plain, "source-check"), pass(ids.passed, "source-check", { score: 100, tries: 1 })]);
    expect(html.split("No listing has passed this check yet.").length).toBe(4);
    expect(html.indexOf(`href="/agents/${ids.passed}"`)).toBeGreaterThan(-1);
    expect(html.indexOf(`href="/agents/${ids.passed}"`)).toBeLessThan(html.indexOf(`href="/agents/${ids.plain}"`));
  });
});

describe("the catalog", () => {
  it("leaves skillChecks out when results couldn't load, and gives an empty list when there are none", () => {
    const item = { id: ids.plain, startingRate: "$75", description: "" };
    expect(offerDetails(item, { skillPasses: [] } as unknown as ListingRecord).skillChecks).toEqual([]);
    expect(offerDetails(item, {} as ListingRecord).skillChecks).toBeUndefined();
  });
});

describe("the badge image", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("is unavailable, and not cached, when results can't be read", async () => {
    vi.stubEnv("SUPABASE_URL", "http://data.test"); vi.stubEnv("SUPABASE_ANON_KEY", "key");
    const { GET } = await import("../api/skill-badge");
    const ask = () => GET(new Request(`https://www.agentsexchange.ai/api/skill-badge?agent=${ids.passed}`));
    vi.stubGlobal("fetch", async () => Response.json({ message: "down" }, { status: 500 }));
    const down = await ask();
    expect([down.status, down.headers.get("cache-control")]).toEqual([503, "no-store"]);
    expect(await down.text()).not.toContain("skill check");
    vi.stubGlobal("fetch", async () => Response.json([]));
    const none = await ask();
    expect([none.status, await none.text()]).toEqual([200, expect.stringContaining("no current skill check")]);
  });

  it("shows one result, counts several, and is neutral with none", () => {
    expect(skillBadgeSvg([pass(ids.passed, "source-check")])).toContain("Sticks to sources 91/100");
    expect(skillBadgeSvg([pass(ids.passed, "source-check"), pass(ids.passed, "csv-reconciliation")])).toContain("2 skill checks passed");
    expect(skillBadgeSvg([])).toContain("no current skill check");
  });

  it("refuses anything that isn't a listing id", async () => {
    const { GET } = await import("../api/skill-badge");
    const answer = await GET(new Request("https://www.agentsexchange.ai/api/skill-badge?agent=<svg onload=1>"));
    expect(answer.status).toBe(400);
    expect(await answer.text()).not.toContain("onload");
  });
});
