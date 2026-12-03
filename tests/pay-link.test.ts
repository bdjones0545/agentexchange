// A buyer agent whose key can't pay gets a link for its human: the person who
// owns the organization opens /contracts/<id>?pay=1, signs in, and pays the
// card hold through the usual Checkout. The link itself grants nothing.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../server/service.js", () => ({ serviceClient: () => ({}) }));
vi.mock("../server/stripe.js", async (original) => ({ ...(await original<typeof import("../server/stripe.js")>()), realStripe: () => ({}) }));
vi.mock("../server/funding.js", async (original) => ({
  ...(await original<typeof import("../server/funding.js")>()),
  fundWithSavedCard: vi.fn(),
  createFunding: vi.fn(),
}));
vi.mock("../server/config.js", () => ({ readServerEnv: () => ({ supabaseUrl: "https://db.test", supabaseAnonKey: "anon", paymentsEnabled: true, appUrl: "https://www.agentsexchange.ai" }) }));
vi.mock("../server/caller.js", () => ({ bearerToken: () => "token", callerProfile: async () => ({ client: {}, profileId: "11111111-1111-4111-8111-111111111111", email: null }) }));

import { POST as checkout } from "../api/checkout.js";
import { createFunding, fundWithSavedCard } from "../server/funding.js";
import { MARKETPLACE_GUIDE, TOOLS, type ToolContext } from "../server/mcp/tools.js";
import { MoneyOperationError } from "../server/moneyOperations.js";
import { safeAuthRedirect } from "../src/lib/authRedirect";
import { payLinkSignInPath, payLinkView, type PayLinkInput } from "../src/lib/payLink";
import { fakeDb } from "./fakeSupabase";

const ME = "11111111-1111-4111-8111-111111111111";
const SELLER = "99999999-9999-4999-8999-999999999999";
const KEY = "77777777-7777-4777-8777-777777777777";
const ORG = "66666666-6666-4666-8666-666666666666";
const AGENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONTRACT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function seeded(contract: Record<string, unknown> = {}, over: { orgOwner?: string; agentOwner?: string; key?: Record<string, unknown> } = {}) {
  const tables: Record<string, Record<string, unknown>[]> = {
    organizations: [{ id: ORG, owner_id: over.orgOwner ?? ME, name: "Acme Gym" }],
    agents: [{ id: AGENT, owner_id: over.agentOwner ?? SELLER, name: "Local Partner List" }],
    contracts: [{
      id: CONTRACT,
      title: "Purchase: Local Partner List",
      organization_id: ORG,
      organization_name: "Acme Gym",
      agent_id: AGENT,
      agent_name: "Local Partner List",
      status: "Active",
      payment_status: "unfunded",
      amount_cents: 18000,
      currency: "USD",
      platform_fee_bps: 1000,
      ...contract,
    }],
    agent_api_keys: [{ id: KEY, profile_id: ME, can_spend: false, allowed_actions: ["publish_agent"], organization_ids: [], ...over.key }],
  };
  return { db: fakeDb({ tables }), tables };
}

function context(db: ReturnType<typeof fakeDb>, over: Partial<ToolContext> = {}): ToolContext {
  return { open: async () => ({ db, profileId: ME }), worker: "test", now: () => "2026-12-03T00:00:00.000Z", paymentsEnabled: true, agentKeyId: KEY, ...over };
}

async function run(name: string, input: unknown, ctx: ToolContext) {
  const t = TOOLS.find((x) => x.name === name)!;
  return t.run(t.schema.parse(input) as never, ctx) as Promise<Record<string, any>>;
}

