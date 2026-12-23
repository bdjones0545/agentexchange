import { memoryOperations } from "./money-operation-store";
import { MoneyOperationError } from "../server/moneyOperations";
import { describe, expect, it } from "vitest";
import { createCardSetup, createFunding, FundingError, fundWithSavedCard, handleStripeEvent, HOLD_KEPT_AFTER_DELIVERY, releaseFunds } from "../server/funding";
import { supabaseLedger, type ContractMoneyRow, type Ledger, type PaymentStatus } from "../server/ledger";
import { quoteContract } from "../server/pricing";
import { checkoutSessionParams, offSessionHoldParams, realStripe, setupSessionParams, signTestEvent, type StripeGateway } from "../server/stripe";
import { PENDING_CHECKOUT_GRACE_MS, reconcileMoney } from "../server/reconcile";

const ORG_OWNER = "org-profile";
const OPERATOR = "operator-profile";
const CONTRACT = "5c2da035-d87b-4a09-8e9e-ff0578abdcd3";

function fakeLedger(overrides: Partial<ContractMoneyRow> = {}) {
  const contract: ContractMoneyRow = {
    id: CONTRACT, organization_id: "org", agent_id: "agent", title: "One-pager", amount_cents: 18000, currency: "USD",
    payment_status: "unfunded", platform_fee_bps: 1500, status: "In Review", ...overrides,
  };
  const payments: Array<{ contract_id: string; provider_ref: string; kind: string; amount_cents: number; status: string; metadata: unknown }> = [];
  const payouts: Array<Record<string, unknown>> = [];
  const events = new Map<string, { type: string; outcome?: string }>();
  let deliverables: { total: number; approved: number; submitted: number; openDisputes?: number } = { total: 1, approved: 1, submitted: 0 };
  let billing: { profile_id: string; stripe_customer_id: string | null; default_payment_method_id: string | null; card_brand: string | null; card_last4: string | null; agent_daily_cap_cents: number; agent_per_contract_cap_cents?: number } | null = null;
  let agentSpent = 0;
  const ledger: Ledger = {
    async getBillingAccount(profileId) { return billing && billing.profile_id === profileId ? { ...billing, agent_per_contract_cap_cents: billing.agent_per_contract_cap_cents ?? 100000 } : null; },
    async upsertBillingAccount(profileId, patch) { billing = { profile_id: profileId, stripe_customer_id: null, default_payment_method_id: null, card_brand: null, card_last4: null, agent_daily_cap_cents: 100000, ...(billing ?? {}), ...patch } as typeof billing; },
    async agentSpendLast24h() { return agentSpent; },
    async getContract(id) { return id === contract.id ? { ...contract } : null; },
    async setPaymentStatus(_id, status: PaymentStatus) { contract.payment_status = status; },
    async recordPayment(p) { if(payments.some(x=>x.provider_ref===p.providerRef))return; payments.push({ contract_id: p.contractId, provider_ref: p.providerRef, kind: p.kind, amount_cents: p.amountCents, status: p.status, metadata: p.metadata ?? {} }); },
    async updatePayment(ref, patch) { const p = payments.find((x) => x.provider_ref === ref); if (!p) return; if (patch.status) p.status = patch.status; if (patch.providerRef) p.provider_ref = patch.providerRef; },
    async findPaymentByRef(ref) { const p = payments.find((x) => x.provider_ref === ref); return p ? { contract_id: p.contract_id, status: p.status } : null; },
    async recordPayout(p) { if(payouts.some(x=>x.contractId===p.contractId))return; payouts.push({ ...p, netCents: p.grossCents - p.feeCents }); },
    async claimEvent(id, type) { if (events.has(id)) return false; events.set(id, { type }); return true; },
    async finishEvent(id, outcome) { const e = events.get(id); if (e) e.outcome = outcome; },
    async operatorProfileForAgent() { return OPERATOR; },
    async organizationOwner() { return ORG_OWNER; },
    async authorizedPaymentRef(id) { const p = payments.find((x) => x.contract_id === id && x.kind === "charge" && ["authorized","captured"].includes(x.status)); return p?.provider_ref ?? null; },
    async deliverableSummary() { return deliverables; },
  };
  return { ledger, contract, payments, payouts, events, setDeliverables: (d: typeof deliverables) => { deliverables = d; }, setBilling: (b: typeof billing) => { billing = b; }, setAgentSpent: (c: number) => { agentSpent = c; } };
}

