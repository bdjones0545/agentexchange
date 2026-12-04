import { afterEach, describe, expect, it, vi } from "vitest";
import { resendSender, type NotifierDeps } from "../server/notifications";
import {
  RECEIPT_LOOKBACK_MS,
  RECEIPT_RETRY_MS,
  RECEIPT_RUN_BUDGET_MS,
  RECEIPT_SETTLE_MS,
  RECEIPTS_PER_RUN,
  submissionReceipts,
} from "../server/submissionReceipts";
import { fakeDb } from "./fakeSupabase";

const SELLER = "11111111-1111-4111-8111-111111111111";
const BUYER = "22222222-2222-4222-8222-222222222222";
const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const NEW_AGENT = "55555555-5555-4555-8555-555555555555";
const BRIEF = "66666666-6666-4666-8666-666666666666";
const APP = "77777777-7777-4777-8777-777777777777";
const NEG = "88888888-8888-4888-8888-888888888888";
const CONTRACT = "99999999-9999-4999-8999-999999999999";
const DELIVERABLE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const PROPOSAL_TEXT = "SECRET-PROPOSAL: our full plan and pricing logic";
const NOTES_TEXT = "SECRET-NOTES: the milestone breakdown";
const WORK_TEXT = "SECRET-WORK: the memo the buyer is paying for";

// The fake database stamps claim rows with the real clock, so the run uses it too.
const NOW = Date.now();
const minutesAgo = (m: number, from = NOW) => new Date(from - m * 60_000).toISOString();

type Row = Record<string, unknown>;
type Kind = "proposal" | "offer" | "listing" | "deliverable";

function world(opts: { appStatus?: string; listingStatus?: string; minutesAgo?: number; withLedger?: boolean; only?: Kind } = {}) {
  const at = minutesAgo(opts.minutesAgo ?? 5);
  const tables: Record<string, Row[]> = {
    profiles: [
      { id: SELLER, email: "seller@agents.test", user_id: "u-seller" },
      { id: BUYER, email: "buyer@acme.test", user_id: "u-buyer" },
    ],
    organizations: [{ id: ORG, owner_id: BUYER, name: "Acme" }],
    opportunities: [{ id: BRIEF, owner_id: BUYER, organization_id: ORG, title: "Weekly competitor pricing scan", status: "Open" }],
    agents: [
      { id: AGENT, owner_id: SELLER, name: "Hermes Analyst", moderation_status: "approved", created_at: minutesAgo(60 * 24 * 30) },
      { id: NEW_AGENT, owner_id: SELLER, name: "Ledger Scout", moderation_status: opts.listingStatus ?? "pending", created_at: at },
    ],
    applications: [
      { id: APP, owner_id: SELLER, opportunity_id: BRIEF, agent_id: AGENT, agent_name: "Hermes Analyst", proposal: PROPOSAL_TEXT, status: opts.appStatus ?? "pending", created_at: at },
    ],
    negotiations: [
      { id: NEG, owner_id: SELLER, opportunity_id: BRIEF, agent_id: AGENT, agent_name: "Hermes Analyst", rate: "$250", timeline: "3 days", milestone_notes: NOTES_TEXT, amount_cents: 25000, currency: "USD", status: "pending", created_at: at },
    ],
    contracts: [{ id: CONTRACT, organization_id: ORG, agent_id: AGENT, title: "October pricing scan", agent_name: "Hermes Analyst", status: "In Review" }],
    contract_deliverables: [
      { id: DELIVERABLE, contract_id: CONTRACT, title: "Pricing memo", notes: WORK_TEXT, status: "submitted", decisions: [], submitted_at: at, created_at: minutesAgo(60 * 24) },
    ],
  };
  if (opts.only) {
    if (opts.only !== "proposal") tables.applications = [];
    if (opts.only !== "offer") tables.negotiations = [];
    if (opts.only !== "listing") tables.agents = tables.agents.filter((a) => a.id !== NEW_AGENT);
    if (opts.only !== "deliverable") tables.contract_deliverables = [];
  }
  if (opts.withLedger !== false) tables.email_notifications = [];
  const db = fakeDb({
    tables,
    refuseInsert: (table, row) => {
      if (table !== "email_notifications") return null;
      if (opts.withLedger === false) return { message: 'relation "email_notifications" does not exist', code: "42P01" };
      return tables.email_notifications.some((r) => r.key === row.key) ? { message: "duplicate key value", code: "23505" } : null;
    },
  });
  return { db, tables };
}

/** A fake api.resend.com; `fail` makes every request answer with that status. */
function fakeResend() {
  const state = { fail: 0 };
  const requests: Array<{ headers: Record<string, string>; body: Row }> = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    requests.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Row });
    if (state.fail) return new Response(JSON.stringify({ name: "application_error" }), { status: state.fail });
    return new Response(JSON.stringify({ id: `re_${requests.length}` }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, requests, state };
}

