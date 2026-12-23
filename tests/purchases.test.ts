// One-step Buy: consent at Buy, the hold when the seller accepts, the right
// email after it, and the 5-minute backstop that places missed holds and
// cancels orders left unanswered for 24 hours.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCardSetup, createFunding, type FundingDeps } from "../server/funding";
import { hireRequestReceivedSweep } from "../server/hireRequestEmails";
import type { ContractMoneyRow, Ledger, PaymentStatus } from "../server/ledger";
import { MoneyOperationError } from "../server/moneyOperations";
import { contractAcceptedEmail, resendSender } from "../server/notifications";
import {
  acceptanceHandler,
  authorizePurchase,
  MAX_HOLD_ATTEMPTS,
  placePurchaseHold,
  purchaseSweep,
  PURCHASE_ACCEPT_WINDOW_MS,
  type PurchaseDeps,
} from "../server/purchases";
import { offSessionHoldParams, type OffSessionChargeInput, type StripeGateway } from "../server/stripe";
import { TOOLS, type ToolContext } from "../server/mcp/tools";
import { holdNotice } from "../src/lib/payments";
import { fakeDb } from "./fakeSupabase";
import { memoryOperations } from "./money-operation-store";

const BUYER = "22222222-2222-4222-8222-222222222222";
const SELLER = "11111111-1111-4111-8111-111111111111";
const AGENT = "33333333-3333-4333-8333-333333333333";
const HIRE = "44444444-4444-4444-8444-444444444444";
const BRIEF = "55555555-5555-4555-8555-555555555555";
const CONTRACT = "66666666-6666-4666-8666-666666666666";
const ORG = "77777777-7777-4777-8777-777777777777";
const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

type Row = Record<string, unknown>;
type HoldMode = "ok" | "declined" | "action" | "down";

