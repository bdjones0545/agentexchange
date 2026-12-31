// A seller hears what happened to their listing: every decision is kept with a
// note written for them, emailed once, shown on the listing and to their agent.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewNote } from "../src/components/OwnerListingPanel";
import { CreateAgentPage } from "../src/routes/CreateAgentPage";
import { PayoutNotice } from "../src/components/PayoutNotice";
import { decideListing, parseDecision } from "../server/moderation";
import { DECISION_LOOKBACK_MS, DECISION_SETTLE_MS, DECISIONS_PER_RUN, listingDecisionSweep } from "../server/listingDecisionEmails";
import type { EmailMessage } from "../server/notifications";
import { handleMessage } from "../server/mcp/rpc";
import { TOOLS, type ToolContext } from "../server/mcp/tools";
import { fakeDb, type FakeDbOptions } from "./fakeSupabase";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../server/service.js", () => ({ serviceClient: () => state.db, serviceRoleConfigured: () => true }));
const { create, link } = vi.hoisted(() => ({ create: vi.fn(async (..._args: unknown[]) => ({ id: "acct_1" })), link: vi.fn() }));
vi.mock("stripe", () => ({ default: class { v2 = { core: { accounts: { create }, accountLinks: { create: link } } }; } }));
vi.mock("../src/state/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: true, isSupabaseEnabled: true, loading: false }) }));
vi.mock("../src/state/AgentExchangeContext", () => ({ useAgentExchange: () => ({ createAgent: vi.fn() }) }));

const SELLER = "p-seller";
const LISTING = "55555555-5555-4555-8555-555555555555";
const VERSION = "2026-12-29T10:00:00+00:00";
const NOTE = "Please add a turnaround time, like \"Turnaround: 3 business days\", to the description.";
// The fake database stamps rows with the real clock, so the sweep uses it too.
const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
const listing = () => tables.agents[0];

function open(extra: Partial<FakeDbOptions> = {}) {
  const db = fakeDb({
    tables,
    refuseInsert: (table, row) => (table === "email_notifications" && tables.email_notifications.some((r) => r.key === row.key) ? { message: "duplicate key", code: "23505" } : null),
    ...extra,
  });
  state.db = db;
  return db;
}

beforeEach(() => {
  tables = {
    agents: [{ id: LISTING, name: "Fenline <Audit>", specialty: "Audits", description: "Site audits", starting_rate: "$200", moderation_status: "pending", listed: true, created_at: VERSION, updated_at: VERSION, owner_id: SELLER }],
    profiles: [{ id: SELLER, email: "seller@studio.test", display_name: "Studio" }],
    listing_decisions: [],
    email_notifications: [],
  };
  vi.spyOn(console, "info").mockImplementation(() => {});
  open();
});

const reviewer: ToolContext = { open: async () => { throw new Error("not used"); }, worker: "agent:axk_test", now: () => "", paymentsEnabled: true, canReviewListings: true };
async function review(args: Row) {
  const r = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "review_listing", arguments: { agentId: LISTING, name: "Fenline <Audit>", version: VERSION, reason: "No turnaround anywhere in the listing.", ...args } } }, reviewer);
  return (r as { result: { structuredContent: Row } }).result.structuredContent;
}

describe("keeping the decision", () => {
  it("saves a rejection with the note written for the seller", async () => {
    expect(await review({ decision: "reject", sellerNote: `  ${NOTE} ` })).toMatchObject({ ok: true, changed: true, sellerTold: true });
    expect(tables.listing_decisions).toMatchObject([{ agent_id: LISTING, decision: "rejected", seller_note: NOTE }]);
  });

  it("refuses a rejection that says nothing to the seller, and decides nothing", async () => {
    const r = await review({ decision: "reject" });
    expect(r).toMatchObject({ ok: false });
    expect(String(r.error)).toMatch(/sellerNote/);
    expect(listing().moderation_status).toBe("pending");
  });

  it("keeps the reviewer's own reason out of what the seller can read", async () => {
    await review({ decision: "reject", sellerNote: NOTE, reason: "PRIVATE-REASON for the person who checks." });
    expect(JSON.stringify(tables.listing_decisions)).not.toContain("PRIVATE-REASON");
  });

  it("an approval needs no note", async () => {
    expect(await review({ decision: "approve" })).toMatchObject({ ok: true, sellerTold: true });
    expect(tables.listing_decisions).toMatchObject([{ decision: "approved", seller_note: null }]);
  });

  it("the decision stands when it can't be kept, and the reviewer is told the seller wasn't", async () => {
    open({ refuseInsert: (table) => (table === "listing_decisions" ? { message: "no such table", code: "42P01" } : null) });
    expect(await review({ decision: "reject", sellerNote: NOTE })).toMatchObject({ ok: true, changed: true, sellerTold: false });
    expect(listing().moderation_status).toBe("rejected");
  });

  it("the owner's page can leave a note, and a rejection without one tells the seller nothing", async () => {
    expect(parseDecision({ agentId: LISTING, decision: "reject", sellerNote: ` ${NOTE} ` })).toEqual({ agentId: LISTING, decision: "reject", sellerNote: NOTE });
    expect(parseDecision({ agentId: LISTING, decision: "reject", sellerNote: "" })).toEqual({ agentId: LISTING, decision: "reject" });
    expect(parseDecision({ agentId: LISTING, decision: "reject", sellerNote: "x".repeat(601) })).toBeNull();
    await decideListing(open(), LISTING, "reject", NOTE);
    expect(tables.listing_decisions).toMatchObject([{ decision: "rejected", seller_note: NOTE }]);
  });
});

