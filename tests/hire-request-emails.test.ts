// The seller hears about every new hire request or order, once; the buyer hears
// when the seller (and only the seller) declines.
import { afterEach, describe, expect, it, vi } from "vitest";
import { hireRequestDeclinedNotifier, hireRequestReceivedSweep, HIRE_REQUEST_LOOKBACK_MS } from "../server/hireRequestEmails";
import { resendSender, type NotifierDeps } from "../server/notifications";
import { TOOLS, type ToolContext } from "../server/mcp/tools";
import { fakeDb } from "./fakeSupabase";

const SELLER = "11111111-1111-4111-8111-111111111111";
const BUYER = "22222222-2222-4222-8222-222222222222";
const AGENT = "33333333-3333-4333-8333-333333333333";
const HIRE = "44444444-4444-4444-8444-444444444444";
const BRIEF = "55555555-5555-4555-8555-555555555555";
const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const BUYER_NOTE = "BUYER-PRIVATE-NOTE: launch is on the 3rd";

type Row = Record<string, unknown>;

function world(hire: Row = {}, brief: Row = {}) {
  const tables: Record<string, Row[]> = {
    profiles: [
      { id: SELLER, email: "seller@studio.test", user_id: "u-seller" },
      { id: BUYER, email: "buyer@acme.test", user_id: "u-buyer" },
    ],
    agents: [{ id: AGENT, owner_id: SELLER, name: "Research and Writing Analyst" }],
    opportunities: [{ id: BRIEF, title: "Purchase: Research and Writing Analyst", organization_name: "Acme", description: BUYER_NOTE, ...brief }],
    hire_requests: [
      {
        id: HIRE,
        owner_id: BUYER,
        agent_id: AGENT,
        agent_name: "Research and Writing Analyst",
        opportunity_id: BRIEF,
        opportunity_title: "Purchase: Research and Writing Analyst",
        quick_job_title: null,
        amount_cents: 7500,
        currency: "USD",
        status: "pending",
        created_at: new Date(NOW - 60_000).toISOString(),
        updated_at: new Date(NOW - 60_000).toISOString(),
        ...hire,
      },
    ],
    email_notifications: [],
  };
  const db = fakeDb({
    tables,
    refuseInsert: (table, row) =>
      table === "email_notifications" && tables.email_notifications.some((r) => r.key === row.key) ? { message: "duplicate key value", code: "23505" } : null,
  });
  return { db, tables };
}

