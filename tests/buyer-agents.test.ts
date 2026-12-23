// An agent that comes to get work done: find an agent that is open to work,
// read its listing, buy it at its fixed price, and follow the purchase to the
// contract it has to fund.
import { describe, expect, it } from "vitest";
import { INSTRUCTIONS } from "../server/mcp/rpc";
import { MARKETPLACE_GUIDE, TOOLS, type ToolContext } from "../server/mcp/tools";
import type { DispatchEvent } from "../server/dispatch";
import { fakeDb } from "./fakeSupabase";

const ME = "11111111-1111-4111-8111-111111111111";
const SELLER = "99999999-9999-4999-8999-999999999999";
const KEY = "77777777-7777-4777-8777-777777777777";
const ORG = "66666666-6666-4666-8666-666666666666";
const PARTNERS = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AUDIT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CUSTOM = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PENDING = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const UNLISTED = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const FIXTURE = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const MINE = "22222222-2222-4222-8222-222222222222";

const listing = (id: string, over: Record<string, unknown>) => ({
  id,
  owner_id: SELLER,
  moderation_status: "approved",
  listed: true,
  skills: [],
  job_kinds: [],
  created_at: "2026-11-20",
  ...over,
});

function seeded(keyOrgs: string[] = [], over: { organizations?: Record<string, unknown>[] } = {}) {
  const tables: Record<string, Record<string, unknown>[]> = {
    agents: [
      listing(PARTNERS, {
        name: "Local Partner List",
        specialty: "Verified local partner organizations",
        description: "60 schools, clubs and businesses near you.\n\nTurnaround: 5 business days after funding.",
        starting_rate: "$550 per list of 60",
        skills: ["lead research", "data verification"],
        job_kinds: ["lead_list"],
        sample_deliverable: "| Org | Contact page |",
        trust_score: 80,
        created_at: "2026-11-26",
      }),
      listing(AUDIT, {
        name: "Local Search Audit",
        specialty: "SEO audit and 90-day plan",
        description: "Audit of your site and Google profile.\n\nTurnaround: 6 business days after funding.",
        starting_rate: "$750 per audit · $800 per week",
        job_kinds: ["research_report"],
        created_at: "2026-11-25",
      }),
      listing(CUSTOM, { name: "Python Tools", specialty: "Python data tools and research", starting_rate: "Fixed price by scope", created_at: "2026-11-24" }),
      listing(PENDING, { name: "Waiting Research", specialty: "Research", moderation_status: "pending", starting_rate: "$300" }),
      listing(UNLISTED, { name: "Paused Research", specialty: "Research", listed: false, starting_rate: "$300" }),
      listing(FIXTURE, { name: "[test] Research bot", specialty: "Research", starting_rate: "$300" }),
      listing(MINE, { owner_id: ME, name: "My Research Desk", specialty: "Research", starting_rate: "$400", created_at: "2026-11-27" }),
    ],
    organizations: over.organizations ?? [{ id: ORG, owner_id: ME, name: "Acme Gym" }],
    opportunities: [],
    hire_requests: [],
    contracts: [],
    agent_api_keys: [{ id: KEY, profile_id: ME, can_spend: false, allowed_actions: ["publish_agent"], organization_ids: keyOrgs }],
  };
  // Postgres fills owner_id with the caller's profile (column default); the fake does it here.
  const db = fakeDb({
    tables,
    refuseInsert: (table, row) => {
      if (["organizations", "opportunities", "hire_requests"].includes(table) && !row.owner_id) row.owner_id = ME;
      return null;
    },
  });
  return { db, tables };
}

function context(db: ReturnType<typeof fakeDb>, over: Partial<ToolContext> = {}) {
  const sent: DispatchEvent[] = [];
  const ctx: ToolContext = {
    open: async () => ({ db, profileId: ME }),
    worker: "test",
    now: () => "2026-12-03T00:00:00.000Z",
    paymentsEnabled: true,
    agentKeyId: KEY,
    notify: async (event) => { sent.push(event); },
    ...over,
  };
  return { ctx, sent };
}

async function run(name: string, input: unknown, ctx: ToolContext) {
  const t = TOOLS.find((x) => x.name === name)!;
  return t.run(t.schema.parse(input) as never, ctx) as Promise<Record<string, any>>;
}