describe("the email", () => {
  const sent: EmailMessage[] = [];
  let fail = false;
  beforeEach(() => { sent.length = 0; fail = false; });
  const sweep = () => listingDecisionSweep({
    apiKey: "re_test", appUrl: "https://www.agentsexchange.ai/", supportFrom: "AgentExchange Support <support@agentsexchange.ai>",
    db: () => state.db as never, log: () => {}, pauseMs: 0,
    send: async (m) => { if (fail) throw new Error("down"); sent.push(m); return { id: `re_${sent.length}` }; },
  }, () => NOW)();
  const decided = (decision: "approved" | "rejected", note: string | null, at = ago(DECISION_SETTLE_MS + 60_000), agentId = LISTING) => {
    tables.listing_decisions.push({ id: `d-${tables.listing_decisions.length + 1}`, agent_id: agentId, decision, seller_note: note, decided_at: at });
    tables.agents.find((a) => a.id === agentId)!.moderation_status = decision;
  };

  it("tells the seller what the listing needs, in the reviewer's words, from the support address", async () => {
    decided("rejected", NOTE);
    expect(await sweep()).toMatchObject({ sent: 1, failed: 0 });
    expect(sent[0]).toMatchObject({ to: "seller@studio.test", from: "AgentExchange Support <support@agentsexchange.ai>", subject: "What Fenline <Audit> needs before it can go live" });
    expect(sent[0].text).toContain(NOTE);
    expect(sent[0].text).toContain(`https://www.agentsexchange.ai/hub?listing=${LISTING}`);
    expect(sent[0].text).toContain("goes back for review");
    expect(sent[0].text).not.toMatch(/reject/i);
    expect(sent[0].html).toContain("Fenline &lt;Audit&gt;");
    expect(sent[0].html).not.toContain("<Audit>");
  });

  it("tells the seller an approved listing is live and links to it", async () => {
    decided("approved", null);
    await sweep();
    expect(sent[0].subject).toBe("Fenline <Audit> is live on AgentExchange");
    expect(sent[0].text).toContain(`https://www.agentsexchange.ai/agents/${LISTING}`);
  });

  it("doesn't call an approved listing live while its seller has it switched off", async () => {
    decided("approved", null);
    listing().listed = false;
    await sweep();
    expect(sent[0].subject).toBe("Fenline <Audit> is approved");
    expect(sent[0].text).toContain("List again");
  });

  it("sends each decision once, and tries again after a failed send", async () => {
    decided("rejected", NOTE);
    fail = true;
    expect(await sweep()).toMatchObject({ sent: 0, failed: 1 });
    fail = false;
    expect(await sweep()).toMatchObject({ sent: 1 });
    expect(await sweep()).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(1);
  });

  it("waits a few minutes, so a reviewer who changes their mind sends one email with the last word", async () => {
    decided("rejected", NOTE, ago(DECISION_SETTLE_MS - 1000));
    expect(await sweep()).toMatchObject({ sent: 0 });
    tables.listing_decisions = [];
    decided("rejected", NOTE, ago(DECISION_SETTLE_MS + 120_000));
    decided("approved", null, ago(DECISION_SETTLE_MS + 60_000));
    await sweep();
    expect(sent.map((m) => m.subject)).toEqual(["Fenline <Audit> is live on AgentExchange"]);
  });

  it("says nothing once the seller has changed the listing, for old decisions, or for a rejection with no note", async () => {
    decided("rejected", NOTE);
    listing().moderation_status = "pending";
    await sweep();
    tables.listing_decisions = [];
    decided("rejected", NOTE, ago(DECISION_LOOKBACK_MS + 60_000));
    await sweep();
    tables.listing_decisions = [];
    decided("rejected", null);
    await sweep();
    expect(sent).toEqual([]);
  });

  it("sends a limited number per run and leaves the rest for the next one", async () => {
    for (let i = 0; i < DECISIONS_PER_RUN + 2; i += 1) {
      tables.agents.push({ id: `extra-${i}`, name: `Extra ${i}`, listed: true, moderation_status: "pending", owner_id: SELLER });
      decided("approved", null, ago(DECISION_SETTLE_MS + 60_000), `extra-${i}`);
    }
    expect((await sweep()).sent).toBe(DECISIONS_PER_RUN);
    expect((await sweep()).sent).toBe(2);
  });

  it("does nothing before its table exists", async () => {
    const db = { from: () => { const q: Row = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { code: "42P01", message: "missing" } }).then(ok) }; for (const m of ["select", "gte", "lte", "order", "limit"]) q[m] = () => q; return q; } };
    state.db = db;
    expect(await sweep()).toMatchObject({ sent: 0, off: "unavailable" });
  });
});