function world(opts: { consent?: Row | null; contract?: Row; hire?: Row; billing?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    profiles: [
      { id: SELLER, email: "seller@studio.test", user_id: "u-seller" },
      { id: BUYER, email: "buyer@acme.test", user_id: "u-buyer" },
    ],
    agents: [{ id: AGENT, owner_id: SELLER, name: "Research and Writing Analyst" }],
    opportunities: [{ id: BRIEF, title: "Purchase: Research and Writing Analyst", organization_name: "Acme" }],
    hire_requests: [
      {
        id: HIRE, owner_id: BUYER, agent_id: AGENT, agent_name: "Research and Writing Analyst", opportunity_id: BRIEF,
        opportunity_title: "Purchase: Research and Writing Analyst", quick_job_title: "Research and Writing Analyst",
        amount_cents: 7500, currency: "USD", status: "accepted", created_at: iso(NOW - 60 * 60_000), updated_at: iso(NOW - 60_000), ...opts.hire,
      },
    ],
    contracts: [
      {
        id: CONTRACT, source_type: "hire-request", source_id: HIRE, organization_id: ORG, agent_id: AGENT, agent_name: "Research and Writing Analyst",
        title: "Research and Writing Analyst", amount_cents: 7500, currency: "USD", payment_status: "unfunded", status: "Active",
        platform_fee_bps: 1500, created_at: iso(NOW - 60_000), ...opts.contract,
      },
    ],
    purchase_authorizations:
      opts.consent === null
        ? []
        : [
            {
              hire_request_id: HIRE, profile_id: BUYER, payment_method_id: "pm_buyer", card_brand: "visa", card_last4: "4242",
              amount_cents: 7500, total_cents: 7725, currency: "USD", expires_at: iso(NOW + 23 * 3600_000), status: "awaiting_seller",
              attempts: 0, failure: null, contract_id: null, payment_intent_id: null, ...opts.consent,
            },
          ],
    payments: [],
    email_notifications: [],
  };
  const db = fakeDb({
    tables,
    refuseInsert: (table, row) =>
      (table === "email_notifications" && tables.email_notifications.some((r) => r.key === row.key)) ||
      (table === "purchase_authorizations" && tables.purchase_authorizations.some((r) => r.hire_request_id === row.hire_request_id))
        ? { message: "duplicate key value", code: "23505" }
        : null,
  });
  const contract = () => tables.contracts[0];
  const ledger: Ledger = {
    async getContract(id) {
      const c = tables.contracts.find((r) => r.id === id);
      return c ? ({ ...c } as unknown as ContractMoneyRow) : null;
    },
    async getBillingAccount(profileId) {
      if (opts.billing === false || profileId !== BUYER) return null;
      return { profile_id: BUYER, stripe_customer_id: "cus_buyer", default_payment_method_id: "pm_buyer", card_brand: "visa", card_last4: "4242", agent_daily_cap_cents: 0, agent_per_contract_cap_cents: 0 };
    },
    async upsertBillingAccount() {},
    async agentSpendLast24h() { return 0; },
    async setPaymentStatus(_id, status: PaymentStatus) { contract().payment_status = status; },
    async recordPayment(p) {
      if (tables.payments.some((x) => x.provider_ref === p.providerRef)) return;
      tables.payments.push({ contract_id: p.contractId, provider_ref: p.providerRef, kind: p.kind, amount_cents: p.amountCents, status: p.status, metadata: p.metadata ?? {}, authorized_by: p.authorizedBy });
    },
    async updatePayment(ref, patch) { const p = tables.payments.find((x) => x.provider_ref === ref); if (p && patch.status) p.status = patch.status; },
    async findPaymentByRef(ref) { const p = tables.payments.find((x) => x.provider_ref === ref); return p ? { contract_id: String(p.contract_id), status: String(p.status) } : null; },
    async recordPayout() {},
    async claimEvent() { return true; },
    async finishEvent() {},
    async operatorProfileForAgent() { return SELLER; },
    async organizationOwner(id) { return id === ORG ? BUYER : null; },
    async authorizedPaymentRef(id) { const p = tables.payments.find((x) => x.contract_id === id && ["authorized", "captured"].includes(String(x.status))); return (p?.provider_ref as string) ?? null; },
    async endedFundingAttempts(id) { return tables.payments.filter((x) => x.contract_id === id && x.kind === "charge" && x.status === "failed").length; },
    async deliverableSummary() { return { total: 0, approved: 0, submitted: 0 }; },
  };
  let mode: HoldMode = "ok";
  const holds: OffSessionChargeInput[] = [];
  const log: string[] = [];
  const stripe: StripeGateway = {
    async createCustomer() { return { id: "cus_buyer" }; },
    async createSetupSession(input) { log.push(`setup ${input.successUrl} ${input.cancelUrl}`); return { id: "cs_setup", url: "https://checkout.stripe.test/setup" }; },
    async retrieveSetupIntentPaymentMethod() { return "pm_buyer"; },
    async retrievePaymentMethod(id) { return { id, brand: "visa", last4: "4242", expMonth: 12, expYear: 2030 }; },
    async createOffSessionHold(input) {
      holds.push(input);
      if (mode === "declined") throw Object.assign(new Error("Your card was declined."), { type: "StripeCardError", rawType: "card_error", code: "card_declined" });
      if (mode === "down") throw Object.assign(new Error("An error occurred with our connection to Stripe."), { type: "StripeConnectionError" });
      if (mode === "action") return { id: "pi_3ds", status: "requires_action" };
      return { id: "pi_buyer", status: "requires_capture" };
    },
    async retrievePaymentIntent(id) {
      return { id, status: "requires_capture", amount: 7725, amountReceived: 0, currency: "USD", contractId: CONTRACT, chargeId: "ch_1", captureBefore: Math.floor(NOW / 1000) + 7 * 86400, refunded: 0, disputed: false };
    },
    async createCheckoutSession(input) { log.push(`checkout ${input.idempotencyKey}`); return { id: "cs_pay", url: "https://checkout.stripe.test/cs_pay" }; },
    async capturePaymentIntent(id) { return { id, status: "succeeded", amountReceived: 7725 }; },
    async cancelPaymentIntent(id) { log.push(`cancel ${id}`); return { id, status: "canceled" }; },
    async refundPaymentIntent() { return { id: "re_1", status: "succeeded" }; },
    async retrieveCheckoutSession(id) { return { id, status: "open", paymentIntentId: null, contractId: CONTRACT }; },
    constructEvent() { throw new Error("not used"); },
  };
  const notify = vi.fn(async () => undefined);
  const funding: FundingDeps = { ledger, operations: memoryOperations(), stripe, appUrl: "https://www.agentsexchange.ai", notify };
  const deps: PurchaseDeps = { db, funding };
  return { tables, db, ledger, deps, funding, holds, log, notify, setMode: (m: HoldMode) => { mode = m; }, consent: () => tables.purchase_authorizations[0], contract };
}