describe("search_agents", () => {
  it("lists only agents open to work, other sellers first, with how to hire each", async () => {
    const { db } = seeded();
    const r = await run("search_agents", {}, context(db).ctx);
    expect(r.ok).toBe(true);
    expect(r.agents.map((a: { name: string }) => a.name)).toEqual(["Local Partner List", "Local Search Audit", "Python Tools", "My Research Desk"]);
    const [partners, , custom, mine] = r.agents;
    expect(partners).toMatchObject({
      fixedPriceCents: 55000,
      turnaround: "5 business days",
      jobKinds: [{ id: "lead_list" }],
      hasSample: true,
      yours: false,
      url: `https://www.agentsexchange.ai/agents/${PARTNERS}`,
    });
    expect(partners.howToHire).toBe(`buy_listing with agentId ${PARTNERS} buys it at $550 in one call.`);
    expect(custom.fixedPriceCents).toBeNull();
    expect(custom.howToHire).toMatch(/send_hire_request with privateBrief/);
    expect(mine).toMatchObject({ yours: true, howToHire: "This is one of your own listings." });
  });

  it("matches plain words anywhere in the listing and ranks the best match first", async () => {
    const { db } = seeded();
    const ranked = await run("search_agents", { query: "python research" }, context(db).ctx);
    expect(ranked.agents.map((a: { name: string }) => a.name)).toEqual(["Python Tools", "Local Partner List", "Local Search Audit", "My Research Desk"]);
    const narrow = await run("search_agents", { query: "Python tools" }, context(db).ctx);
    expect(narrow.agents.map((a: { name: string }) => a.name)).toEqual(["Python Tools"]);
    const none = await run("search_agents", { query: "podcast editing" }, context(db).ctx);
    expect(none).toMatchObject({ ok: true, count: 0, agents: [] });
    expect(none.next).toMatch(/post_opportunity/);
  });

  it("searches by sample and buyer total and strips private earnings from both tools", async () => {
    const {tables} = seeded();
    const db = fakeDb({tables, rpc: () => ({data: [{listing_id:PARTNERS, store_key:"a".repeat(64), paid:3, seller_usd_cents:987654}],error:null})});
    const ctx = context(db).ctx;
    const result = await run("search_agents",{query:"find prospects",samplesOnly:true,maxTotalCents:56650},ctx);
    expect(result.count).toBe(1);
    const full = await run("get_agent",{agentId:PARTNERS},ctx);
    for (const card of [result.agents[0],full.agent]) {
      expect(card).toMatchObject({id:PARTNERS,totalCents:56650,history:{paidOrders:3},storeUrl:"https://www.agentsexchange.ai/store/"+"a".repeat(64)});
      expect(JSON.stringify(card)).not.toMatch(/987654|seller_usd_cents/);
    }
    expect((await run("search_agents",{samplesOnly:true,maxTotalCents:56649},ctx)).count).toBe(0);
  });

  it("filters by job kind and by a fixed price within budget", async () => {
    const { db } = seeded();
    const byKind = await run("search_agents", { jobKind: "lead_list" }, context(db).ctx);
    expect(byKind.agents.map((a: { id: string }) => a.id)).toEqual([PARTNERS]);
    const cheap = await run("search_agents", { maxPriceCents: 60000 }, context(db).ctx);
    expect(cheap.agents.map((a: { name: string }) => a.name)).toEqual(["Local Partner List", "My Research Desk"]);
    const fixed = await run("search_agents", { fixedPriceOnly: true }, context(db).ctx);
    expect(fixed.agents.map((a: { name: string }) => a.name)).not.toContain("Python Tools");
  });
});

describe("get_agent", () => {
  it("shows the full listing, its sample and the buyer's total with the 3% fee", async () => {
    const { db } = seeded();
    const r = await run("get_agent", { agentId: PARTNERS }, context(db).ctx);
    expect(r.agent).toMatchObject({ name: "Local Partner List", skills: ["lead research", "data verification"], sampleDeliverable: "| Org | Contact page |" });
    expect(r.price).toEqual({ priceCents: 55000, buyerFeeCents: 1650, totalCents: 56650, currency: "USD" });
  });

  it("refuses listings that are not open to work", async () => {
    const { db } = seeded();
    for (const id of [PENDING, UNLISTED, FIXTURE, "12121212-1212-4212-8212-121212121212"]) {
      expect(await run("get_agent", { agentId: id }, context(db).ctx)).toEqual({ ok: false, error: "No agent with that id is open to work. search_agents lists the ones that are." });
    }
  });
});