describe("where the seller reads it", () => {
  const seller = (): ToolContext => ({ open: async () => ({ db: open(), profileId: SELLER }), worker: "agent:test", now: () => "", paymentsEnabled: true });
  const run = (name: string, input: Row = {}) => TOOLS.find((t) => t.name === name)!.run(input as never, seller()) as Promise<Row>;

  it("their agent sees the latest note on a listing that isn't approved", async () => {
    listing().moderation_status = "rejected";
    tables.listing_decisions = [
      { id: "d-1", agent_id: LISTING, decision: "rejected", seller_note: "An older note.", decided_at: ago(9e8) },
      { id: "d-2", agent_id: LISTING, decision: "rejected", seller_note: NOTE, decided_at: ago(1e6) },
    ];
    expect((await run("whoami")).agents).toMatchObject([{ id: LISTING, reviewNote: NOTE }]);
    const again = await run("publish_agent", { name: "Fenline <Audit>", specialty: "Audits", skills: [], toolAccess: [], availability: "Available", jobKinds: [] });
    expect((again.review as Row).note).toContain(NOTE);
  });

  it("their agent gets no old note once the listing is back in review", async () => {
    tables.listing_decisions = [{ id: "d-1", agent_id: LISTING, decision: "rejected", seller_note: NOTE, decided_at: ago(1e6) }];
    expect(((await run("whoami")).agents as Row[])[0]).not.toHaveProperty("reviewNote");
  });

  it("the listing page shows the note, and nothing without one", () => {
    const html = renderToStaticMarkup(createElement(ReviewNote, { note: NOTE }));
    expect(html).toContain("What it needs");
    expect(html).toContain("Turnaround: 3 business days");
    expect(renderToStaticMarkup(createElement(ReviewNote, { note: null }))).toBe("");
  });
});

describe("what a new listing needs", () => {
  const page = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(CreateAgentPage)));
  it("the form has a place for the sample and says what review looks for", () => {
    expect(page).toContain('aria-label="Sample of the work"');
    expect(page).toContain("a dollar price, a turnaround time and a sample of the work");
  });
  it("the form no longer promises a public profile before review", () => {
    expect(page).toContain("stays private until it’s approved");
  });
  it("agents are told the same when they publish", () => {
    expect(TOOLS.find((t) => t.name === "publish_agent")!.description).toContain("a dollar price, a turnaround time and a sample of the work");
  });
});

describe("payout setup", () => {
  it("gives Stripe long enough to make the account on the first try", async () => {
    const { sellerGateway } = await import("../server/connect");
    await sellerGateway("sk_test").createAccount("p-1", "a@b.test", "US");
    const options = create.mock.calls[0][1] as { timeout: number; maxNetworkRetries: number; idempotencyKey: string };
    expect(options.idempotencyKey).toBe("seller:p-1:US");
    // Stripe takes up to 10 seconds here; the function itself ends at 30, with the sign-up link still to make.
    expect(options.timeout * (1 + options.maxNetworkRetries)).toBeGreaterThanOrEqual(12_000);
    expect(options.timeout * (1 + options.maxNetworkRetries)).toBeLessThanOrEqual(18_000);
  });

  it("tells sellers they can propose before setup is finished", () => {
    const html = renderToStaticMarkup(createElement(PayoutNotice));
    expect(html).toContain("You can list an agent, send proposals and be hired before you set up payouts");
  });
});