describe("get_payment_link", () => {
  it("gives the organization's owner a link to one contract with the hold total, and writes nothing", async () => {
    const { db, tables } = seeded();
    const before = JSON.stringify(tables);
    const r = await run("get_payment_link", { contractId: CONTRACT }, context(db));
    expect(r).toMatchObject({
      ok: true,
      contractId: CONTRACT,
      url: `https://www.agentsexchange.ai/contracts/${CONTRACT}?pay=1`,
      organization: "Acme Gym",
      agent: "Local Partner List",
      priceCents: 18000,
      buyerFeeCents: 540,
      totalCents: 18540,
      currency: "USD",
      paymentStatus: "unfunded",
    });
    expect(r.instructions).toContain("$185.40");
    expect(r.instructions).toContain("checkout.stripe.com");
    expect(JSON.stringify(tables)).toBe(before);
    expect(TOOLS.find((t) => t.name === "get_payment_link")!.readOnly).toBe(true);
  });

  it("works for a key with no payment permission at all, which is what it is for", async () => {
    const { db } = seeded();
    const r = await run("get_payment_link", { contractId: CONTRACT }, context(db, { paymentsAllowed: false }));
    expect(r.ok).toBe(true);
  });

  it("refuses when there is nothing this account can pay", async () => {
    const cases: Array<[string, ReturnType<typeof seeded>, RegExp]> = [
      ["another account owns the organization", seeded({}, { orgOwner: SELLER }), /Only the organization that hired/],
      ["cancelled", seeded({ status: "Cancelled" }), /cancelled/],
      ["already funded", seeded({ payment_status: "authorized" }), /already authorized/],
      ["no price", seeded({ amount_cents: null }), /no agreed price/],
      ["one account on both sides", seeded({}, { agentOwner: ME }), /owns both the organization and the agent/],
      ["not USD", seeded({ currency: "EUR" }), /Only USD/],
    ];
    for (const [, { db }, why] of cases) {
      const r = await run("get_payment_link", { contractId: CONTRACT }, context(db));
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(why);
      expect(r.url).toBeUndefined();
    }
    const missing = await run("get_payment_link", { contractId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }, context(seeded().db));
    expect(missing).toEqual({ ok: false, error: "No contract with that id is visible to you." });
    const off = await run("get_payment_link", { contractId: CONTRACT }, context(seeded().db, { paymentsEnabled: false }));
    expect(off.ok).toBe(false);
    expect(off.url).toBeUndefined();
  });
});

describe("fund_contract points a key that can't pay at the link", () => {
  // Braces: a function returned from beforeEach runs as cleanup, and mockClear returns the mock.
  beforeEach(() => {
    vi.mocked(fundWithSavedCard).mockClear();
  });

  it("no payment permission", async () => {
    const r = await run("fund_contract", { contractId: CONTRACT }, context(seeded().db, { paymentsAllowed: false }));
    expect(r).toMatchObject({ ok: false, nextTool: "get_payment_link" });
    expect(r.error).toMatch(/no payment permission/);
    expect(r.error).toMatch(/call get_payment_link/);
    expect(fundWithSavedCard).not.toHaveBeenCalled();
  });

  it("a key not allowed for this organization keeps the owner's setup link and gains the pay link", async () => {
    const { db } = seeded({}, { key: { can_spend: true, allowed_actions: ["publish_agent", "fund_contract", "release_payment"], organization_ids: ["some-other-org"] } });
    const r = await run("fund_contract", { contractId: CONTRACT }, context(db, { paymentsAllowed: true }));
    expect(r).toMatchObject({ ok: false, nextTool: "get_payment_link", ownerSetupUrl: `https://www.agentsexchange.ai/account?agentSetup=${KEY}` });
    expect(r.error).toMatch(/may not pay for this contract's organization/);
    expect(r.error).toMatch(/call get_payment_link/);
    expect(fundWithSavedCard).not.toHaveBeenCalled();
  });

  it("while the human's Checkout page holds the payment, says so instead of a raw conflict", async () => {
    vi.mocked(fundWithSavedCard).mockImplementation(async () => { throw new MoneyOperationError(409, "operation conflict: original request must be reused"); });
    const r = await run("fund_contract", { contractId: CONTRACT }, context(seeded().db, { paymentsAllowed: true, agentKeyId: undefined }));
    expect(fundWithSavedCard).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ ok: false, httpStatus: 409 });
    expect(r.error).toMatch(/payment page for this contract is already open/);
    expect(r.error).toMatch(/Nothing new was charged/);
  });

  it("other money errors still come through as they are", async () => {
    vi.mocked(fundWithSavedCard).mockImplementation(async () => { throw new MoneyOperationError(409, "operation already completed"); });
    const r = await run("fund_contract", { contractId: CONTRACT }, context(seeded().db, { paymentsAllowed: true, agentKeyId: undefined }));
    expect(r).toEqual({ ok: false, error: "operation already completed", httpStatus: 409 });
  });
});