function fakeStripe(log: string[] = [], holdStatus = "requires_capture"): StripeGateway & { log: string[] } {
  return {
    log,
    async createCustomer(input) { log.push(`customer ${input.profileId}`); return { id: "cus_1" }; },
    async createSetupSession(input) { log.push(`setup ${input.customerId}`); return { id: "cs_setup_1", url: "https://checkout.stripe.test/setup" }; },
    async retrieveSetupIntentPaymentMethod(id) { log.push(`setupintent ${id}`); return "pm_1"; },
    async retrievePaymentMethod(id) { return { id, brand: "visa", last4: "4242", expMonth: 12, expYear: 2030 }; },
    async retrievePaymentIntent(id) { return {id,status:'requires_capture',amount:18540,amountReceived:0,currency:'USD',contractId:CONTRACT,chargeId:'ch_1',captureBefore:Math.floor(Date.now()/1000)+3600,refunded:0,disputed:false}; },
    async createOffSessionHold(input) { log.push(`hold ${input.amountCents} ${input.customerId} ${input.paymentMethodId}`); return { id: "pi_agent_1", status: holdStatus }; },
    async createCheckoutSession(input) { log.push(`checkout ${input.amountCents}+${input.buyerFeeCents} ${input.currency} ${input.successUrl}`); return { id: "cs_test_1", url: "https://checkout.stripe.test/cs_test_1" }; },
    async capturePaymentIntent(id) { log.push(`capture ${id}`); return { id, status: "succeeded", amountReceived: 18540 }; },
    async cancelPaymentIntent(id) { log.push(`cancel ${id}`); return { id, status: "canceled" }; },
    async refundPaymentIntent(id) { log.push(`refund ${id}`); return { id: "re_1", status: "succeeded" }; },
    async retrieveCheckoutSession(id) { log.push(`session ${id}`); return { id, status: "complete", paymentIntentId: "pi_1", contractId: CONTRACT }; },
    constructEvent() { throw new Error("not used"); },
  };
}

const stores = new WeakMap<Ledger, ReturnType<typeof memoryOperations>>();
const deps = (ledger: Ledger, stripe: StripeGateway, notify?: (e: { event: string; contractId: string }) => Promise<unknown>) => {
  let operations=stores.get(ledger);
  if(!operations) {
    operations=memoryOperations(async op=>{
      if(op.kind==='fund_agent') {
        const b=await ledger.getBillingAccount(op.profileId!);
        if(b && (await ledger.agentSpendLast24h(op.profileId!))+(op.amountCents ?? 0)>b.agent_daily_cap_cents) throw new MoneyOperationError(429,'agent spend cap');
      }
    }); stores.set(ledger,operations);
  }
  return {ledger,stripe,operations,appUrl:'https://www.agentsexchange.ai',notify};
};

describe("pricing", () => {
  it("quotes 3% on top for the buyer and 15% out of the price for the platform", () => {
    expect(quoteContract(18000, 1500)).toEqual({ amountCents: 18000, buyerFeeCents: 540, totalCents: 18540, platformFeeCents: 2700, operatorNetCents: 15300, currency: "USD" });
    expect(quoteContract(6000, 1500).platformFeeCents).toBe(900);
    // Minimum platform fee applies below $33.34 at 15%; minimum contract is $50.
    expect(() => quoteContract(4999, 1500)).toThrow(/at least/);
    expect(quoteContract(5000, 0).platformFeeCents).toBe(500);
  });
});

describe("createFunding", () => {
  it("replays a live attempt, and opens a new one only after the earlier hold ended", async () => {
    const f = fakeLedger();
    f.setDeliverables({ total: 0, approved: 0, submitted: 0 });
    let ended = 0;
    f.ledger.endedFundingAttempts = async () => ended;
    const s = fakeStripe();
    const first = await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    const replay = await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    expect(replay.url).toBe(first.url);
    expect(s.log.filter((line) => line.startsWith("checkout"))).toHaveLength(1);
    // The hold lapsed, was cancelled, or the Checkout was abandoned: the payment row is failed.
    ended = 1;
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    expect(s.log.filter((line) => line.startsWith("checkout"))).toHaveLength(2);
  });
  it("creates a manual-capture checkout for price + fee and records a pending payment", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    const r = await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    expect(r.url).toBe("https://checkout.stripe.test/cs_test_1");
    expect(r.quote.totalCents).toBe(18540);
    expect(s.log[0]).toBe(`checkout 18000+540 USD https://www.agentsexchange.ai/contracts/${CONTRACT}?funding=complete`);
    expect(f.payments).toEqual([expect.objectContaining({ provider_ref: "cs_test_1", status: "pending", amount_cents: 18540, kind: "charge" })]);
    // Funding is not authorized until Stripe says so.
    expect(f.contract.payment_status).toBe("unfunded");
  });
  it("refuses the agent side, an unpriced contract, and a contract that is not unfunded", async () => {
    await expect(createFunding(deps(fakeLedger().ledger, fakeStripe()), { contractId: CONTRACT, callerProfileId: OPERATOR })).rejects.toMatchObject({ status: 403 });
    await expect(createFunding(deps(fakeLedger({ amount_cents: null }).ledger, fakeStripe()), { contractId: CONTRACT, callerProfileId: ORG_OWNER })).rejects.toMatchObject({ status: 409 });
    await expect(createFunding(deps(fakeLedger({ payment_status: "authorized" }).ledger, fakeStripe()), { contractId: CONTRACT, callerProfileId: ORG_OWNER })).rejects.toMatchObject({ status: 409 });
    await expect(createFunding(deps(fakeLedger().ledger, fakeStripe()), { contractId: "00000000-0000-4000-8000-000000000000", callerProfileId: ORG_OWNER })).rejects.toBeInstanceOf(FundingError);
  });
  it("asks Stripe for a card-only Checkout, so the buyer gets a card hold and not Affirm, Klarna, Cash App Pay or a bank debit", () => {
    const params = checkoutSessionParams({ idempotencyKey: `fund:${CONTRACT}`, contractId: CONTRACT, title: "One-pager", currency: "USD", amountCents: 18000, buyerFeeCents: 540, successUrl: "https://www.agentsexchange.ai/ok", cancelUrl: "https://www.agentsexchange.ai/no" });
    expect(params.mode).toBe("payment");
    expect(params.payment_method_types).toEqual(["card"]);
    expect(params.payment_intent_data).toEqual({ capture_method: "manual", statement_descriptor_suffix: "AGENTEXCHANGE", metadata: { contractId: CONTRACT } });
    expect(params.line_items?.map((item) => item.price_data?.unit_amount)).toEqual([18000, 540]);
    // The saved card agents place off-session holds on is a card too.
    const setup = setupSessionParams({ customerId: "cus_1", profileId: ORG_OWNER, successUrl: "https://www.agentsexchange.ai/ok", cancelUrl: "https://www.agentsexchange.ai/no" });
    expect(setup.mode).toBe("setup");
    expect(setup.payment_method_types).toEqual(["card"]);
  });
  it("refuses, before any card is touched, a contract whose organization and agent have the same owner", async () => {
    // The database lets only an independent organization owner approve the work,
    // so a hold here could never be released.
    const f = fakeLedger();
    f.ledger.operatorProfileForAgent = async () => ORG_OWNER;
    f.setBilling({ profile_id: ORG_OWNER, stripe_customer_id: "cus_1", default_payment_method_id: "pm_1", card_brand: "visa", card_last4: "4242", agent_daily_cap_cents: 100000 });
    const s = fakeStripe();
    await expect(createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/same owner/) });
    await expect(fundWithSavedCard(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/same owner/) });
    expect(s.log).toEqual([]);
    expect(f.payments).toEqual([]);
    expect(f.contract.payment_status).toBe("unfunded");
    // Nothing was journaled either: once the agent is someone else's, funding goes through.
    f.ledger.operatorProfileForAgent = async () => OPERATOR;
    expect((await fundWithSavedCard(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER })).paymentStatus).toBe("authorized");
  });
  it("still lets the owner cancel a hold placed on a same-owner contract before the refusal existed", async () => {
    const f = fakeLedger({ payment_status: "authorized" });
    f.ledger.operatorProfileForAgent = async () => ORG_OWNER;
    f.payments.push({ contract_id: CONTRACT, provider_ref: "pi_1", kind: "charge", amount_cents: 18540, status: "authorized", metadata: {} });
    const s = fakeStripe();
    expect((await releaseFunds(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER, action: "cancel" })).paymentStatus).toBe("unfunded");
    expect(s.log).toEqual(["cancel pi_1"]);
  });
});