function mailer() {
  const sent: Array<Record<string, unknown>> = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ id: "re_1" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { sent, send: resendSender("re_test_key", "AgentExchange <notifications@agentsexchange.ai>", fetchImpl) };
}

describe("consent at Buy", () => {
  const pending = { hire: { status: "pending", created_at: iso(NOW - 5_000) }, consent: null };

  it("records the saved card, the amounts the buyer saw and a 24-hour deadline, once", async () => {
    const w = world(pending);
    const consent = await authorizePurchase(w.db, w.ledger, { hireRequestId: HIRE, buyerProfileId: BUYER, totalCents: 7725 }, NOW);
    expect(consent).toEqual({ expiresAt: iso(NOW + PURCHASE_ACCEPT_WINDOW_MS), totalCents: 7725, card: { brand: "visa", last4: "4242" } });
    expect(w.tables.purchase_authorizations).toMatchObject([
      { hire_request_id: HIRE, profile_id: BUYER, payment_method_id: "pm_buyer", amount_cents: 7500, total_cents: 7725, currency: "USD" },
    ]);
    // A retried request returns the same consent and writes nothing new.
    await authorizePurchase(w.db, w.ledger, { hireRequestId: HIRE, buyerProfileId: BUYER, totalCents: 7725 }, NOW + 1000);
    expect(w.tables.purchase_authorizations).toHaveLength(1);
  });

  it("refuses an amount the buyer didn't see, someone else's order, and orders that can't carry a hold", async () => {
    const cases: Array<[Parameters<typeof world>[0], Partial<{ buyer: string; total: number }>, number, RegExp]> = [
      [pending, { total: 7700 }, 409, /total changed/],
      [pending, { buyer: SELLER }, 404, /not found/],
      [{ ...pending, hire: { status: "accepted", created_at: iso(NOW - 5_000) } }, {}, 409, /no longer waiting/],
      [{ ...pending, hire: { status: "pending", created_at: iso(NOW - 2 * 3600_000) } }, {}, 409, /too old/],
      [{ ...pending, billing: false }, {}, 409, /Add a card/],
    ];
    for (const [setup, input, status, message] of cases) {
      const w = world(setup);
      await expect(authorizePurchase(w.db, w.ledger, { hireRequestId: HIRE, buyerProfileId: input.buyer ?? BUYER, totalCents: input.total ?? 7725 }, NOW)).rejects.toMatchObject({ status, message: expect.stringMatching(message) });
      expect(w.tables.purchase_authorizations).toHaveLength(0);
    }
    const brief = world(pending);
    brief.tables.opportunities[0].title = "Competitor pricing scan";
    await expect(authorizePurchase(brief.db, brief.ledger, { hireRequestId: HIRE, buyerProfileId: BUYER, totalCents: 7725 }, NOW)).rejects.toMatchObject({ status: 409 });
    const own = world(pending);
    own.tables.agents[0].owner_id = BUYER;
    await expect(authorizePurchase(own.db, own.ledger, { hireRequestId: HIRE, buyerProfileId: BUYER, totalCents: 7725 }, NOW)).rejects.toMatchObject({ status: 409 });
  });
});