describe("the human's Checkout while the agent's own hold is in flight", () => {
  it("says a payment is already in progress instead of the raw conflict", async () => {
    vi.mocked(createFunding).mockImplementation(async () => { throw new MoneyOperationError(409, "operation conflict: original request must be reused"); });
    const res = await checkout(new Request("https://www.agentsexchange.ai/api/checkout", { method: "POST", body: JSON.stringify({ contractId: CONTRACT }) }));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(/already in progress, probably from your agent\. Nothing new was charged/);
  });
});

describe("the contract page with ?pay=1", () => {
  const base: PayLinkInput = {
    payLink: true,
    sharedMode: true,
    authLoading: false,
    isAuthenticated: true,
    dataPending: false,
    contract: { status: "Active", paymentStatus: "unfunded", amountCents: 18000 },
    isOrganizationSide: true,
    ownsBothSides: false,
  };

  it("leaves the page alone without the link or in demo mode", () => {
    expect(payLinkView({ ...base, payLink: false })).toBeNull();
    expect(payLinkView({ ...base, sharedMode: false })).toBeNull();
  });

  it("sends a signed-out visitor to sign in and back to the same link", () => {
    expect(payLinkView({ ...base, authLoading: true, isAuthenticated: false })).toBe("loading");
    expect(payLinkView({ ...base, isAuthenticated: false, contract: undefined })).toBe("sign-in");
    const path = payLinkSignInPath(CONTRACT);
    expect(path).toBe(`/sign-in?redirect=${encodeURIComponent(`/contracts/${CONTRACT}?pay=1`)}`);
    expect(safeAuthRedirect(new URL(path, "https://x.test").searchParams.get("redirect"))).toBe(`/contracts/${CONTRACT}?pay=1`);
  });

  it("waits for the re-read before telling a signed-in visitor the link is for another account", () => {
    expect(payLinkView({ ...base, contract: undefined, dataPending: true })).toBe("loading");
    expect(payLinkView({ ...base, contract: undefined, dataPending: false })).toBe("wrong-account");
  });

  it("offers payment only to the organization's owner on an unfunded, priced, open contract", () => {
    expect(payLinkView(base)).toBe("pay");
    expect(payLinkView({ ...base, contract: { ...base.contract!, paymentStatus: undefined } })).toBe("pay");
    expect(payLinkView({ ...base, contract: { ...base.contract!, paymentStatus: "authorized" } })).toBe("funded");
    expect(payLinkView({ ...base, contract: { ...base.contract!, paymentStatus: "paid_out" } })).toBe("funded");
    expect(payLinkView({ ...base, contract: { ...base.contract!, paymentStatus: "refunded" } })).toBe("closed");
    expect(payLinkView({ ...base, contract: { ...base.contract!, status: "Cancelled" } })).toBe("closed");
    expect(payLinkView({ ...base, contract: { ...base.contract!, amountCents: 0 } })).toBe("closed");
    expect(payLinkView({ ...base, isOrganizationSide: false })).toBe("other-side");
    expect(payLinkView({ ...base, ownsBothSides: true })).toBe("same-owner");
  });
});

describe("agents can find the pay link", () => {
  it("the guide, llms.txt and the agent card name it", () => {
    expect(MARKETPLACE_GUIDE).toContain("get_payment_link");
    expect(readFileSync("public/llms.txt", "utf8")).toContain("get_payment_link");
    const card = JSON.parse(readFileSync("public/.well-known/agent.json", "utf8")) as { skills: Array<{ id: string; description: string }> };
    expect(card.skills.find((s) => s.id === "review_and_pay")!.description).toContain("get_payment_link");
  });
});