describe("webhook", () => {
  it("checkout.session.completed authorizes the hold, rekeys the payment, and pokes the worker once", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    const notified: string[] = [];
    const d = deps(f.ledger, s, async (e) => { notified.push(e.event); });
    const event = { id: "evt_1", type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_intent: "pi_1", metadata: { contractId: CONTRACT } } } };
    expect(await handleStripeEvent(d, event)).toEqual({ outcome: "authorized", contractId: CONTRACT });
    expect(f.contract.payment_status).toBe("authorized");
    expect(f.payments[0]).toMatchObject({ provider_ref: "pi_1", status: "authorized" });
    expect(notified).toEqual(["contract_funded"]);
    // Redelivery: claimed once, nothing repeats.
    expect(await handleStripeEvent(d, event)).toEqual({ outcome: "authorized", contractId: CONTRACT });
    expect(notified).toEqual(["contract_funded"]);
  });
  it("does not answer the webhook until the contract_funded dispatch has settled", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    let settled = false;
    const d = deps(f.ledger, s, async () => {
      await new Promise((r) => setTimeout(r, 30));
      settled = true;
    });
    await handleStripeEvent(d, { id: "evt_await", type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_intent: "pi_1", metadata: { contractId: CONTRACT } } } });
    expect(settled).toBe(true);
  });
  it("a canceled hold returns the contract to unfunded; a refund marks it refunded", async () => {
    const f = fakeLedger({ payment_status: "authorized" });
    f.payments.push({ contract_id: CONTRACT, provider_ref: "pi_1", kind: "charge", amount_cents: 18540, status: "authorized", metadata: {} });
    const d = deps(f.ledger, fakeStripe());
    expect((await handleStripeEvent(d, { id: "evt_2", type: "payment_intent.canceled", data: { object: { id: "pi_1" } } })).outcome).toBe("hold released");
    expect(f.contract.payment_status).toBe("unfunded");
    d.stripe.retrievePaymentIntent=async id=>({id,status:"succeeded",amount:18540,amountReceived:18540,currency:"USD",contractId:CONTRACT,chargeId:"ch_1",captureBefore:null,refunded:18540,disputed:false});
    f.contract.payment_status = "captured";
    f.payments[0].status = "captured";
    expect((await handleStripeEvent(d, { id: "evt_3", type: "charge.refunded", data: { object: { payment_intent: "pi_1", amount_refunded: 18540, currency: "usd" } } })).outcome).toBe("refunded");
    expect(f.contract.payment_status).toBe("refunded");
    expect(f.payments[1]).toMatchObject({ kind: "refund", amount_cents: 18540, status: "refunded" });
  });
  it("unknown events are recorded and ignored, never an error", async () => {
    const f = fakeLedger();
    expect((await handleStripeEvent(deps(f.ledger, fakeStripe()), { id: "evt_x", type: "customer.created", data: { object: {} } })).outcome).toBe("ignored: customer.created");
    expect(f.events.get("evt_x")?.outcome).toBe("ignored: customer.created");
  });
  it("verifies signatures with the real SDK and rejects a tampered body", () => {
    const stripe = realStripe("sk_test_dummy");
    const secret = "whsec_test_secret";
    const payload = JSON.stringify({ id: "evt_sig", object: "event", type: "checkout.session.completed", data: { object: { id: "cs_1" } } });
    const header = signTestEvent(payload, secret);
    expect(stripe.constructEvent(payload, header, secret).id).toBe("evt_sig");
    expect(() => stripe.constructEvent(payload.replace("cs_1", "cs_2"), header, secret)).toThrow();
    expect(() => stripe.constructEvent(payload, header, "whsec_other")).toThrow();
  });
});