describe("the hold when the seller accepts", () => {
  it("holds the consented total on the consented card, off-session, and funds the contract once", async () => {
    const w = world();
    const first = await placePurchaseHold(w.deps, CONTRACT, NOW);
    expect(first).toMatchObject({ status: "held", totalCents: 7725, card: "Visa ending 4242", buyerProfileId: BUYER });
    expect(w.holds).toEqual([
      expect.objectContaining({ idempotencyKey: `fund:${CONTRACT}:buyer`, customerId: "cus_buyer", paymentMethodId: "pm_buyer", amountCents: 7725, currency: "USD", authorizedBy: "buyer" }),
    ]);
    expect(offSessionHoldParams(w.holds[0])).toMatchObject({ off_session: true, confirm: true, capture_method: "manual", metadata: { contractId: CONTRACT, authorizedBy: "buyer" } });
    expect(w.contract().payment_status).toBe("authorized");
    expect(w.tables.payments).toMatchObject([{ provider_ref: "pi_buyer", status: "authorized", amount_cents: 7725, authorized_by: "human", metadata: { offSession: true, purchase: HIRE } }]);
    expect(w.consent()).toMatchObject({ status: "held", payment_intent_id: "pi_buyer", contract_id: CONTRACT, attempts: 1 });
    expect(w.notify).toHaveBeenCalledWith({ event: "contract_funded", contractId: CONTRACT });

    expect(await placePurchaseHold(w.deps, CONTRACT, NOW)).toMatchObject({ status: "held" });
    expect(w.holds).toHaveLength(1);
  });

  it("a refused card leaves nothing held and the buyer's own Checkout opens a fresh attempt", async () => {
    const w = world();
    w.setMode("declined");
    expect(await placePurchaseHold(w.deps, CONTRACT, NOW)).toEqual({ status: "failed", reason: "card_declined" });
    expect(w.consent()).toMatchObject({ status: "hold_failed", failure: "card_declined" });
    expect(w.contract().payment_status).toBe("unfunded");
    expect(w.tables.payments).toMatchObject([{ provider_ref: `fund:${CONTRACT}:buyer`, status: "failed", metadata: { refused: "card_declined" } }]);

    const pay = await createFunding(w.funding, { contractId: CONTRACT, callerProfileId: BUYER });
    expect(pay.url).toBe("https://checkout.stripe.test/cs_pay");
    expect(w.log).toContain(`checkout fund:${CONTRACT}:1`);
    // Not retried: the buyer was sent to Checkout.
    expect(await placePurchaseHold(w.deps, CONTRACT, NOW)).toEqual({ status: "failed", reason: "card_declined" });
    expect(w.holds).toHaveLength(1);
  });

  it("releases an intent the bank wants the buyer present for", async () => {
    const w = world();
    w.setMode("action");
    expect(await placePurchaseHold(w.deps, CONTRACT, NOW)).toEqual({ status: "failed", reason: "requires_action" });
    expect(w.log).toContain("cancel pi_3ds");
    expect(w.tables.payments).toMatchObject([{ provider_ref: "pi_3ds", status: "failed" }]);
    expect(w.contract().payment_status).toBe("unfunded");
  });

  it("retries a passing failure under the same key, then hands the buyer to Checkout", async () => {
    const w = world();
    w.setMode("down");
    for (let attempt = 1; attempt < MAX_HOLD_ATTEMPTS; attempt += 1) {
      expect(await placePurchaseHold(w.deps, CONTRACT, NOW)).toMatchObject({ status: "retry" });
      expect(w.consent()).toMatchObject({ status: "awaiting_seller", attempts: attempt });
    }
    expect(new Set(w.holds.map((h) => h.idempotencyKey))).toEqual(new Set([`fund:${CONTRACT}:buyer`]));
    expect(await placePurchaseHold(w.deps, CONTRACT, NOW)).toMatchObject({ status: "failed" });
    expect(w.consent()).toMatchObject({ status: "hold_failed" });
    expect(w.tables.payments).toMatchObject([{ provider_ref: `fund:${CONTRACT}:buyer`, status: "failed", metadata: { refused: "gave_up" } }]);
    await createFunding(w.funding, { contractId: CONTRACT, callerProfileId: BUYER });
    expect(w.log).toContain(`checkout fund:${CONTRACT}:1`);
  });

  it("doesn't give up while its own last try is still running, or end a payment the buyer started another way", async () => {
    const w = world();
    w.consent().attempts = MAX_HOLD_ATTEMPTS;
    const begin = vi.spyOn(w.funding.operations, "begin").mockResolvedValue({ state: "busy" });
    expect(await placePurchaseHold(w.deps, CONTRACT, NOW)).toMatchObject({ status: "retry" });
    begin.mockRejectedValue(new MoneyOperationError(409, "operation conflict: original request must be reused"));
    expect(await placePurchaseHold(w.deps, CONTRACT, NOW)).toMatchObject({ status: "failed" });
    // A failed payment row would let the order be paid a second time.
    expect(w.tables.payments).toEqual([]);
    expect(w.holds).toHaveLength(0);
  });

  it("places no hold outside what the buyer agreed to", async () => {
    const late = world({ contract: { created_at: iso(NOW + 24 * 3600_000) } });
    expect(await placePurchaseHold(late.deps, CONTRACT, NOW)).toEqual({ status: "none", reason: "accepted_after_deadline" });
    expect(late.consent()).toMatchObject({ status: "skipped" });

    const repriced = world({ contract: { amount_cents: 9000 } });
    expect(await placePurchaseHold(repriced.deps, CONTRACT, NOW)).toEqual({ status: "failed", reason: "amount_mismatch" });

    const otherBuyer = world({ contract: { organization_id: "88888888-8888-4888-8888-888888888888" } });
    expect(await placePurchaseHold(otherBuyer.deps, CONTRACT, NOW)).toEqual({ status: "failed", reason: "buyer_mismatch" });

    const funded = world({ contract: { payment_status: "authorized" } });
    expect(await placePurchaseHold(funded.deps, CONTRACT, NOW)).toEqual({ status: "none", reason: "already_funded" });

    const plain = world({ consent: null });
    expect(await placePurchaseHold(plain.deps, CONTRACT, NOW)).toEqual({ status: "none", reason: "no_consent" });

    for (const w of [late, repriced, otherBuyer, funded, plain]) expect(w.holds).toHaveLength(0);
  });
});