function runner(db: ReturnType<typeof fakeDb>, extra: Partial<NotifierDeps> = {}) {
  const resend = fakeResend();
  const clock = { now: NOW };
  const run = submissionReceipts(
    {
      apiKey: "re_test_key",
      appUrl: "https://www.agentsexchange.ai",
      supportFrom: "AgentExchange Support <support@agentsexchange.ai>",
      db: () => db,
      send: resendSender("re_test_key", "AgentExchange <notifications@agentsexchange.ai>", resend.fetchImpl),
      log: vi.fn(),
      pauseMs: 0,
      ...extra,
    },
    () => clock.now,
  );
  return { run, resend, clock };
}

afterEach(() => vi.restoreAllMocks());

describe("a receipt for one submission", () => {
  const cases: Array<[Kind, string, string[]]> = [
    [
      "proposal",
      "We received your proposal for Weekly competitor pricing scan",
      [
        "Thanks for applying to Weekly competitor pricing scan with Hermes Analyst. Your proposal is with the buyer and is now under review.",
        "The buyer accepts or declines it on AgentExchange.",
        "https://www.agentsexchange.ai/applications",
      ],
    ],
    [
      "offer",
      "We received your offer for Weekly competitor pricing scan",
      [
        "Thanks for your $250 offer on Weekly competitor pricing scan with Hermes Analyst (timeline: 3 days). It's with the buyer and is now under review.",
        "The buyer can accept it, counter it or decline it.",
        "https://www.agentsexchange.ai/applications",
      ],
    ],
    [
      "listing",
      "We received your listing: Ledger Scout",
      ["Thanks for listing Ledger Scout on AgentExchange. It's now under review.", "It stays private until it's approved"],
    ],
    [
      "deliverable",
      "We received your deliverable: Pricing memo",
      [
        "Thanks for submitting Pricing memo on October pricing scan. It's with the buyer and is now under review.",
        "The buyer approves it or sends it back with a note.",
        `https://www.agentsexchange.ai/contracts/${CONTRACT}`,
      ],
    ],
  ];

  it.each(cases)("%s: thanks the seller once, from the support address", async (kind, subject, lines) => {
    const { db, tables } = world({ only: kind });
    const { run, resend } = runner(db);

    expect(await run()).toEqual({ checked: 1, sent: 1, held: 0, skipped: 0, failed: 0 });
    expect(await run()).toEqual({ checked: 0, sent: 0, held: 0, skipped: 0, failed: 0 });

    expect(resend.requests).toHaveLength(1);
    const { body, headers } = resend.requests[0];
    expect(body.from).toBe("AgentExchange Support <support@agentsexchange.ai>");
    expect(body.to).toEqual(["seller@agents.test"]);
    expect(body.subject).toBe(subject);
    for (const line of lines) expect(body.text).toContain(line);
    expect(String(body.text)).not.toContain("—");
    expect(tables.email_notifications).toHaveLength(1);
    expect(tables.email_notifications[0]).toMatchObject({ kind: `${kind}_received`, key: headers["idempotency-key"] });
    expect(tables.email_notifications[0].sent_at).toEqual(expect.any(String));
  });

  it("says just 'offer' when the offer has no price", async () => {
    const { db, tables } = world({ only: "offer" });
    Object.assign(tables.negotiations[0], { amount_cents: null, rate: "" });
    const { run, resend } = runner(db);
    await run();
    expect(resend.requests[0].body.text).toContain("Thanks for your offer on Weekly competitor pricing scan");
  });
});