describe("releaseFunds", () => {
  it("captures only when every deliverable is approved, then records the payout split", async () => {
    const f = fakeLedger({ payment_status: "authorized" });
    f.payments.push({ contract_id: CONTRACT, provider_ref: "pi_1", kind: "charge", amount_cents: 18540, status: "authorized", metadata: {} });
    const s = fakeStripe();
    f.setDeliverables({ total: 1, approved: 0, submitted: 1 });
    await expect(releaseFunds(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER, action: "capture" })).rejects.toMatchObject({ status: 409 });
    expect(s.log).toEqual([]);
    f.setDeliverables({ total: 1, approved: 1, submitted: 0 });
    const r = await releaseFunds(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER, action: "capture" });
    expect(r.paymentStatus).toBe("captured");
    expect(s.log).toEqual(["capture pi_1"]);
    expect(f.contract.payment_status).toBe("captured");
    expect(f.payouts).toEqual([expect.objectContaining({ contractId: CONTRACT, operatorProfileId: OPERATOR, grossCents: 18000, feeCents: 2700, netCents: 15300 })]);
  });
  it("an unresolved dispute blocks capture", async () => {
    const f = fakeLedger({ payment_status: "authorized" });
    f.payments.push({ contract_id: CONTRACT, provider_ref: "pi_1", kind: "charge", amount_cents: 18540, status: "authorized", metadata: {} });
    const s = fakeStripe();
    f.setDeliverables({ total: 1, approved: 1, submitted: 0, openDisputes: 1 });
    await expect(releaseFunds(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER, action: "capture" })).rejects.toMatchObject({ status: 409 });
    expect(s.log).toEqual([]);
    expect(f.contract.payment_status).toBe("authorized");
  });
  it.each([
    ["submitted", { total: 1, approved: 0, submitted: 1, delivered: 1 }],
    ["approved", { total: 1, approved: 1, submitted: 0, delivered: 1 }],
    ["sent back to draft", { total: 1, approved: 0, submitted: 0, delivered: 1 }],
    ["disputed", { total: 1, approved: 0, submitted: 1, delivered: 1, openDisputes: 1 }],
  ])("a buyer can't cancel the hold once work is %s", async (_state, deliverables) => {
    const f = fakeLedger({ payment_status: "authorized" });
    f.payments.push({ contract_id: CONTRACT, provider_ref: "pi_1", kind: "charge", amount_cents: 18540, status: "authorized", metadata: {} });
    f.setDeliverables(deliverables);
    const s = fakeStripe();
    await expect(releaseFunds(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER, action: "cancel" })).rejects.toMatchObject({ status: 409, message: HOLD_KEPT_AFTER_DELIVERY });
    expect(s.log).toEqual([]);
    expect(f.contract.payment_status).toBe("authorized");
  });
  it("counts work the buyer has seen, but not a seller's first draft, as delivered", async () => {
    const rows = [{ status: "draft", decisions: [] }, { status: "draft", decisions: [{ status: "rejected" }] }, { status: "submitted" }, { status: "approved" }];
    const query = (result: unknown) => { const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve(result).then(done) }; for (const m of ["select", "eq", "neq"]) q[m] = () => q; return q; };
    const client = { from: (table: string) => query(table === "disputes" ? { count: 0, error: null } : { data: rows, error: null }) };
    expect(await supabaseLedger(client as never).deliverableSummary(CONTRACT)).toEqual({ total: 4, delivered: 3, approved: 1, submitted: 1, openDisputes: 0 });
  });
  it("the agent side cannot release, and nothing is captured on an unfunded contract", async () => {
    const f = fakeLedger({ payment_status: "authorized" });
    await expect(releaseFunds(deps(f.ledger, fakeStripe()), { contractId: CONTRACT, callerProfileId: OPERATOR, action: "capture" })).rejects.toMatchObject({ status: 403 });
    const g = fakeLedger();
    await expect(releaseFunds(deps(g.ledger, fakeStripe()), { contractId: CONTRACT, callerProfileId: ORG_OWNER, action: "capture" })).rejects.toMatchObject({ status: 409 });
  });
  it("cancel releases the hold and returns the contract to unfunded", async () => {
    const f = fakeLedger({ payment_status: "authorized" });
    f.setDeliverables({ total: 0, approved: 0, submitted: 0 });
    f.payments.push({ contract_id: CONTRACT, provider_ref: "pi_1", kind: "charge", amount_cents: 18540, status: "authorized", metadata: {} });
    const s = fakeStripe();
    expect((await releaseFunds(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER, action: "cancel" })).paymentStatus).toBe("unfunded");
    expect(s.log).toEqual(["cancel pi_1"]);
    expect(f.payments[0].status).toBe("failed");
  });
});