describe("after an acceptance", () => {
  const handler = (w: ReturnType<typeof world>, send: ReturnType<typeof mailer>["send"], acceptedEmail = vi.fn(async () => ({ status: "sent" as const, key: "contract-accepted" }))) => ({
    acceptedEmail,
    run: acceptanceHandler({
      purchases: () => w.deps,
      notifier: { apiKey: "re_test_key", appUrl: "https://www.agentsexchange.ai", db: () => w.db, send, log: () => undefined },
      acceptedEmail,
      now: () => NOW,
    }),
  });

  it("tells the buyer their card is held instead of asking them to fund", async () => {
    const w = world();
    const { sent, send } = mailer();
    const h = handler(w, send);
    expect(await h.run(CONTRACT, "browser")).toEqual({ hold: "held", email: { status: "sent", key: `purchase-held/${CONTRACT}` } });
    expect(h.acceptedEmail).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ["buyer@acme.test"], subject: "Your order for Research and Writing Analyst was accepted" });
    expect(String(sent[0].text)).toContain("We placed a hold of $77.25 on Visa ending 4242.");
    expect(String(sent[0].text)).toContain(`https://www.agentsexchange.ai/contracts/${CONTRACT}`);
  });

  it("sends the funding email when the card refused or no consent applies, and nothing while a retry is due", async () => {
    for (const [setup, mode, hold] of [[{}, "declined", "failed"], [{ consent: null }, "ok", "none"]] as const) {
      const w = world(setup);
      w.setMode(mode);
      const { sent, send } = mailer();
      const h = handler(w, send);
      expect((await h.run(CONTRACT, "mcp")).hold).toBe(hold);
      expect(h.acceptedEmail).toHaveBeenCalledWith(CONTRACT, "mcp");
      expect(sent).toHaveLength(0);
    }
    const w = world();
    w.setMode("down");
    const { sent, send } = mailer();
    const h = handler(w, send);
    expect(await h.run(CONTRACT, "browser")).toEqual({ hold: "retry", email: { status: "skipped", reason: "hold_pending" } });
    expect(h.acceptedEmail).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it("says why the buyer has to fund an order whose card refused", () => {
    const base = { to: "buyer@acme.test", key: "k", contractTitle: "Research and Writing Analyst", agentName: "Research and Writing Analyst", price: "$75", contractUrl: "https://x.test/c" };
    expect(contractAcceptedEmail({ ...base, cardRefused: true }).text).toContain("Your saved card didn't accept the hold, so nothing was held.");
    expect(contractAcceptedEmail(base).text).not.toContain("saved card");
  });
});