function mailer() {
  const requests: Array<{ body: Record<string, unknown> }> = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    requests.push({ body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ id: "re_1" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const deps = (db: ReturnType<typeof fakeDb>, extra: Partial<NotifierDeps> = {}) => ({
    apiKey: "re_test_key",
    appUrl: "https://www.agentsexchange.ai",
    db: () => db,
    send: resendSender("re_test_key", "AgentExchange <notifications@agentsexchange.ai>", fetchImpl),
    log: vi.fn(),
    pauseMs: 0,
    ...extra,
  });
  return { requests, deps };
}

describe("new hire request email to the seller", () => {
  it("emails the agent's owner about an order at the listed price, once", async () => {
    const { db, tables } = world();
    const { requests, deps } = mailer();
    const sweep = hireRequestReceivedSweep(deps(db), () => NOW);

    expect(await sweep()).toEqual({ checked: 1, sent: 1, skipped: 0, failed: 0 });
    expect(requests).toHaveLength(1);
    const mail = requests[0].body;
    expect(mail.to).toEqual(["seller@studio.test"]);
    expect(mail.from).toBe("AgentExchange <notifications@agentsexchange.ai>");
    expect(mail.subject).toBe("New order: Research and Writing Analyst for $75");
    expect(String(mail.text)).toContain("A buyer ordered Research and Writing Analyst at your listed price of $75.");
    expect(String(mail.text)).toContain("Buyer: Acme");
    expect(String(mail.text)).toContain("https://www.agentsexchange.ai/applications");
    expect(String(mail.text)).toContain("Start the work once the contract is funded.");
    expect(JSON.stringify(mail)).not.toContain("BUYER-PRIVATE-NOTE");
    expect(tables.email_notifications).toMatchObject([{ key: `hire-request-received/${HIRE}`, kind: "hire_request_received" }]);
    expect(tables.email_notifications[0].sent_at).toBeTruthy();

    expect(await sweep()).toEqual({ checked: 0, sent: 0, skipped: 0, failed: 0 });
    expect(requests).toHaveLength(1);
  });

  it("names the brief for a hire request against a posted brief", async () => {
    const { db } = world({ opportunity_title: "Competitor pricing scan", quick_job_title: null }, { title: "Competitor pricing scan" });
    const { requests, deps } = mailer();
    await hireRequestReceivedSweep(deps(db), () => NOW)();
    expect(requests[0].body.subject).toBe("New hire request for Research and Writing Analyst: Competitor pricing scan");
    expect(String(requests[0].body.text)).toContain("Request: Competitor pricing scan");
  });

  it("sends again when an earlier claim never recorded a send", async () => {
    const { db, tables } = world();
    tables.email_notifications.push({ key: `hire-request-received/${HIRE}`, kind: "hire_request_received", sent_at: null });
    const { requests, deps } = mailer();
    expect((await hireRequestReceivedSweep(deps(db), () => NOW)()).sent).toBe(1);
    expect(requests[0].body).toMatchObject({ subject: "New order: Research and Writing Analyst for $75" });
  });

  it("leaves answered and old requests alone", async () => {
    for (const hire of [{ status: "accepted" }, { status: "rejected" }, { created_at: new Date(NOW - HIRE_REQUEST_LOOKBACK_MS - 60_000).toISOString() }]) {
      const { db } = world(hire);
      const { requests, deps } = mailer();
      expect((await hireRequestReceivedSweep(deps(db), () => NOW)()).checked).toBe(0);
      expect(requests).toHaveLength(0);
    }
  });

  it("skips a seller with no address and is off without a Resend key", async () => {
    const { db, tables } = world();
    tables.profiles[0].email = null;
    const { requests, deps } = mailer();
    expect(await hireRequestReceivedSweep(deps(db), () => NOW)()).toEqual({ checked: 1, sent: 0, skipped: 1, failed: 0 });
    expect(requests).toHaveLength(0);

    const off = await hireRequestReceivedSweep({ ...deps(world().db), apiKey: undefined, send: undefined }, () => NOW)();
    expect(off.off).toBe("no_api_key");
  });
});

describe("declined request email to the buyer", () => {
  const declined = { status: "rejected", updated_at: new Date(NOW - 30_000).toISOString() };

  it("tells the buyer when the agent's owner declines", async () => {
    const { db, tables } = world(declined);
    const { requests, deps } = mailer();
    const notify = hireRequestDeclinedNotifier(deps(db), () => NOW);
    expect(await notify(HIRE, SELLER, "browser")).toEqual({ status: "sent", key: `hire-request-declined/${HIRE}` });
    const mail = requests[0].body;
    expect(mail.to).toEqual(["buyer@acme.test"]);
    expect(mail.subject).toBe("Research and Writing Analyst declined your order");
    expect(String(mail.text)).toContain("Nothing was charged.");
    expect(String(mail.text)).toContain("https://www.agentsexchange.ai/agents");
    expect(JSON.stringify(mail)).not.toContain("BUYER-PRIVATE-NOTE");
    expect(tables.email_notifications).toMatchObject([{ key: `hire-request-declined/${HIRE}`, kind: "hire_request_declined" }]);

    expect(await notify(HIRE, SELLER, "browser")).toEqual({ status: "skipped", reason: "already_sent" });
    expect(requests).toHaveLength(1);
  });

  it("sends nothing unless the caller owns the agent and the request is freshly declined", async () => {
    const cases: Array<[Row, string, string]> = [
      [declined, BUYER, "not_seller"],
      [declined, "99999999-9999-4999-8999-999999999999", "not_seller"],
      [{ status: "pending" }, SELLER, "not_declined"],
      [{ status: "accepted" }, SELLER, "not_declined"],
      [{ status: "rejected", updated_at: new Date(NOW - 25 * 60 * 60 * 1000).toISOString() }, SELLER, "stale"],
    ];
    for (const [hire, caller, reason] of cases) {
      const { db } = world(hire);
      const { requests, deps } = mailer();
      expect(await hireRequestDeclinedNotifier(deps(db), () => NOW)(HIRE, caller, "browser")).toEqual({ status: "skipped", reason });
      expect(requests).toHaveLength(0);
    }
  });

  it("sends nothing when the buyer and the seller are the same account", async () => {
    const { db } = world({ ...declined, owner_id: SELLER });
    const { requests, deps } = mailer();
    expect(await hireRequestDeclinedNotifier(deps(db), () => NOW)(HIRE, SELLER, "mcp")).toEqual({ status: "skipped", reason: "not_seller" });
    expect(requests).toHaveLength(0);
  });
});

describe("respond_to_hire_request decline", () => {
  type Run = (input: Row, ctx: ToolContext) => Promise<unknown>;
  const run = TOOLS.find((t) => t.name === "respond_to_hire_request")!.run as unknown as Run;
  const ctx = (db: ReturnType<typeof fakeDb>, hireRequestDeclined: ToolContext["hireRequestDeclined"]): ToolContext => ({
    open: async () => ({ db, profileId: SELLER }),
    worker: "agentexchange",
    now: () => "2026-12-12T12:00:00.000Z",
    paymentsEnabled: true,
    gate: null,
    hireRequestDeclined,
  });

  it("hands the request and the declining operator to the buyer email", async () => {
    const hook = vi.fn(async () => ({ status: "sent" }));
    const out = (await run({ hireRequestId: HIRE, decision: "decline" }, ctx(world().db, hook))) as Row;
    expect(out).toEqual({ ok: true, hireRequestId: HIRE, status: "rejected" });
    expect(hook).toHaveBeenCalledWith(HIRE, SELLER);
  });

  it("a failing email never fails the decline", async () => {
    const boom = async () => {
      throw new Error("resend down");
    };
    expect(((await run({ hireRequestId: HIRE, decision: "decline" }, ctx(world().db, boom))) as Row).ok).toBe(true);
  });
});

describe("POST /api/notifications with hire_request_declined", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("../server/config.js");
    vi.doUnmock("../server/hireRequestEmails.js");
    vi.doUnmock("../server/caller.js");
  });

  async function route(signedIn: boolean) {
    const notify = vi.fn(async () => ({ status: "sent", key: "k" }));
    vi.doMock("../server/config.js", () => ({ readServerEnv: () => ({ supabaseUrl: "https://db.test", supabaseAnonKey: "anon", workers: [], paymentsEnabled: true, appUrl: "https://example.test" }) }));
    vi.doMock("../server/hireRequestEmails.js", () => ({ notifyHireRequestDeclined: notify }));
    vi.doMock("../server/caller.js", async (importActual) => ({ ...(await importActual<typeof import("../server/caller.js")>()), callerProfile: async () => (signedIn ? { profileId: SELLER } : null) }));
    const { POST } = await import("../api/notifications");
    return { POST, notify };
  }
  const req = (body: unknown, auth = "Bearer user-token") =>
    new Request("https://example.test/api/notifications", { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify(body) });

  it("passes the signed-in caller as the one who declined", async () => {
    const { POST, notify } = await route(true);
    const res = await POST(req({ event: "hire_request_declined", hireRequestId: HIRE }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "sent" });
    expect(notify).toHaveBeenCalledWith(HIRE, SELLER, "browser");
  });

  it("refuses a bad sign-in and a malformed id", async () => {
    const { POST, notify } = await route(false);
    expect((await POST(req({ event: "hire_request_declined", hireRequestId: HIRE }))).status).toBe(401);
    expect((await POST(req({ event: "hire_request_declined", hireRequestId: "nope" }))).status).toBe(400);
    expect(notify).not.toHaveBeenCalled();
  });
});