describe("a contract paid again after its first hold was released", () => {
  const hold = (id: string) => ({ contract_id: CONTRACT, provider_ref: id, kind: "charge", amount_cents: 18540, status: "authorized", metadata: {} });
  const release = (d: ReturnType<typeof deps>, action: "capture" | "cancel") => releaseFunds(d, { contractId: CONTRACT, callerProfileId: ORG_OWNER, action });
  async function paidAgain() {
    const f = fakeLedger({ payment_status: "authorized" });
    f.ledger.endedFundingAttempts = async () => f.payments.filter((p) => p.kind === "charge" && p.status === "failed").length;
    f.payments.push(hold("pi_1"));
    const s = fakeStripe();
    const d = deps(f.ledger, s);
    f.setDeliverables({ total: 0, approved: 0, submitted: 0 });
    await release(d, "cancel");
    f.setDeliverables({ total: 1, approved: 1, submitted: 0 });
    f.payments.push(hold("pi_2"));
    f.contract.payment_status = "authorized";
    return { f, s, d };
  }

  it("captures the new hold once, and a repeat gets the same answer", async () => {
    const { f, s, d } = await paidAgain();
    expect((await release(d, "capture")).paymentStatus).toBe("captured");
    expect((await release(d, "capture")).paymentStatus).toBe("captured");
    expect(s.log).toEqual(["cancel pi_1", "capture pi_2"]);
    expect(f.contract.payment_status).toBe("captured");
    expect(f.payouts).toHaveLength(1);
  });

  it("releases the new hold when it is cancelled too", async () => {
    const { f, s, d } = await paidAgain();
    f.setDeliverables({ total: 0, approved: 0, submitted: 0 });
    expect((await release(d, "cancel")).paymentStatus).toBe("unfunded");
    expect(s.log).toEqual(["cancel pi_1", "cancel pi_2"]);
    expect(f.payments.map((p) => p.status)).toEqual(["failed", "failed"]);
  });

  it("stays paid when Stripe's notice about the first hold arrives late", async () => {
    const { f, d } = await paidAgain();
    const canceled = (id: string) => handleStripeEvent(d, { id: `evt_${id}`, type: "payment_intent.canceled", data: { object: { id } } });
    await canceled("pi_1");
    expect(f.contract.payment_status).toBe("authorized");
    await canceled("pi_2");
    expect(f.contract.payment_status).toBe("unfunded");
  });
});

describe("agent card", () => {
  it("card setup creates the customer once and returns the Stripe page", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    const r = await createCardSetup(deps(f.ledger, s), { profileId: ORG_OWNER, email: "org@test" });
    expect(r.url).toBe("https://checkout.stripe.test/setup");
    await createCardSetup(deps(f.ledger, s), { profileId: ORG_OWNER });
    expect(s.log.filter((l) => l.startsWith("customer"))).toHaveLength(1);
  });

  it("the setup webhook saves the payment method for the operator", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    f.setBilling({ profile_id: ORG_OWNER, stripe_customer_id: "cus_1", default_payment_method_id: null, card_brand: null, card_last4: null, agent_daily_cap_cents: 100000 });
    const r = await handleStripeEvent(deps(f.ledger, s), { id: "evt_setup", type: "checkout.session.completed", data: { object: { id: "cs_setup_1", mode: "setup", customer:"cus_1", setup_intent: "seti_1", metadata: { profileId: ORG_OWNER, purpose: "agent_card" } } } });
    expect(r.outcome).toBe("card saved");
    expect(await f.ledger.getBillingAccount(ORG_OWNER)).toMatchObject({ default_payment_method_id: "pm_1", card_brand: "visa", card_last4: "4242" });
  });

  it("an agent funds a contract off-session within the cap; the ledger marks it authorized_by agent", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    const notified: string[] = [];
    f.setBilling({ profile_id: ORG_OWNER, stripe_customer_id: "cus_1", default_payment_method_id: "pm_1", card_brand: "visa", card_last4: "4242", agent_daily_cap_cents: 100000 });
    const r = await fundWithSavedCard(deps(f.ledger, s, async (e) => { notified.push(e.event); }), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    expect(r.paymentStatus).toBe("authorized");
    expect(r.quote.totalCents).toBe(18540);
    expect(s.log).toEqual(["hold 18540 cus_1 pm_1"]);
    expect(f.contract.payment_status).toBe("authorized");
    expect(f.payments[0]).toMatchObject({ provider_ref: "pi_agent_1", status: "authorized", amount_cents: 18540 });
    expect(notified).toEqual(["contract_funded"]);
  });

  it("refuses without a saved card, over the cap, from the agent side, and when the hold is declined", async () => {
    const noCard = fakeLedger();
    await expect(fundWithSavedCard(deps(noCard.ledger, fakeStripe()), { contractId: CONTRACT, callerProfileId: ORG_OWNER })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/no saved card/) });

    const capped = fakeLedger();
    capped.setBilling({ profile_id: ORG_OWNER, stripe_customer_id: "cus_1", default_payment_method_id: "pm_1", card_brand: "visa", card_last4: "4242", agent_daily_cap_cents: 20000 });
    capped.setAgentSpent(5000);
    const s = fakeStripe();
    await expect(fundWithSavedCard(deps(capped.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER })).rejects.toMatchObject({ status: 429 });
    expect(s.log).toEqual([]);
    expect(capped.contract.payment_status).toBe("unfunded");

    const wrongSide = fakeLedger();
    wrongSide.setBilling({ profile_id: OPERATOR, stripe_customer_id: "cus_2", default_payment_method_id: "pm_2", card_brand: "visa", card_last4: "1111", agent_daily_cap_cents: 100000 });
    await expect(fundWithSavedCard(deps(wrongSide.ledger, fakeStripe()), { contractId: CONTRACT, callerProfileId: OPERATOR })).rejects.toMatchObject({ status: 403 });

    const declined = fakeLedger();
    declined.setBilling({ profile_id: ORG_OWNER, stripe_customer_id: "cus_1", default_payment_method_id: "pm_1", card_brand: "visa", card_last4: "4242", agent_daily_cap_cents: 100000 });
    await expect(fundWithSavedCard(deps(declined.ledger, fakeStripe([], "requires_payment_method")), { contractId: CONTRACT, callerProfileId: ORG_OWNER })).rejects.toMatchObject({ status: 409 });
    expect(declined.contract.payment_status).toBe("unfunded");
    expect(declined.payments).toEqual([]);
  });
});