describe("the 5-minute backstop", () => {
  const sweep = (w: ReturnType<typeof world>, send: ReturnType<typeof mailer>["send"], after = vi.fn(async () => ({ hold: "held" as const, email: { status: "sent" as const, key: "k" } })), at = NOW) => ({
    after,
    run: purchaseSweep({ db: w.db, afterContractAccepted: after, notifier: { apiKey: "re_test_key", appUrl: "https://www.agentsexchange.ai", db: () => w.db, send, log: () => undefined } }, () => at),
  });

  it("cancels an order left unanswered past its deadline and tells the buyer, once", async () => {
    const w = world({ hire: { status: "pending" }, consent: { expires_at: iso(NOW - 60_000) } });
    const { sent, send } = mailer();
    const s = sweep(w, send);
    expect(await s.run()).toMatchObject({ checked: 1, expired: 1 });
    expect(w.tables.hire_requests[0]).toMatchObject({ status: "rejected" });
    expect(w.consent()).toMatchObject({ status: "expired" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ["buyer@acme.test"], subject: "Your order for Research and Writing Analyst expired" });
    expect(String(sent[0].text)).toContain("Nothing was charged and no hold was placed.");
    expect(await s.run()).toMatchObject({ checked: 0, expired: 0 });
    expect(sent).toHaveLength(1);
  });

  it("leaves an order inside its deadline alone, and records a decline", async () => {
    // One minute before the deadline it is still the seller's to answer.
    const open = world({ hire: { status: "pending" }, consent: { expires_at: iso(NOW + 60_000) } });
    const { sent, send } = mailer();
    expect(await sweep(open, send).run()).toMatchObject({ checked: 1, expired: 0 });
    expect(open.tables.hire_requests[0]).toMatchObject({ status: "pending" });
    expect(open.consent()).toMatchObject({ status: "awaiting_seller" });

    const declined = world({ hire: { status: "rejected" } });
    expect(await sweep(declined, send).run()).toMatchObject({ declined: 1 });
    expect(declined.consent()).toMatchObject({ status: "declined" });
    expect(sent).toHaveLength(0);
  });

  it("places the hold for an acceptance whose call never arrived", async () => {
    const w = world();
    const { send } = mailer();
    const s = sweep(w, send);
    expect(await s.run()).toMatchObject({ checked: 1, held: 1 });
    expect(s.after).toHaveBeenCalledWith(CONTRACT, "cron");
  });
});

describe("the seller's order email", () => {
  it("states the deadline and the automatic hold, and waits for the consent to be saved", async () => {
    const w = world({ hire: { status: "pending", created_at: iso(NOW - 10_000) } });
    const { sent, send } = mailer();
    const run = hireRequestReceivedSweep({ apiKey: "re_test_key", appUrl: "https://www.agentsexchange.ai", db: () => w.db, send, log: () => undefined, pauseMs: 0 }, () => NOW);
    expect((await run()).checked).toBe(0);
    w.tables.hire_requests[0].created_at = iso(NOW - 40_000);
    expect((await run()).sent).toBe(1);
    expect(String(sent[0].text)).toContain("Accept or decline it on your Applications page by Dec 13, 11:00 AM UTC. If you don't answer by then, the order is cancelled.");
    expect(String(sent[0].text)).toContain("we place a hold on the buyer's card");
  });
});

describe("card setup from the Buy window", () => {
  it("returns to the listing with the window open, and only to a listing", async () => {
    const w = world();
    await createCardSetup(w.funding, { profileId: BUYER, returnPath: `/agents/${AGENT}` });
    expect(w.log).toContain(`setup https://www.agentsexchange.ai/agents/${AGENT}?buy=1&card=saved https://www.agentsexchange.ai/agents/${AGENT}?buy=1&card=cancelled`);
    for (const returnPath of ["https://evil.test/agents/x", "//evil.test", "/account", `/agents/${AGENT}/../../x`]) {
      await expect(createCardSetup(w.funding, { profileId: BUYER, returnPath })).rejects.toMatchObject({ status: 400 });
    }
  });
});