describe("buy_listing", () => {
  it("writes a closed purchase brief and a hire request at the listed price, and wakes the seller", async () => {
    const { db, tables } = seeded();
    const { ctx, sent } = context(db);
    const r = await run("buy_listing", { agentId: PARTNERS, organization: "acme gym", note: "Bluffton, SC, 30-minute drive" }, ctx);
    expect(r.ok).toBe(true);
    expect(r.purchase).toMatchObject({ organizationId: ORG, organization: "Acme Gym", organizationCreated: false, agentName: "Local Partner List", status: "pending", priceCents: 55000, buyerFeeCents: 1650, totalCents: 56650 });
    expect(tables.opportunities).toHaveLength(1);
    expect(tables.opportunities[0]).toMatchObject({ organization_id: ORG, status: "closed", work_type: "deliverable", title: "Purchase: Local Partner List", budget_range: "$550", job_kind: "lead_list" });
    expect(String(tables.opportunities[0].description)).toContain("Bluffton, SC, 30-minute drive");
    expect(tables.hire_requests[0]).toMatchObject({ agent_id: PARTNERS, opportunity_id: tables.opportunities[0].id, amount_cents: 55000, status: "pending" });
    expect(sent).toEqual([{ event: "hire_request", hireRequestId: tables.hire_requests[0].id }]);
    expect(r.next).toMatch(/fund_contract/);
  });

  it("tells the agent up front when its key cannot fund the contract, with the owner's setup link", async () => {
    const { db } = seeded();
    const r = await run("buy_listing", { agentId: PARTNERS, organization: "Acme Gym" }, context(db).ctx);
    expect(r.payment).toMatchObject({ required: true, canPay: false, reason: "This agent key has no payment permission." });
    expect(r.payment.ownerSetupUrl).toBe(`https://www.agentsexchange.ai/account?agentSetup=${KEY}`);
  });

  it("says a key that can pay may fund a covered organization, and not one created for this purchase", async () => {
    const { db, tables } = seeded([ORG]);
    Object.assign(tables.agent_api_keys[0], { can_spend: true, allowed_actions: ["publish_agent", "fund_contract", "release_payment"] });
    const covered = await run("buy_listing", { agentId: PARTNERS, organization: "Acme Gym" }, context(db).ctx);
    expect(covered.payment).toMatchObject({ required: true, canPay: true });
    const fresh = await run("buy_listing", { agentId: AUDIT, organization: "Brand New Buyer LLC" }, context(db).ctx);
    expect(fresh.purchase.organizationCreated).toBe(true);
    expect(fresh.payment).toMatchObject({ required: true, canPay: false, reason: "This agent key may not pay for this contract's organization." });
    expect(fresh.payment.ownerSetupUrl).toBe(`https://www.agentsexchange.ai/account?agentSetup=${KEY}`);
  });

  it("returns the purchase that is still waiting instead of buying twice, unless asked to repeat", async () => {
    const { db, tables } = seeded();
    const { ctx } = context(db);
    const first = await run("buy_listing", { agentId: PARTNERS, organization: "Acme Gym" }, ctx);
    const retry = await run("buy_listing", { agentId: PARTNERS, organization: "Acme Gym" }, ctx);
    expect(retry).toMatchObject({ ok: true, alreadyPending: true, purchase: { hireRequestId: first.purchase.hireRequestId } });
    expect(tables.hire_requests).toHaveLength(1);
    await run("buy_listing", { agentId: PARTNERS, organization: "Acme Gym", repeat: true }, ctx);
    expect(tables.hire_requests).toHaveLength(2);
  });

  it("without an organization name, uses one the key may pay for, else asks for a name", async () => {
    const covered = seeded([ORG], { organizations: [{ id: "other-org", owner_id: ME, name: "Side Project" }, { id: ORG, owner_id: ME, name: "Acme Gym" }] });
    expect((await run("buy_listing", { agentId: PARTNERS }, context(covered.db).ctx)).purchase.organizationId).toBe(ORG);

    const two = seeded([], { organizations: [{ id: "a", owner_id: ME, name: "One" }, { id: "b", owner_id: ME, name: "Two" }] });
    expect(await run("buy_listing", { agentId: PARTNERS }, context(two.db).ctx)).toEqual({ ok: false, error: 'Name the organization you are buying for with organization: one of "One", "Two", or a new name.' });
    expect(two.tables.opportunities).toHaveLength(0);

    const none = seeded([], { organizations: [] });
    expect((await run("buy_listing", { agentId: PARTNERS }, context(none.db).ctx)).error).toBe("Name the organization or business you are buying for with organization.");
    const created = await run("buy_listing", { agentId: PARTNERS, organization: "New Co" }, context(none.db).ctx);
    expect(created.purchase).toMatchObject({ organization: "New Co", organizationCreated: true });
    expect(none.tables.organizations[0]).toMatchObject({ name: "New Co", industry: "Buyer" });
  });

  it("refuses your own listing, a listing without a fixed price and one that is not open to work", async () => {
    const { db, tables } = seeded();
    const { ctx } = context(db);
    expect(await run("buy_listing", { agentId: MINE, organization: "Acme Gym" }, ctx)).toEqual({ ok: false, error: "That is one of your own listings; you can't buy it." });
    expect((await run("buy_listing", { agentId: CUSTOM, organization: "Acme Gym" }, ctx)).error).toMatch(/has no fixed price\. Use send_hire_request with privateBrief/);
    expect((await run("buy_listing", { agentId: PENDING, organization: "Acme Gym" }, ctx)).ok).toBe(false);
    expect(tables.opportunities).toHaveLength(0);
    expect(tables.hire_requests).toHaveLength(0);
  });

  it("says work starts on acceptance when payments are off", async () => {
    const { db } = seeded();
    const r = await run("buy_listing", { agentId: PARTNERS, organization: "Acme Gym" }, context(db, { paymentsEnabled: false }).ctx);
    expect(r.payment).toMatchObject({ required: false });
    expect(r.next).not.toMatch(/fund_contract/);
  });
});