describe('dedicated agent cards',()=>{
 function ready(){const f=fakeLedger();f.setBilling({profile_id:ORG_OWNER,stripe_customer_id:'cus_1',default_payment_method_id:'pm_shared',card_brand:'visa',card_last4:'4242',agent_daily_cap_cents:100000});return f;}
 it('funds from the dedicated card and binds the choice to the operation',async()=>{const f=ready();f.ledger.getAgentCard=async()=>({mode:'dedicated',payment_method_id:'pm_dedicated'});const s=fakeStripe();await fundWithSavedCard(deps(f.ledger,s),{contractId:CONTRACT,callerProfileId:ORG_OWNER,agentKeyId:'key'});expect(s.log).toContain('hold 18540 cus_1 pm_dedicated');expect(s.log.join()).not.toContain('pm_shared');});
 it('never falls back when dedicated setup is incomplete',async()=>{const f=ready();f.ledger.getAgentCard=async()=>({mode:'dedicated',payment_method_id:null});const s=fakeStripe();await expect(fundWithSavedCard(deps(f.ledger,s),{contractId:CONTRACT,callerProfileId:ORG_OWNER,agentKeyId:'key'})).rejects.toThrow('incomplete');expect(s.log).toEqual([]);});
 it('stops recovery when the selected card changed',async()=>{const f=ready();f.ledger.getAgentCard=async()=>({mode:'dedicated',payment_method_id:'pm_new'});const s=fakeStripe();await expect(fundWithSavedCard(deps(f.ledger,s),{contractId:CONTRACT,callerProfileId:ORG_OWNER,agentKeyId:'key',selectedPaymentMethod:'pm_old'})).rejects.toThrow('Card changed');expect(s.log).toEqual([]);});
 it('dedicated setup webhook leaves the owner shared card unchanged',async()=>{const f=ready();let saved:unknown;f.ledger.saveAgentCard=async(...args)=>{saved=args;return true;};await handleStripeEvent(deps(f.ledger,fakeStripe()),{id:'evt_dedicated',type:'checkout.session.completed',data:{object:{id:'cs',mode:'setup',customer:'cus_1',setup_intent:'si',metadata:{purpose:'agent_card',profileId:ORG_OWNER,agentKeyId:'key',setupToken:'nonce'}}}});expect(saved).toMatchObject([ORG_OWNER,'key','nonce',{id:'pm_1'}]);expect((await f.ledger.getBillingAccount(ORG_OWNER))?.default_payment_method_id).toBe('pm_shared');});
 it('ignores superseded dedicated setup without changing the shared card',async()=>{const f=ready();f.ledger.saveAgentCard=async()=>false;await handleStripeEvent(deps(f.ledger,fakeStripe()),{id:'evt_stale',type:'checkout.session.completed',data:{object:{id:'cs',mode:'setup',customer:'cus_1',setup_intent:'si',metadata:{purpose:'agent_card',profileId:ORG_OWNER,agentKeyId:'key',setupToken:'old'}}}});expect(f.events.get('evt_stale')?.outcome).toMatch(/superseded/);expect((await f.ledger.getBillingAccount(ORG_OWNER))?.default_payment_method_id).toBe('pm_shared');});
});