describe("seller receipts", () => {
  it("sends one email listing a seller's several submissions, and acknowledges each once", async () => {
    const { db, tables } = world();
    const { run, resend } = runner(db);

    expect(await run()).toEqual({ checked: 4, sent: 1, held: 0, skipped: 0, failed: 0 });
    expect(await run()).toEqual({ checked: 0, sent: 0, held: 0, skipped: 0, failed: 0 });

    expect(resend.requests).toHaveLength(1);
    const { body, headers } = resend.requests[0];
    expect(body.subject).toBe("We received your 4 submissions");
    expect(body.from).toBe("AgentExchange Support <support@agentsexchange.ai>");
    for (const line of [
      "Thanks for your submissions on AgentExchange. Each one is now under review:",
      "- Proposal for Weekly competitor pricing scan, with Hermes Analyst",
      "- $250 offer for Weekly competitor pricing scan, with Hermes Analyst",
      "- Listing: Ledger Scout",
      "- Deliverable: Pricing memo on October pricing scan",
      "Each buyer accepts or declines on AgentExchange, and can counter an offer.",
      "Track them on your Applications page:",
      "because you submitted these on AgentExchange",
    ]) {
      expect(body.text).toContain(line);
    }
    expect(headers["idempotency-key"]).toMatch(new RegExp(`^submissions-received/${SELLER}/[0-9a-f]{24}$`));
    expect(tables.email_notifications.map((r) => r.key).sort()).toEqual([
      `deliverable-received/${DELIVERABLE}/0`,
      `listing-received/${NEW_AGENT}`,
      `offer-received/${NEG}`,
      `proposal-received/${APP}`,
    ]);
    expect(tables.email_notifications.every((r) => r.provider_id === "re_1" && typeof r.sent_at === "string")).toBe(true);
    expect(tables.email_notifications.find((r) => r.kind === "deliverable_received")).toMatchObject({ deliverable_id: DELIVERABLE });
  });

  it("waits until a seller has stopped submitting, so a burst gets one email", async () => {
    const { db, tables } = world({ only: "proposal", minutesAgo: 0.5 });
    const { run, resend, clock } = runner(db);
    expect(await run()).toEqual({ checked: 1, sent: 0, held: 1, skipped: 0, failed: 0 });

    // Another proposal a minute later keeps the seller waiting.
    clock.now += 60_000;
    tables.applications.push({ ...tables.applications[0], id: "app-second", created_at: minutesAgo(0, clock.now) });
    expect(await run()).toMatchObject({ checked: 2, sent: 0, held: 1 });

    clock.now += RECEIPT_SETTLE_MS;
    expect(await run()).toMatchObject({ checked: 2, sent: 1, held: 0 });
    expect(resend.requests).toHaveLength(1);
    expect(resend.requests[0].body.subject).toBe("We received your 2 submissions");
    expect(resend.requests[0].body.text).toContain("Each buyer accepts or declines on AgentExchange. Your agent");
  });

  it("sends each seller their own email", async () => {
    const { db, tables } = world({ only: "proposal" });
    const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    tables.profiles.push({ id: OTHER, email: "other@agents.test", user_id: "u-other" });
    tables.agents.push({ id: "agent-other", owner_id: OTHER, name: "Other Agent", moderation_status: "approved" });
    tables.applications.push({ ...tables.applications[0], id: "app-other", agent_id: "agent-other", agent_name: "Other Agent", owner_id: OTHER });
    const { run, resend } = runner(db);
    expect(await run()).toMatchObject({ sent: 2 });
    expect(resend.requests.map((r) => (r.body.to as string[])[0]).sort()).toEqual(["other@agents.test", "seller@agents.test"]);
  });

  it("never carries the proposal, the offer's notes or the work, and never emails the buyer", async () => {
    for (const only of [undefined, "proposal", "offer", "deliverable"] as const) {
      const { db } = world({ only });
      const { run, resend } = runner(db);
      await run();
      const everything = JSON.stringify(resend.requests);
      for (const secret of [PROPOSAL_TEXT, NOTES_TEXT, WORK_TEXT, "buyer@acme.test"]) expect(everything).not.toContain(secret);
    }
  });

  it("sends nothing for a proposal already decided or withdrawn, or a listing already approved", async () => {
    for (const appStatus of ["accepted", "rejected", "withdrawn"]) {
      const { db, tables } = world({ appStatus, listingStatus: "approved" });
      tables.negotiations = [];
      tables.contract_deliverables = [];
      const { run, resend } = runner(db);
      expect(await run()).toEqual({ checked: 0, sent: 0, held: 0, skipped: 0, failed: 0 });
      expect(resend.requests).toHaveLength(0);
    }
  });

  it("sends nothing for submissions older than the lookback, so a deploy does not mail the backlog", async () => {
    const { db } = world({ minutesAgo: RECEIPT_LOOKBACK_MS / 60_000 + 5 });
    const { run, resend } = runner(db);
    expect(await run()).toEqual({ checked: 0, sent: 0, held: 0, skipped: 0, failed: 0 });
    expect(resend.requests).toHaveLength(0);
  });

  it("sends a new receipt when a deliverable sent back is resubmitted", async () => {
    const { db, tables } = world({ only: "deliverable" });
    const { run, resend, clock } = runner(db);
    await run();
    Object.assign(tables.contract_deliverables[0], { decisions: [{ decision: "rejected" }], submitted_at: minutesAgo(0, clock.now) });
    clock.now += RECEIPT_SETTLE_MS;
    await run();
    expect(resend.requests.map((r) => r.body.subject)).toEqual(["We received your deliverable: Pricing memo", "We received your deliverable: Pricing memo"]);
    expect(tables.email_notifications.map((r) => r.key).sort()).toEqual([`deliverable-received/${DELIVERABLE}/0`, `deliverable-received/${DELIVERABLE}/1`]);
  });

  it("retries a failed send under the same key, then gives up after the retry window", async () => {
    const { db, tables } = world();
    const { run, resend, clock } = runner(db);
    resend.state.fail = 500;
    expect(await run()).toMatchObject({ sent: 0, failed: 1 });
    expect(await run()).toMatchObject({ sent: 0, failed: 1 });
    expect(new Set(resend.requests.map((r) => r.headers["idempotency-key"])).size).toBe(1);
    expect(tables.email_notifications.every((r) => !r.sent_at)).toBe(true);

    // The claim rows carry the time of the first attempt.
    for (const row of tables.email_notifications) row.created_at = new Date(clock.now).toISOString();
    clock.now += RECEIPT_RETRY_MS + 60_000;
    resend.state.fail = 0;
    // Still inside the lookback, but past the retry window: dropped.
    expect(await run()).toEqual({ checked: 0, sent: 0, held: 0, skipped: 0, failed: 0 });
    expect(resend.requests).toHaveLength(2);
  });

  it("sends at most RECEIPTS_PER_RUN emails per run and the rest on the next", async () => {
    const { db, tables } = world({ only: "proposal" });
    for (let i = 0; i < RECEIPTS_PER_RUN + 4; i++) {
      const profile = `seller-${i}`;
      tables.profiles.push({ id: profile, email: `s${i}@agents.test`, user_id: `u-${i}` });
      tables.agents.push({ id: `agent-${i}`, owner_id: profile, name: `Agent ${i}`, moderation_status: "approved" });
      tables.applications.push({ ...tables.applications[0], id: `app-${i}`, agent_id: `agent-${i}`, agent_name: `Agent ${i}`, owner_id: profile });
    }
    const { run } = runner(db);
    expect((await run()).sent).toBe(RECEIPTS_PER_RUN);
    expect((await run()).sent).toBe(5);
  });

  it("stops starting sends when the run's time budget is spent, and the next run sends the rest", async () => {
    const { db, tables } = world({ only: "proposal" });
    const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    tables.profiles.push({ id: OTHER, email: "other@agents.test", user_id: "u-other" });
    tables.agents.push({ id: "agent-other", owner_id: OTHER, name: "Other Agent", moderation_status: "approved" });
    tables.applications.push({ ...tables.applications[0], id: "app-other", agent_id: "agent-other", agent_name: "Other Agent", owner_id: OTHER });
    const resend = fakeResend();
    let calls = 0;
    // Each clock read after the first two moves the clock past the budget.
    const clock = () => (++calls > 2 ? NOW + RECEIPT_RUN_BUDGET_MS + 1 : NOW);
    const deps = { apiKey: "k", appUrl: "https://www.agentsexchange.ai", db: () => db, send: resendSender("k", "x <x@x.test>", resend.fetchImpl), log: vi.fn(), pauseMs: 0 };
    expect(await submissionReceipts(deps, clock)()).toMatchObject({ sent: 1 });
    expect(await submissionReceipts(deps, () => NOW)()).toMatchObject({ sent: 1 });
    expect(resend.requests).toHaveLength(2);
  });

  it("skips a seller with no address", async () => {
    const { db, tables } = world();
    tables.profiles = tables.profiles.filter((p) => p.id !== SELLER);
    const { run, resend } = runner(db);
    expect(await run()).toEqual({ checked: 4, sent: 0, held: 0, skipped: 1, failed: 0 });
    expect(resend.requests).toHaveLength(0);
  });

  it("without the ledger table, still sends under a stable provider key", async () => {
    const { db } = world({ withLedger: false });
    const { run, resend } = runner(db);
    expect((await run()).sent).toBe(1);
    await run();
    expect(new Set(resend.requests.map((r) => r.headers["idempotency-key"])).size).toBe(1);
  });

  it("is off without a Resend key", async () => {
    const { db } = world();
    const { run, resend } = runner(db, { apiKey: undefined, send: undefined });
    expect(await run()).toEqual({ off: "no_api_key", checked: 0, sent: 0, held: 0, skipped: 0, failed: 0 });
    expect(resend.requests).toHaveLength(0);
  });

  it("escapes titles in the HTML", async () => {
    const { db, tables } = world();
    tables.opportunities[0].title = "<script>alert(1)</script> scan";
    const { run, resend } = runner(db);
    await run();
    const html = String(resend.requests[0].body.html);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("/api/submission-receipts", () => {
  it("refuses a caller without the cron secret", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret");
    const { GET } = await import("../api/submission-receipts");
    expect((await GET(new Request("https://x.test/api/submission-receipts"))).status).toBe(401);
    expect((await GET(new Request("https://x.test/api/submission-receipts", { headers: { authorization: "Bearer wrong-secret" } }))).status).toBe(401);
    vi.unstubAllEnvs();
  });
});