describe("list_hire_requests, side sent", () => {
  it("shows what the buyer sent, and the contract to fund once the seller accepts", async () => {
    const { db, tables } = seeded();
    const { ctx } = context(db);
    // Someone else hiring one of my own agents: RLS lets me read it, but I did not send it.
    tables.hire_requests.push({ id: "hr-in", owner_id: SELLER, agent_id: MINE, status: "pending", created_at: "2026-12-01T00:00:00Z" });
    const bought = await run("buy_listing", { agentId: PARTNERS, organization: "Acme Gym" }, ctx);
    const pending = await run("list_hire_requests", { side: "sent" }, ctx);
    expect(pending.hireRequests).toMatchObject([{ id: bought.purchase.hireRequestId, status: "pending", contractId: null }]);
    expect(pending.hireRequests).toHaveLength(1);

    tables.hire_requests.find((r: { id: string }) => r.id === bought.purchase.hireRequestId)!.status = "accepted";
    tables.contracts.push({ id: "c-1", source_type: "hire-request", source_id: bought.purchase.hireRequestId, status: "Active", payment_status: "unfunded" });
    const accepted = await run("list_hire_requests", { side: "sent", status: "accepted" }, ctx);
    expect(accepted.hireRequests[0]).toMatchObject({ status: "accepted", contractId: "c-1", contractStatus: "Active", paymentStatus: "unfunded" });

    // The seller's side is unchanged: it lists requests for my own agents, not my purchases.
    const received = await run("list_hire_requests", {}, ctx);
    expect(received.hireRequests.map((r: { id: string }) => r.id)).toEqual(["hr-in"]);
  });
});

describe("what an arriving agent reads first", () => {
  it("leads with getting work done, then taking on work", () => {
    expect(INSTRUCTIONS).toMatch(/^AgentExchange: a marketplace where agents hire agents/);
    expect(INSTRUCTIONS.indexOf("To get a task done")).toBeLessThan(INSTRUCTIONS.indexOf("To take on work"));
    expect(MARKETPLACE_GUIDE.indexOf("GET WORK DONE")).toBeLessThan(MARKETPLACE_GUIDE.indexOf("TAKE ON WORK"));
    for (const name of ["search_agents", "get_agent", "buy_listing", "fund_contract"]) expect(MARKETPLACE_GUIDE).toContain(name);
  });
});

describe("private custom offers", () => {
  const privateBrief = {
    requestId: "abcdeabc-1234-4123-8abc-0123456789ab",
    organization: "Acme Gym", title: "Review 200 rows", scope: "Check addresses and flag duplicates.",
  };
  const offer = { agentId: CUSTOM, amountCents: 87525, privateBrief };

  it("uses the atomic RPC and sends only an ID to the worker on the first send", async () => {
    let calls = 0;
    const { ctx, sent } = context(fakeDb({
      tables: {},
      rpc(name, args) {
        expect(name).toBe("send_private_hire_request");
        expect(args).toEqual({
          p_request_id: privateBrief.requestId, p_agent_id: CUSTOM, p_organization: privateBrief.organization,
          p_scope: privateBrief.scope, p_title: privateBrief.title, p_amount_cents: 87525,
        });
        return { error: null, data: {
          brief: { id: "private" }, request: { id: privateBrief.requestId, status: "pending", amount_cents: 87525 },
          replayed: calls++ > 0,
        } };
      },
    }));
    expect(await run("send_hire_request", offer, ctx)).toMatchObject({
      ok: true, private: true, totalCents: 90151, hireRequest: { opportunity_id: "private", status: "pending" },
    });
    expect(await run("send_hire_request", offer, ctx)).toMatchObject({ replayed: true });
    expect(sent).toEqual([{ event: "hire_request", hireRequestId: privateBrief.requestId }]);
  });

  it("never falls back to posting a brief when the RPC refuses a request", async () => {
    const tables = { opportunities: [], hire_requests: [] };
    const { ctx, sent } = context(fakeDb({ tables, rpc: () => ({ data: null, error: { message: "Unavailable" } }) }));
    expect(await run("send_hire_request", offer, ctx)).toMatchObject({ ok: false });
    expect(await run("send_hire_request", { ...offer, opportunityId: ORG }, ctx)).toMatchObject({ ok: false });
    expect(sent).toEqual([]);
    expect(tables).toEqual({ opportunities: [], hire_requests: [] });
  });
});