describe("the Stripe account shared with TrainChat", () => {
  it("names AgentExchange on the card statement for Checkout and agent holds", () => {
    const hold = offSessionHoldParams({ idempotencyKey: "k", contractId: CONTRACT, customerId: "cus_1", paymentMethodId: "pm_1", currency: "USD", amountCents: 18540, description: "One-pager" });
    expect(hold).toMatchObject({ capture_method: "manual", off_session: true, confirm: true, statement_descriptor_suffix: "AGENTEXCHANGE", metadata: { contractId: CONTRACT, authorizedBy: "agent" } });
    const checkout = checkoutSessionParams({ idempotencyKey: "k", contractId: CONTRACT, title: "One-pager", currency: "USD", amountCents: 18000, buyerFeeCents: 540, successUrl: "https://www.agentsexchange.ai/ok", cancelUrl: "https://www.agentsexchange.ai/no" });
    expect(checkout.payment_intent_data?.statement_descriptor_suffix).toBe("AGENTEXCHANGE");
  });

  it("ignores another product's Checkout sessions, whatever client_reference_id they carry", async () => {
    const f = fakeLedger();
    const claimed: Array<string | null | undefined> = [];
    const claim = f.ledger.claimEvent;
    f.ledger.claimEvent = async (id, type, contractId) => { claimed.push(contractId); return claim(id, type, contractId); };
    const d = deps(f.ledger, fakeStripe());
    const session = (id: string, ref: string) => ({ id, type: "checkout.session.completed", data: { object: { id: `cs_${id}`, mode: "payment", payment_intent: `pi_${id}`, client_reference_id: ref, metadata: {} } } });
    expect(await handleStripeEvent(d, session("tc1", "trainchat-user-42"))).toEqual({ outcome: "ignored: missing ids", contractId: undefined });
    expect(await handleStripeEvent(d, session("tc2", "00000000-0000-4000-8000-000000000000"))).toMatchObject({ outcome: "ignored: contract not found" });
    expect(claimed).toEqual([null, "00000000-0000-4000-8000-000000000000"]);
    expect(f.contract.payment_status).toBe("unfunded");
    expect(f.payments).toEqual([]);
  });

  it("records an event whose id is not one of our contracts instead of failing the webhook", async () => {
    const inserts: Array<Record<string, unknown>> = [];
    const client = { from: () => ({ insert: async (row: Record<string, unknown>) => { inserts.push(row); return { error: row.contract_id ? { code: "23503", message: "violates foreign key constraint" } : null }; } }) };
    expect(await supabaseLedger(client as never).claimEvent("evt_tc", "checkout.session.completed", "00000000-0000-4000-8000-000000000000")).toBe(true);
    expect(inserts.map((r) => r.contract_id)).toEqual(["00000000-0000-4000-8000-000000000000", null]);
  });
});

describe("a contract cancelled while its Checkout page was open", () => {
  const completed = (id: string) => ({ id, type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_intent: "pi_1", metadata: { contractId: CONTRACT } } } });

  it("releases the hold the buyer just placed instead of funding the contract", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    f.contract.status = "Cancelled"; // decline_contract, while the buyer is still on checkout.stripe.com
    const notified: string[] = [];
    const r = await handleStripeEvent(deps(f.ledger, s, async (e) => { notified.push(e.event); }), completed("evt_cancelled"));
    expect(r).toEqual({ outcome: "hold released: contract cancelled", contractId: CONTRACT });
    expect(s.log).toContain("cancel pi_1");
    expect(f.payments[0]).toMatchObject({ provider_ref: "pi_1", status: "failed" });
    expect(f.contract.payment_status).toBe("unfunded");
    expect(f.payouts).toEqual([]);
    expect(notified).toEqual([]);
  });

  it("stops for review, moving nothing, if the payment was somehow already captured", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    f.contract.status = "Cancelled";
    s.retrievePaymentIntent = async (id) => ({ id, status: "succeeded", amount: 18540, amountReceived: 18540, currency: "USD", contractId: CONTRACT, chargeId: "ch_1", captureBefore: null, refunded: 0, disputed: false });
    await expect(handleStripeEvent(deps(f.ledger, s), completed("evt_captured"))).rejects.toThrow(/needs review/);
    expect(s.log.filter((l) => l.startsWith("cancel") || l.startsWith("refund"))).toEqual([]);
    expect(f.contract.payment_status).toBe("unfunded");
    expect(f.payouts).toEqual([]);
  });
});