describe("the contract page after a refused card", () => {
  it("tells the buyer to fund it and the seller to wait", () => {
    const state = { holdExpiresAt: null, endedAttempts: 1, cardRefused: true };
    expect(holdNotice("unfunded", state, true, NOW / 1000)?.text).toMatch(/saved card didn't accept the hold/);
    expect(holdNotice("unfunded", state, false, NOW / 1000)?.text).toMatch(/Work waits until the buyer funds/);
    expect(holdNotice("unfunded", { ...state, cardRefused: false }, true, NOW / 1000)?.text).toMatch(/An earlier card hold ended/);
  });
});

describe("respond_to_hire_request accept on an order", () => {
  type Run = (input: Row, ctx: ToolContext) => Promise<unknown>;
  const run = TOOLS.find((t) => t.name === "respond_to_hire_request")!.run as unknown as Run;

  it("returns the contract already funded when the hold went through", async () => {
    const w = world({ hire: { status: "pending" } });
    w.tables.contracts.length = 0;
    const db = fakeDb({
      tables: w.tables,
      rpc: (name) => {
        if (name !== "materialize_hire_request_contract") return { data: null, error: { message: "no" } };
        const contract = { id: CONTRACT, title: "Research and Writing Analyst", payment_status: "unfunded", source_type: "hire-request", amount_cents: 7500, currency: "USD" };
        w.tables.contracts.push(contract);
        return { data: contract, error: null };
      },
    });
    const ctx: ToolContext = {
      open: async () => ({ db, profileId: SELLER }),
      worker: "agentexchange",
      now: () => iso(NOW),
      paymentsEnabled: true,
      gate: null,
      contractAccepted: async (id) => {
        w.tables.contracts.find((c) => c.id === id)!.payment_status = "authorized";
      },
    };
    const out = (await run({ hireRequestId: HIRE, decision: "accept" }, ctx)) as Row;
    expect(out).toMatchObject({ ok: true, status: "accepted", contract: { id: CONTRACT, paymentStatus: "authorized" }, note: "The buyer's card is held for this order. Start the work." });
  });
});

describe("POST /api/purchases", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("../server/config.js");
    vi.doUnmock("../server/caller.js");
    vi.doUnmock("../server/purchases.js");
    vi.doUnmock("../server/service.js");
    vi.doUnmock("../server/ledger.js");
  });

  async function route(signedIn: boolean) {
    const authorize = vi.fn(async () => ({ expiresAt: iso(NOW), totalCents: 7725, card: { brand: "visa", last4: "4242" } }));
    vi.doMock("../server/config.js", () => ({ readServerEnv: () => ({ supabaseUrl: "https://db.test", supabaseAnonKey: "anon", workers: [], paymentsEnabled: true, appUrl: "https://example.test" }) }));
    vi.doMock("../server/service.js", () => ({ serviceRoleConfigured: () => true, serviceClient: () => ({}) }));
    vi.doMock("../server/ledger.js", () => ({ supabaseLedger: () => ({}) }));
    vi.doMock("../server/purchases.js", async (importActual) => ({ ...(await importActual<typeof import("../server/purchases.js")>()), authorizePurchase: authorize }));
    vi.doMock("../server/caller.js", async (importActual) => ({ ...(await importActual<typeof import("../server/caller.js")>()), callerProfile: async () => (signedIn ? { profileId: BUYER } : null) }));
    const { POST } = await import("../api/purchases");
    return { POST, authorize };
  }
  const req = (body: unknown) =>
    new Request("https://example.test/api/purchases", { method: "POST", headers: { authorization: "Bearer user-token", "content-type": "application/json" }, body: JSON.stringify(body) });

  it("records consent for the signed-in buyer only", async () => {
    const { POST, authorize } = await route(true);
    const res = await POST(req({ hireRequestId: HIRE, totalCents: 7725 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, totalCents: 7725 });
    expect(authorize).toHaveBeenCalledWith({}, {}, { hireRequestId: HIRE, buyerProfileId: BUYER, totalCents: 7725 });
    expect((await POST(req({ hireRequestId: "nope", totalCents: 7725 }))).status).toBe(400);
  });

  it("refuses a bad sign-in", async () => {
    const { POST, authorize } = await route(false);
    expect((await POST(req({ hireRequestId: HIRE, totalCents: 7725 }))).status).toBe(401);
    expect(authorize).not.toHaveBeenCalled();
  });
});