describe("Stripe idempotency keys follow the funding attempt", () => {
  it("a Checkout after an ended attempt gets a new session, not the expired one", async () => {
    const f = fakeLedger();
    f.setDeliverables({ total: 0, approved: 0, submitted: 0 });
    let ended = 0;
    f.ledger.endedFundingAttempts = async () => ended;
    const s = fakeStripe();
    const keys: string[] = [];
    const create = s.createCheckoutSession;
    s.createCheckoutSession = async (input) => { keys.push(input.idempotencyKey); return create(input); };
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    ended = 1;
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    // The first attempt keeps the key it always had, so an in-flight retry still replays.
    expect(keys).toEqual([`fund:${CONTRACT}`, `fund:${CONTRACT}:1`]);
  });

  it("an agent hold after a cancelled one is placed again instead of replaying the cancelled PaymentIntent", async () => {
    const f = fakeLedger();
    f.setDeliverables({ total: 0, approved: 0, submitted: 0 });
    let ended = 0;
    f.ledger.endedFundingAttempts = async () => ended;
    f.setBilling({ profile_id: ORG_OWNER, stripe_customer_id: "cus_1", default_payment_method_id: "pm_1", card_brand: "visa", card_last4: "4242", agent_daily_cap_cents: 100000 });
    const s = fakeStripe();
    const keys: string[] = [];
    s.createOffSessionHold = async (input) => { keys.push(input.idempotencyKey); return { id: `pi_agent_${keys.length}`, status: "requires_capture" }; };
    await fundWithSavedCard(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    await releaseFunds(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER, action: "cancel" });
    ended = 1;
    await fundWithSavedCard(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    expect(keys).toEqual([`fund:${CONTRACT}`, `fund:${CONTRACT}:1`]);
    expect(f.contract.payment_status).toBe("authorized");
  });
});

describe("reconcile repairs a Checkout whose webhook was lost", () => {
  const NOW = Date.parse("2026-12-03T12:00:00Z");
  function reconcileClient(pending: Array<{ provider_ref: string; contract_id: string }>, held: Array<{ provider_ref: string; contract_id: string }> = []) {
    const queries: Array<{ table: string; calls: string[] }> = [];
    const client = {
      from(table: string) {
        const q = { table, calls: [] as string[] };
        queries.push(q);
        const b: Record<string, unknown> = {};
        for (const m of ["select", "is", "in", "lt", "lte", "order", "limit", "eq", "update", "or"]) {
          b[m] = (...a: unknown[]) => { q.calls.push(`${m}(${a.map((x) => JSON.stringify(x)).join(",")})`); return b; };
        }
        const pendingRead = () => table === "payments" && q.calls.some((c) => c.startsWith("select(")) && q.calls.includes('eq("status","pending")');
        const heldRead = () => table === "payments" && q.calls.includes('in("status",["authorized","captured"])');
        b.then = (resolve: (v: unknown) => unknown) => resolve({ data: pendingRead() ? pending : heldRead() ? held : [], error: null });
        return b;
      },
    };
    return { client, queries };
  }
  const run = (client: unknown, d: ReturnType<typeof deps>) => reconcileMoney(client as never, d as never, {} as never, () => NOW, "test");

  it("funds the contract from the paid session, tells the worker once, and a late webhook changes nothing", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    const notified: string[] = [];
    const d = deps(f.ledger, s, async (e) => { notified.push(e.event); });
    const report = await run(reconcileClient([{ provider_ref: "cs_test_1", contract_id: CONTRACT }]).client, d);
    expect(report).toMatchObject({ checked: 1, failed: 0 });
    expect(f.contract.payment_status).toBe("authorized");
    expect(f.payments[0]).toMatchObject({ provider_ref: "pi_1", status: "authorized" });
    expect(notified).toEqual(["contract_funded"]);
    // Stripe's own retry finally lands.
    expect((await handleStripeEvent(d, { id: "evt_late", type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_intent: "pi_1", metadata: { contractId: CONTRACT } } } })).outcome).toBe("authorized");
    expect(f.contract.payment_status).toBe("authorized");
    expect(f.payments.filter((p) => p.kind === "charge")).toHaveLength(1);
    expect(notified).toEqual(["contract_funded"]);
  });

  it("marks an expired session failed so the buyer can try again, and leaves an open one alone", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    s.retrieveCheckoutSession = async (id) => ({ id, status: "open", paymentIntentId: null, contractId: CONTRACT });
    await run(reconcileClient([{ provider_ref: "cs_test_1", contract_id: CONTRACT }]).client, deps(f.ledger, s));
    expect(f.payments[0]).toMatchObject({ provider_ref: "cs_test_1", status: "pending" });
    s.retrieveCheckoutSession = async (id) => ({ id, status: "expired", paymentIntentId: null, contractId: CONTRACT });
    await run(reconcileClient([{ provider_ref: "cs_test_1", contract_id: CONTRACT }]).client, deps(f.ledger, s));
    expect(f.payments[0]).toMatchObject({ provider_ref: "cs_test_1", status: "failed" });
    expect(f.contract.payment_status).toBe("unfunded");
  });

  it("finds a lapsed hold, and leaves the contract paid when a newer hold pays for it", async () => {
    const f = fakeLedger({ payment_status: "authorized" });
    for (const id of ["pi_1", "pi_2"]) f.payments.push({ contract_id: CONTRACT, provider_ref: id, kind: "charge", amount_cents: 18540, status: "authorized", metadata: {} });
    const s = fakeStripe();
    const read = s.retrievePaymentIntent;
    s.retrievePaymentIntent = async (id) => ({ ...(await read(id)), status: "canceled" });
    const check = (id: string) => run(reconcileClient([], [{ provider_ref: id, contract_id: CONTRACT }]).client, deps(f.ledger, s));
    expect(await check("pi_1")).toMatchObject({ checked: 1, failed: 0 });
    expect(f.contract.payment_status).toBe("authorized");
    await check("pi_2");
    expect(f.contract.payment_status).toBe("unfunded");
  });

  it("asks only about sessions pending past the grace period, and refuses one that names another contract", async () => {
    const f = fakeLedger();
    const s = fakeStripe();
    await createFunding(deps(f.ledger, s), { contractId: CONTRACT, callerProfileId: ORG_OWNER });
    s.retrieveCheckoutSession = async (id) => ({ id, status: "complete", paymentIntentId: "pi_1", contractId: "00000000-0000-4000-8000-000000000000" });
    const { client, queries } = reconcileClient([{ provider_ref: "cs_test_1", contract_id: CONTRACT }]);
    expect(await run(client, deps(f.ledger, s))).toMatchObject({ checked: 0, failed: 1 });
    expect(f.contract.payment_status).toBe("unfunded");
    const pendingRead = queries.find((q) => q.table === "payments" && q.calls.includes('eq("status","pending")'))!;
    expect(PENDING_CHECKOUT_GRACE_MS).toBe(15 * 60_000);
    expect(pendingRead.calls).toContain(`lt("created_at","${new Date(NOW - PENDING_CHECKOUT_GRACE_MS).toISOString()}")`);
  });
});
