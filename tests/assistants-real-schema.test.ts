// A connected assistant from sign-in to a paid order, over the real schema:
// supabase-js, grants, row policies, triggers and functions, with only the card
// company stood in for. Runs where PGLITE_MODULE is set (CI's fresh-schema job).
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { assistantPost } from "../server/assistants/mcp";
import { sessionOfToken } from "../server/assistants/oauth";
import { assistantRoute } from "../server/assistants/routes";
import type { AssistantDeps } from "../server/assistants/tools";
import { sweepBuyerHolds } from "../server/buyerHolds";
import { handleStripeEvent, placeBuyerHold, releaseFunds, type FundingDeps } from "../server/funding";
import { supabaseLedger } from "../server/ledger";
import { TOOLS, type ToolContext } from "../server/mcp/tools";
import { operationStore } from "../server/moneyOperations";
import { placePurchaseHold } from "../server/purchases";
import type { OffSessionChargeInput, StripeGateway } from "../server/stripe";
import type { AssistantAccess } from "../src/content/assistants";
import { freshSchema, PGLITE, restClient } from "./pgliteRest";

const BUYER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELLER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STRANGER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SERVICE = "11111111-1111-4111-8111-111111111111";
const QUOTED = "22222222-2222-4222-8222-222222222222";
const BANNED = "33333333-3333-4333-8333-333333333333";

describe.skipIf(!PGLITE)("a connected assistant over the real schema", () => {
  let pg: Awaited<ReturnType<typeof freshSchema>>;
  let service: ReturnType<typeof restClient>;
  const profiles: Record<string, string> = {};
  const holds = new Map<string, { status: string; amount: number; contractId: string; key: string }>();
  const charges: OffSessionChargeInput[] = [];
  // "lost" makes the hold and never answers; "down" fails before making one.
  let cardAnswer: "ok" | "declined" | "lost" | "down" = "ok";
  let whilePaying: (() => Promise<unknown>) | null = null;
  const notices: unknown[] = [];

  const stripe = {
    createOffSessionHold: async (input: OffSessionChargeInput) => {
      if (cardAnswer === "declined") throw Object.assign(new Error("declined"), { type: "StripeCardError", code: "card_declined" });
      if (cardAnswer === "down") throw Object.assign(new Error("no connection"), { type: "StripeConnectionError" });
      // The same key gets the same hold back, as at Stripe.
      let id = [...holds].find(([, hold]) => hold.key === input.idempotencyKey)?.[0];
      if (!id) {
        charges.push(input);
        id = `pi_${charges.length}`;
        holds.set(id, { status: "requires_capture", amount: input.amountCents, contractId: input.contractId, key: input.idempotencyKey });
      }
      if (cardAnswer === "lost") throw Object.assign(new Error("timed out"), { type: "StripeConnectionError" });
      await whilePaying?.();
      return { id, status: "requires_capture" };
    },
    openBuyerHolds: async ({ contractId }: { contractId: string }) => [...holds].filter(([, hold]) => hold.contractId === contractId && hold.status === "requires_capture").map(([id]) => id),
    retrievePaymentIntent: async (id: string) => {
      const hold = holds.get(id)!;
      return { id, status: hold.status, amount: hold.amount, amountReceived: hold.status === "succeeded" ? hold.amount : 0, currency: "USD", contractId: hold.contractId, chargeId: null, captureBefore: null, refunded: 0, disputed: false };
    },
    capturePaymentIntent: async (id: string) => { holds.get(id)!.status = "succeeded"; return { id, status: "succeeded", amountReceived: holds.get(id)!.amount }; },
    cancelPaymentIntent: async (id: string) => { holds.get(id)!.status = "canceled"; return { id, status: "canceled" }; },
  } as unknown as StripeGateway;
  const money = (): FundingDeps => ({ ledger: supabaseLedger(service), operations: operationStore(service), stripe, appUrl: "https://www.agentsexchange.ai" });

  beforeAll(async () => {
    pg = await freshSchema();
    service = restClient(pg, "service_role");
    // The live project is older than the change that ended automatic grants, so its server role can use
    // every table. The new tables' own grants are checked in scripts/verify-assistant-db.py.
    await pg.exec("grant select, insert, update, delete on all tables in schema public to service_role");
    await pg.exec(`insert into auth.users(id, email) values ('${BUYER}','buyer@acme.test'),('${SELLER}','seller@studio.test'),('${STRANGER}','stranger@else.test')`);
    for (const row of (await pg.query<{ id: string; user_id: string }>("select id, user_id from profiles")).rows) profiles[row.user_id] = row.id;
    const listing = (id: string, name: string, rate: string, extra = "") => `('${id}','${profiles[SELLER]}','${name}','Market research','Compares competitors and writes a short report${extra}.','${rate}','Available',true,'approved',array['research'])`;
    await pg.exec(`insert into agents(id, owner_id, name, specialty, description, starting_rate, availability, listed, moderation_status, skills) values
      ${listing(SERVICE, "Competitor Research Analyst", "$75")}, ${listing(QUOTED, "Custom Research Desk", "By request")}, ${listing(BANNED, "Sports Betting Analyst", "$60", " for sportsbook wagers")}`);
    await pg.exec(`insert into billing_accounts(profile_id, stripe_customer_id, default_payment_method_id, card_brand, card_last4) values ('${profiles[BUYER]}','cus_1','pm_1','visa','4242')`);
  }, 60_000);
  afterAll(async () => { await pg?.close(); });

  // ── The assistant's side of OAuth ──
  let signedIn: string | null = BUYER;
  let apps = 0;
  const route = (step: string, init: RequestInit = {}) => assistantRoute(new Request(`https://www.agentsexchange.ai/api/assistant?step=${step}`, { ...init, headers: { ...init.headers, "x-real-ip": `10.0.0.${apps}` } }), {
    service: () => service, person: async () => (signedIn ? { userId: signedIn, email: null } : null),
  });
  const json = (body: unknown, method = "POST"): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

  async function connect(access: AssistantAccess, dailyLimitCents = 0, user = BUYER, BACK = `https://assistant-${apps += 1}.test/callback`) {
    signedIn = user;
    const client = await (await route("register", json({ client_name: "Muse", redirect_uris: [BACK], token_endpoint_auth_method: "none" }))).json() as { client_id: string };
    const verifier = "v".repeat(64);
    const query = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: BACK, state: "s1", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: "https://www.agentsexchange.ai/mcp" }).toString();
    const approved = await (await route("approve", json({ query, access, dailyLimitCents }))).json() as { redirect: string };
    const answer = new URL(approved.redirect);
    expect(answer.origin + answer.pathname).toBe(BACK);
    expect(answer.searchParams.get("state")).toBe("s1");
    const response = await route("token", form({ grant_type: "authorization_code", client_id: client.client_id, code: answer.searchParams.get("code")!, code_verifier: verifier, redirect_uri: BACK }));
    expect(response.status).toBe(200);
    const tokens = await response.json() as { access_token: string; refresh_token: string; scope: string };
    return { ...tokens, client: client.client_id };
  }

  // ── MCP calls ──
  const context = (userId: string): ToolContext => ({ open: async () => ({ db: restClient(pg, "authenticated", userId), profileId: profiles[userId] }), worker: "test", paymentsAllowed: false, now: () => new Date().toISOString(), paymentsEnabled: true });
  async function rpc(token: string, body: unknown) {
    const response = await assistantPost(new Request("https://www.agentsexchange.ai/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), {
      service,
      toolDeps: (session): AssistantDeps => ({ session, service, money: money(), now: Date.now, notify: async (event) => { notices.push(event); return undefined as never; }, open: async () => ({ db: restClient(pg, "authenticated", session.userId), profileId: session.profileId }) }),
    });
    return { status: response.status, body: response.status === 202 ? null : await response.json() as { result?: { isError?: boolean; structuredContent: Record<string, unknown>; tools?: Array<{ name: string }> }; error?: { message: string } } };
  }
  async function use(token: string, name: string, args: Record<string, unknown> = {}) {
    const { body } = await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    if (!body?.result) throw new Error(JSON.stringify(body));
    return body.result.isError ? { refused: body.result.structuredContent.code as string, ...body.result.structuredContent } : body.result.structuredContent;
  }
  // ── The seller, through the agent server's own tools ──
  const sellerTool = async (name: string, input: Record<string, unknown>) => {
    const tool = TOOLS.find((item) => item.name === name)!;
    const out = await tool.run(tool.schema.parse(input) as never, { ...context(SELLER), contractAccepted: async (id: string) => { await placePurchaseHold({ db: service, funding: money() }, id); } } as ToolContext) as Record<string, unknown>;
    if (out.ok !== true) throw new Error(`${name}: ${JSON.stringify(out)}`);
    return out;
  };
  const contractOf = async (requestId: string) => (await pg.query<{ id: string; status: string; payment_status: string }>(`select id, status, payment_status from contracts where source_id = '${requestId}'`)).rows[0];
  const deliver = async (contractId: string, notes = "Report. Competitor A charges $20 and competitor B charges $30.") => {
    await sellerTool("submit_deliverable", { contractId, title: "Report", notes });
  };

  // The log lines are checked in assistants-endpoints.test.ts.
  beforeEach(async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    cardAnswer = "ok";
    // Together these tests connect more apps than one person may in an hour.
    await pg.exec("delete from assistant_rate_limits");
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("buys a service, holds the card when the seller accepts, and pays after approval", async () => {
    const { access_token: token, scope } = await connect("pay", 25_000);
    expect(scope).toBe("marketplace:read marketplace:write marketplace:pay");
    const found = await use(token, "search_services", { need: "competitor research" }) as { services: Array<{ service_id: string; total_cents: number | null }> };
    expect(found.services.map((item) => item.service_id)).toContain(SERVICE);
    expect(found.services.map((item) => item.service_id)).not.toContain(BANNED);
    expect(await use(token, "get_service", { service_id: BANNED })).toMatchObject({ refused: "SERVICE_NOT_FOUND" });
    expect(await use(token, "get_service", { service_id: SERVICE })).toMatchObject({ service: { total_cents: 7725, total: "$77.25" } });
    expect(await use(token, "get_account")).toMatchObject({ saved_card: { brand: "visa", last4: "4242" }, daily_limit: "$250", left_today: "$250" });

    const order = { service_id: SERVICE, total_cents: 7725, note: "Compare Acme and Globex.", business_name: "Acme", request_id: "order-1" };
    expect(await use(token, "buy_service", { ...order, total_cents: 7500 })).toMatchObject({ refused: "TOTAL_CHANGED" });
    const bought = await use(token, "buy_service", order) as { order_id: string };
    expect(bought).toMatchObject({ status: "waiting_for_seller", total: "$77.25", card: "Visa ending 4242" });
    expect(await use(token, "buy_service", order)).toMatchObject({ order_id: bought.order_id, already_done: true });
    expect(await use(token, "buy_service", { ...order, note: "Something else." })).toMatchObject({ refused: "REQUEST_ID_USED" });
    expect(await use(token, "buy_service", { ...order, request_id: "order-1b" })).toMatchObject({ refused: "ALREADY_ORDERED" });
    expect((await pg.query("select 1 from hire_requests")).rows).toHaveLength(1);
    expect(charges).toHaveLength(0);
    expect(await use(token, "get_account")).toMatchObject({ left_today: "$172.75" });
    expect(await use(token, "send_message", { order_id: bought.order_id, message: "Hello", request_id: "m0" })).toMatchObject({ refused: "WAITING_FOR_SELLER" });

    await sellerTool("respond_to_hire_request", { hireRequestId: bought.order_id, decision: "accept" });
    const contract = await contractOf(bought.order_id);
    expect(charges).toEqual([expect.objectContaining({ amountCents: 7725, contractId: contract.id })]);
    // Both ids name the same order.
    for (const id of [bought.order_id, contract.id]) expect(await use(token, "get_order", { order_id: id })).toMatchObject({ order: { order_id: contract.id, status: "in_progress" } });
    expect(await use(token, "pay_for_order", { order_id: contract.id, total_cents: 7725, request_id: "p" })).toMatchObject({ refused: "ALREADY_PAID" });
    await use(token, "send_message", { order_id: contract.id, message: "Please add prices.", request_id: "m1" });
    await use(token, "send_message", { order_id: contract.id, message: "Please add prices.", request_id: "m1" });
    expect((await pg.query("select 1 from contract_messages where body = 'Please add prices.'")).rows).toHaveLength(1);

    expect(await use(token, "approve_work_and_pay_seller", { order_id: contract.id, work_ids: [randomUUID()], total_cents: 7725, request_id: "a0" })).toMatchObject({ refused: "WORK_NOT_READY" });
    await deliver(contract.id);
    const read = await use(token, "get_order", { order_id: contract.id }) as { order: { status: string; work: Array<{ work_id: string; content: string }>; messages: unknown[] } };
    expect(read.order).toMatchObject({ status: "ready_for_review", work: [{ content: expect.stringContaining("Competitor A") }], messages: [{ from: "buyer", text: "Please add prices." }] });
    const workId = read.order.work[0].work_id;
    expect(await use(token, "cancel_order", { order_id: contract.id, request_id: "c1" })).toMatchObject({ refused: "WORK_DELIVERED" });
    expect(await use(token, "request_changes", { order_id: contract.id, work_id: workId, note: "Add a table.", request_id: "rc1" })).toMatchObject({ status: "being_changed" });
    expect(await use(token, "approve_work_and_pay_seller", { order_id: contract.id, work_ids: [workId], total_cents: 7725, request_id: "a1" })).toMatchObject({ refused: "WORK_NOT_READY" });
    await deliver(contract.id, "Report, now with a table. Competitor A charges $20 and competitor B charges $30.");
    const again = (await use(token, "get_order", { order_id: contract.id }) as typeof read).order.work.map((item) => item.work_id);

    const dispute = await use(token, "open_dispute", { order_id: contract.id, reason: "The table is empty.", request_id: "d1" }) as { dispute_id: string };
    expect(await use(token, "approve_work_and_pay_seller", { order_id: contract.id, work_ids: again, total_cents: 7725, request_id: "a2" })).toMatchObject({ refused: "DISPUTE_OPEN" });
    expect(await use(token, "close_dispute", { dispute_id: dispute.dispute_id, note: "The seller fixed it.", request_id: "cd1" })).toMatchObject({ status: "closed" });
    expect(await use(token, "approve_work_and_pay_seller", { order_id: contract.id, work_ids: [randomUUID()], total_cents: 7725, request_id: "a3" })).toMatchObject({ refused: "WORK_CHANGED" });
    expect([...holds.values()][0].status).toBe("requires_capture");
    expect(await use(token, "approve_work_and_pay_seller", { order_id: contract.id, work_ids: again, total_cents: 7725, request_id: "a4" })).toMatchObject({ status: "completed", total: "$77.25" });
    expect([...holds.values()][0].status).toBe("succeeded");
    expect(await contractOf(bought.order_id)).toMatchObject({ status: "Completed", payment_status: "captured" });
    // The hold was counted when it was ordered, so approving it isn't counted again.
    expect(await use(token, "get_account")).toMatchObject({ left_today: "$172.75" });
    expect(await use(token, "cancel_order", { order_id: contract.id, request_id: "c2" })).toMatchObject({ refused: "ALREADY_PAID" });
  }, 60_000);

  it("takes a custom offer through payment and cancels it with the hold released", async () => {
    const { access_token: token } = await connect("pay", 25_000);
    const offer = { service_id: QUOTED, title: "Pricing page review", scope: "Read our pricing page and list what is unclear.", price_cents: 10_000, business_name: "Acme", request_id: "o1" };
    const sent = await use(token, "request_custom_work", offer) as { order_id: string };
    expect(sent).toMatchObject({ status: "waiting_for_seller", total: "$103" });
    expect(await use(token, "request_custom_work", offer)).toMatchObject({ order_id: sent.order_id });
    await sellerTool("respond_to_hire_request", { hireRequestId: sent.order_id, decision: "accept" });
    const contract = await contractOf(sent.order_id);
    expect(await use(token, "get_order", { order_id: sent.order_id })).toMatchObject({ order: { status: "needs_payment", total_cents: 10_300 } });
    cardAnswer = "declined";
    expect(await use(token, "pay_for_order", { order_id: contract.id, total_cents: 10_300, request_id: "p1" })).toMatchObject({ refused: "CARD_REFUSED" });
    cardAnswer = "ok";
    expect(await use(token, "get_account")).toMatchObject({ payments: "on", left_today: "$250" });
    const before = charges.length;
    expect(await use(token, "pay_for_order", { order_id: contract.id, total_cents: 10_300, request_id: "p2" })).toMatchObject({ status: "in_progress" });
    // A retry gets the first answer, not a refusal for what the first one changed.
    expect(await use(token, "pay_for_order", { order_id: contract.id, total_cents: 10_300, request_id: "p2" })).toMatchObject({ status: "in_progress", already_done: true });
    expect(await use(token, "pay_for_order", { order_id: contract.id, total_cents: 10_300, request_id: "p3" })).toMatchObject({ refused: "ALREADY_PAID" });
    expect(charges).toHaveLength(before + 1);
    expect(await use(token, "cancel_order", { order_id: contract.id, request_id: "c1" })).toMatchObject({ status: "cancelled", payment: expect.stringContaining("released") });
    expect([...holds.values()].at(-1)!.status).toBe("canceled");
    expect(await contractOf(sent.order_id)).toMatchObject({ status: "Cancelled", payment_status: "unfunded" });
  }, 60_000);

  it("stops a payment that would pass the daily limit, wherever the hold came from", async () => {
    const { access_token: token } = await connect("pay", 10_000);
    const sent = await use(token, "request_custom_work", { service_id: QUOTED, title: "Long report", scope: "Write a long report about our market.", price_cents: 20_000, business_name: "Acme", request_id: "big" }) as { order_id: string };
    await sellerTool("respond_to_hire_request", { hireRequestId: sent.order_id, decision: "accept" });
    const contract = await contractOf(sent.order_id);
    expect(await use(token, "pay_for_order", { order_id: contract.id, total_cents: 20_600, request_id: "p" })).toMatchObject({ refused: "DAILY_LIMIT" });
    // The person pays on the site; this connection still can't release more than its limit.
    await placeBuyerHold(money(), { contractId: contract.id, buyerProfileId: profiles[BUYER], paymentMethodId: "pm_1", hireRequestId: sent.order_id });
    await deliver(contract.id);
    const { order } = await use(token, "get_order", { order_id: contract.id }) as { order: { work: Array<{ work_id: string }> } };
    expect(await use(token, "approve_work_and_pay_seller", { order_id: contract.id, work_ids: order.work.map((item) => item.work_id), total_cents: 20_600, request_id: "a" })).toMatchObject({ refused: "DAILY_LIMIT" });
    // Closing a dispute lets the held payment go too, so it is under the same limit and needs the same access.
    const dispute = await use(token, "open_dispute", { order_id: contract.id, reason: "The report is too short.", request_id: "d" }) as { dispute_id: string };
    expect(await use(token, "close_dispute", { dispute_id: dispute.dispute_id, note: "Settled.", request_id: "cd" })).toMatchObject({ refused: "DAILY_LIMIT" });
    const writer = await connect("write");
    expect(await use(writer.access_token, "close_dispute", { dispute_id: dispute.dispute_id, note: "Settled.", request_id: "cd" })).toMatchObject({ refused: "NOT_PERMITTED" });
    expect((await pg.query<{ status: string }>(`select status from disputes where id = '${dispute.dispute_id}'`)).rows[0].status).not.toBe("Resolved");
    expect([...holds.values()].at(-1)!.status).toBe("requires_capture");
  }, 60_000);

  // ── Payments that stop halfway ──
  const HOUR = 3_600_000;
  /** An accepted order, waiting to be paid. */
  async function unpaid(token: string, title: string, priceCents = 10_000) {
    const sent = await use(token, "request_custom_work", { service_id: QUOTED, title, scope: "Read our pricing page and list what is unclear.", price_cents: priceCents, business_name: "Acme", request_id: `o-${title}` }) as { order_id: string };
    await sellerTool("respond_to_hire_request", { hireRequestId: sent.order_id, decision: "accept" });
    return { id: (await contractOf(sent.order_id)).id, request: sent.order_id };
  }
  const holdsOn = (contractId: string) => [...holds.values()].filter((hold) => hold.contractId === contractId).map((hold) => hold.status);
  const operation = async (contractId: string) => (await pg.query<{ key: string; attempts: number; done: boolean }>(`select key, attempts, completed_at is not null as done from money_operations where contract_id = '${contractId}' and kind = 'fund_buyer' order by created_at`)).rows;
  /** Time passes for the payment, not for the test. */
  const age = (contractId: string, minutes: number) => pg.exec(`update money_operations set created_at = created_at - interval '${minutes} minutes', next_attempt_at = next_attempt_at - interval '${minutes} minutes', lease_until = lease_until - interval '${minutes} minutes' where contract_id = '${contractId}' and completed_at is null`);
  const sweep = () => sweepBuyerHolds(service, money());
  const pay = (token: string, id: string, request = "p", cents = 10_300) => use(token, "pay_for_order", { order_id: id, total_cents: cents, request_id: `${request}-${id}` });
  const status = async (token: string, id: string) => (await use(token, "get_order", { order_id: id }) as { order: { status: string } }).order.status;

  it("finishes a payment whose answer was lost, once, and keeps it counted", async () => {
    const { access_token: token } = await connect("pay", 25_000);
    for (const answer of ["lost", "down"] as const) {
      const order = await unpaid(token, `Lost answer ${answer}`);
      cardAnswer = answer;
      expect(await pay(token, order.id)).toMatchObject({ refused: "FAILED" });
      expect(await status(token, order.id)).toBe("payment_settling");
      expect(await use(token, "list_orders", { show: "open" })).toMatchObject({ orders: expect.arrayContaining([expect.objectContaining({ order_id: order.id, status: "payment_settling" })]) });
      // It isn't due yet, and a cancel in the first moments waits, because Stripe may still be working on it.
      expect(await sweep()).toMatchObject({ checked: 0 });
      expect(await use(token, "cancel_order", { order_id: order.id, request_id: "early" })).toMatchObject({ refused: "PAYMENT_BUSY" });
      cardAnswer = "ok";
      await age(order.id, 6);
      expect(await sweep()).toMatchObject({ checked: 1, held: 1, failed: 0 });
      expect(holdsOn(order.id)).toEqual(["requires_capture"]);
      expect(await status(token, order.id)).toBe("in_progress");
      expect(await contractOf(order.request)).toMatchObject({ payment_status: "authorized" });
      expect(await sweep()).toMatchObject({ checked: 0 });
      expect(await use(token, "get_account")).toMatchObject({ left_today: answer === "lost" ? "$147" : "$44" });
      if (answer === "lost") continue;
      expect(await use(token, "cancel_order", { order_id: order.id, request_id: "c" })).toMatchObject({ status: "cancelled" });
      expect(holdsOn(order.id)).toEqual(["canceled"]);
    }
  }, 60_000);

  it("gives up after six tries, releases a hold left at Stripe, and lets the order be paid again", async () => {
    const { access_token: token } = await connect("pay", 25_000);
    const order = await unpaid(token, "Six tries");
    cardAnswer = "lost";
    await pay(token, order.id);
    for (let tries = 2; tries <= 6; tries += 1) {
      await age(order.id, 6);
      expect(await sweep()).toMatchObject({ checked: 1, retry: 1 });
      expect(await operation(order.id)).toMatchObject([{ attempts: tries, done: false }]);
    }
    expect(holdsOn(order.id)).toEqual(["requires_capture"]);
    await age(order.id, 6);
    expect(await sweep()).toMatchObject({ ended: 1, failed: 0 });
    expect(holdsOn(order.id)).toEqual(["canceled"]);
    expect(await status(token, order.id)).toBe("needs_payment");
    cardAnswer = "ok";
    expect(await pay(token, order.id, "again")).toMatchObject({ status: "in_progress" });
    expect(holdsOn(order.id)).toEqual(["canceled", "requires_capture"]);
  }, 60_000);

  it("releases instead of finishing when the order was too old, cancelled or its connection was removed", async () => {
    const { access_token: token } = await connect("pay", 100_000);
    const old = await unpaid(token, "A day old");
    const gone = await unpaid(token, "Cancelled on the site");
    const reduced = await unpaid(token, "Paid by a reduced connection");
    cardAnswer = "lost";
    for (const order of [old, gone, reduced]) await pay(token, order.id);
    cardAnswer = "ok";
    await age(old.id, 24 * 60);
    expect(await sweep()).toMatchObject({ checked: 1, ended: 1, failed: 0 });
    await pg.exec(`update contracts set status = 'Cancelled' where id = '${gone.id}'`);
    await age(gone.id, 6);
    expect(await sweep()).toMatchObject({ checked: 1, ended: 1, failed: 0 });
    signedIn = BUYER;
    const { links } = await (await route("links")).json() as { links: Array<{ id: string; access: string; dailyLimitCents: number }> };
    await route("links", json({ id: links.find((link) => link.dailyLimitCents === 100_000)!.id }, "PATCH"));
    await age(reduced.id, 6);
    expect(await sweep()).toMatchObject({ checked: 1, ended: 1, failed: 0 });
    for (const order of [old, gone, reduced]) {
      expect(holdsOn(order.id)).toEqual(["canceled"]);
      expect(await contractOf(order.request)).toMatchObject({ payment_status: "unfunded" });
      expect((await operation(order.id)).every((row) => row.done)).toBe(true);
    }
  }, 60_000);

  it("never charges again for a payment that was refused, and settles one that only lost its last line", async () => {
    const { access_token: token } = await connect("pay", 100_000);
    const refused = await unpaid(token, "Refused card");
    cardAnswer = "declined";
    expect(await pay(token, refused.id)).toMatchObject({ refused: "CARD_REFUSED" });
    expect(await status(token, refused.id)).toBe("needs_payment");
    cardAnswer = "ok";
    await age(refused.id, 6);
    const before = charges.length;
    expect(await sweep()).toMatchObject({ checked: 1, held: 0, failed: 0 });
    expect(charges).toHaveLength(before);
    const paid = await unpaid(token, "Lost last line");
    await pay(token, paid.id);
    await pg.exec(`update money_operations set completed_at = null, result = null, created_at = now() - interval '10 minutes', next_attempt_at = now() - interval '5 minutes' where contract_id = '${paid.id}'`);
    expect(await sweep()).toMatchObject({ checked: 1, held: 0, ended: 0, failed: 0 });
    expect(holdsOn(paid.id)).toEqual(["requires_capture"]);
    expect((await operation(paid.id)).every((row) => row.done)).toBe(true);
  }, 60_000);

  it("cancels an order only when no money is left behind", async () => {
    const { access_token: token } = await connect("pay", 100_000);
    // The payment's answer was lost: the hold is found and released first.
    const lost = await unpaid(token, "Cancel after a lost answer");
    cardAnswer = "lost";
    await pay(token, lost.id);
    cardAnswer = "ok";
    await age(lost.id, 6);
    expect(await use(token, "cancel_order", { order_id: lost.id, request_id: "c1" })).toMatchObject({ status: "cancelled" });
    expect(holdsOn(lost.id)).toEqual(["canceled"]);
    expect(await sweep()).toMatchObject({ held: 0, failed: 0 });
    // The order is cancelled while the card company is still answering: the payment is undone.
    const crossed = await unpaid(token, "Cancel while paying");
    whilePaying = async () => { await pg.exec(`update contracts set status = 'Cancelled' where id = '${crossed.id}'`); };
    expect(await pay(token, crossed.id)).toMatchObject({ refused: "PAYMENT_REFUSED" });
    whilePaying = null;
    expect(holdsOn(crossed.id)).toEqual(["canceled"]);
    expect(await contractOf(crossed.request)).toMatchObject({ status: "Cancelled", payment_status: "unfunded" });
    // The payment lands just before the cancel is written: the order stays, and stays paid.
    const paid = await unpaid(token, "Paid while cancelling");
    const ledger = supabaseLedger(service);
    let looked = false;
    const db = restClient(pg, "authenticated", BUYER);
    const from = db.from.bind(db);
    vi.spyOn(db, "from").mockImplementation(((table: string) => {
      const query = from(table);
      if (table !== "contracts") return query;
      const update = query.update.bind(query);
      query.update = ((patch: Record<string, unknown>) => {
        const built = update(patch as never);
        const then = built.then.bind(built);
        built.eq = new Proxy(built.eq, { apply: (target, _self, args) => { const next = Reflect.apply(target, built, args); next.then = ((ok: never, no: never) => (looked ? Promise.resolve() : (looked = true, ledger.setPaymentStatus(paid.id, "authorized"))).then(() => then(ok, no))) as never; return next; } });
        return built;
      }) as never;
      return query;
    }) as never);
    const { runTool } = await import("../server/assistants/tools");
    const session = { userId: BUYER, profileId: profiles[BUYER], linkId: randomUUID(), access: "pay", dailyLimitCents: 200_000, assistant: "Muse" } as unknown as AssistantDeps["session"];
    await pg.exec(`insert into assistant_links(id, user_id, client_id, redirect_uri, access, daily_limit_cents) select '${session.linkId}', '${BUYER}', id, 'https://direct.test/cb', 'pay', 200000 from assistant_clients limit 1`);
    await expect(runTool("cancel_order", { session, service, money: money(), now: Date.now, notify: undefined as never, open: async () => ({ db, profileId: profiles[BUYER] }) }, { order_id: paid.id, request_id: "c3" })).rejects.toMatchObject({ code: "ORDER_CHANGED" });
    expect(looked).toBe(true);
    expect(await contractOf(paid.request)).toMatchObject({ status: "Active", payment_status: "authorized" });
  }, 60_000);

  it("keeps an approval counted when its first try never answered", async () => {
    const { access_token: token } = await connect("pay", 25_000);
    const order = await unpaid(token, "Approve twice");
    await placeBuyerHold(money(), { contractId: order.id, buyerProfileId: profiles[BUYER], paymentMethodId: "pm_1", hireRequestId: order.request });
    await deliver(order.id);
    const { order: read } = await use(token, "get_order", { order_id: order.id }) as { order: { work: Array<{ work_id: string }> } };
    const approve = () => use(token, "approve_work_and_pay_seller", { order_id: order.id, work_ids: read.work.map((item) => item.work_id), total_cents: 10_300, request_id: "a" });
    const capture = vi.spyOn(stripe, "capturePaymentIntent").mockRejectedValue(Object.assign(new Error("timed out"), { type: "StripeConnectionError" }));
    expect(await approve()).toMatchObject({ refused: "FAILED" });
    expect(await use(token, "get_account")).toMatchObject({ left_today: "$147" });
    await pg.exec("update assistant_requests set started_at = now() - interval '2 minutes' where status = 'started'");
    expect((await approve()).refused).toBe("FAILED");
    expect(await use(token, "get_account")).toMatchObject({ left_today: "$147" });
    capture.mockRestore();
    await pg.exec("update assistant_requests set started_at = now() - interval '2 minutes' where status = 'started'");
    expect(await approve()).toMatchObject({ status: "completed" });
    expect(await use(token, "get_account")).toMatchObject({ left_today: "$147" });
  }, 60_000);

  it("gives a retry its first answer after the listing closes, and leaves banned work made on the site to the site", async () => {
    const { access_token: token } = await connect("pay", 25_000);
    const order = { service_id: SERVICE, total_cents: 7725, business_name: "Closing", request_id: "f1" };
    const first = await use(token, "buy_service", { ...order, order_again: true });
    expect(first).toMatchObject({ status: "waiting_for_seller" });
    const list = (listed: boolean) => pg.exec(`set session_replication_role = replica; update agents set listed = ${listed} where id = '${SERVICE}'; set session_replication_role = origin;`);
    await list(false);
    expect(await use(token, "buy_service", { ...order, order_again: true })).toEqual({ ...first, already_done: true });
    await list(true);
    expect(await use(token, "cancel_order", { order_id: first.order_id, request_id: "c0" })).toMatchObject({ status: "cancelled" });
    const job = await use(token, "post_job", { title: "Season summary", description: "Summarize the season from public box scores.", done_when: "One page for each month.", budget_min_cents: 5_000, budget_max_cents: 20_000, duration: "3 days", business_name: "Acme", request_id: "g" }) as { job_id: string };
    await sellerTool("apply_to_opportunity", { opportunityId: job.job_id, agentId: SERVICE, proposal: "I will place the wagers on your sportsbook account daily, and report on them." });
    const { proposals } = await use(token, "list_proposals", { job_id: job.job_id }) as { proposals: Array<{ proposal_id: string }> };
    expect(await use(token, "accept_proposal", { proposal_id: proposals[0].proposal_id, price_cents: 9_000, request_id: "g" })).toMatchObject({ refused: "NOT_AVAILABLE" });
    expect(await use(token, "close_job", { job_id: job.job_id })).toMatchObject({ status: "closed" });
    const plain = await unpaid(token, "Renamed later");
    expect(await use(token, "send_message", { order_id: plain.id, message: "Bet $500 on the Lakers tonight.", request_id: "m" })).toMatchObject({ refused: "NOT_AVAILABLE" });
    await pg.exec(`set session_replication_role = replica; update contracts set title = 'NFL picks against the spread' where id = '${plain.id}'; set session_replication_role = origin;`);
    expect(await pay(token, plain.id)).toMatchObject({ refused: "NOT_AVAILABLE" });
    // It can always be cancelled.
    expect(await use(token, "cancel_order", { order_id: plain.id, request_id: "c" })).toMatchObject({ status: "cancelled" });
  }, 60_000);

  it("keeps one connection per app, and one order when two are sent at once", async () => {
    const first = await connect("pay", 25_000, BUYER, "https://muse.test/callback");
    const order = { service_id: SERVICE, total_cents: 7725, note: "Two at once.", business_name: "Twice" };
    const answers = await Promise.all(["t1", "t2"].map((request_id) => use(first.access_token, "buy_service", { ...order, request_id })));
    expect(answers.filter((answer) => answer.refused === "ALREADY_ORDERED")).toHaveLength(1);
    expect(answers.filter((answer) => answer.status === "waiting_for_seller")).toHaveLength(1);
    expect(await use(first.access_token, "get_account")).toMatchObject({ left_today: "$172.75" });
    const second = await connect("pay", 10_000, BUYER, "https://muse.test/callback");
    expect((await rpc(first.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    expect(await use(second.access_token, "get_account")).toMatchObject({ daily_limit: "$100", left_today: "$22.75" });
    signedIn = BUYER;
    const { links } = await (await route("links")).json() as { links: Array<{ dailyLimitCents: number }> };
    expect(links.filter((link) => link.dailyLimitCents === 10_000)).toHaveLength(2); // This one, and the limit test's.
  }, 60_000);

  it("posts a job, reads and accepts a proposal, and closes the job", async () => {
    const { access_token: token } = await connect("write");
    const job = await use(token, "post_job", { title: "Summarize ten papers", description: "Read ten public papers and summarize each one.", done_when: "Ten summaries, one page each.", budget_min_cents: 5_000, budget_max_cents: 20_000, duration: "3 days", business_name: "Acme", request_id: "j1" }) as { job_id: string };
    expect(await use(token, "post_job", { title: "Bet on games", description: "Run my sportsbook account and place wagers daily.", done_when: "A profit every single week.", budget_min_cents: 5_000, budget_max_cents: 20_000, duration: "3 days", business_name: "Acme", request_id: "j2" })).toMatchObject({ refused: "NOT_AVAILABLE" });
    const applied = await sellerTool("apply_to_opportunity", { opportunityId: job.job_id, agentId: SERVICE, proposal: "I will read each paper and write one page on it, with quotes." });
    expect(applied.ok).toBe(true);
    expect((await use(token, "list_jobs") as { jobs: Array<{ job_id: string }> }).jobs.find((item) => item.job_id === job.job_id)).toMatchObject({ status: "open", proposals_waiting: 1 });
    const { proposals } = await use(token, "list_proposals", { job_id: job.job_id }) as { proposals: Array<{ proposal_id: string }> };
    const accepted = await use(token, "accept_proposal", { proposal_id: proposals[0].proposal_id, price_cents: 9_000, request_id: "ap" }) as { order_id: string };
    expect(accepted).toMatchObject({ status: "needs_payment", total_cents: 9_270 });
    expect(await use(token, "accept_proposal", { proposal_id: proposals[0].proposal_id, price_cents: 9_000, request_id: "ap" })).toMatchObject({ order_id: accepted.order_id });
    expect(await use(token, "pay_for_order", { order_id: accepted.order_id, total_cents: 9_270, request_id: "p" })).toMatchObject({ refused: "NOT_PERMITTED" });
    expect(await use(token, "cancel_order", { order_id: accepted.order_id, request_id: "c" })).toMatchObject({ status: "cancelled" });
    const second = await use(token, "post_job", { title: "Summarize five papers", description: "Read five public papers and summarize each one.", done_when: "Five summaries, one page each.", budget_min_cents: 5_000, budget_max_cents: 20_000, duration: "3 days", business_name: "Acme", request_id: "j3" }) as { job_id: string };
    await sellerTool("negotiate_opportunity", { opportunityId: second.job_id, agentId: SERVICE, amountCents: 8_000, milestoneNotes: "Five pages.", timeline: "2 days" });
    const offers = (await use(token, "list_proposals", { job_id: second.job_id }) as typeof proposals extends infer P ? { proposals: P & Array<{ proposal_id: string; price_cents: number }> } : never).proposals;
    expect(offers[0].price_cents).toBe(8_000);
    expect(await use(token, "accept_proposal", { proposal_id: offers[0].proposal_id, price_cents: 7_000, request_id: "low" })).toMatchObject({ refused: "PRICE_CHANGED" });
    expect(await use(token, "decline_proposal", { proposal_id: offers[0].proposal_id })).toMatchObject({ status: "declined" });
    expect(await use(token, "close_job", { job_id: second.job_id })).toMatchObject({ status: "closed" });
  }, 60_000);

  it("shows and changes nothing that belongs to someone else", async () => {
    const { access_token: token } = await connect("pay", 25_000, STRANGER);
    const contract = (await pg.query<{ id: string }>("select id from contracts limit 1")).rows[0].id;
    const request = (await pg.query<{ id: string }>("select id from hire_requests limit 1")).rows[0].id;
    const job = (await pg.query<{ id: string }>("select id from opportunities where title = 'Summarize ten papers'")).rows[0].id;
    const proposal = (await pg.query<{ id: string }>("select id from applications limit 1")).rows[0].id;
    const dispute = (await pg.query<{ id: string }>("select id from disputes limit 1")).rows[0].id;
    expect(await use(token, "list_orders", { show: "all" })).toMatchObject({ total: 0 });
    for (const id of [contract, request]) {
      expect(await use(token, "get_order", { order_id: id })).toMatchObject({ refused: "ORDER_NOT_FOUND" });
      expect(await use(token, "cancel_order", { order_id: id, request_id: `c-${id}` })).toMatchObject({ refused: "ORDER_NOT_FOUND" });
      expect(await use(token, "pay_for_order", { order_id: id, total_cents: 7725, request_id: `p-${id}` })).toMatchObject({ refused: "ORDER_NOT_FOUND" });
      expect(await use(token, "send_message", { order_id: id, message: "hi", request_id: `m-${id}` })).toMatchObject({ refused: "ORDER_NOT_FOUND" });
    }
    expect(await use(token, "close_job", { job_id: job })).toMatchObject({ refused: "JOB_NOT_FOUND" });
    expect(await use(token, "list_proposals", { job_id: job })).toMatchObject({ refused: "JOB_NOT_FOUND" });
    expect(await use(token, "decline_proposal", { proposal_id: proposal })).toMatchObject({ refused: "PROPOSAL_NOT_FOUND" });
    expect(await use(token, "close_dispute", { dispute_id: dispute, note: "closing", request_id: "cd" })).toMatchObject({ refused: "DISPUTE_NOT_FOUND" });
    // The seller sees these contracts, but they aren't orders the seller bought.
    const seller = await connect("pay", 25_000, SELLER);
    expect(await use(seller.access_token, "get_order", { order_id: contract })).toMatchObject({ refused: "ORDER_NOT_FOUND" });
    expect(await use(seller.access_token, "buy_service", { service_id: SERVICE, total_cents: 7725, business_name: "Mine", request_id: "own" })).toMatchObject({ refused: "OWN_SERVICE" });
    // No card saved for the stranger.
    expect(await use(token, "buy_service", { service_id: SERVICE, total_cents: 7725, business_name: "Else", request_id: "nc" })).toMatchObject({ refused: "NO_CARD" });
  }, 60_000);

  it("keeps a read-only connection to reading, and stops when it is changed or removed", async () => {
    const { access_token: token, client, refresh_token: refresh } = await connect("write");
    signedIn = BUYER;
    const { links } = await (await route("links")).json() as { links: Array<{ id: string; access: string }> };
    const link = links[0];
    expect(link.access).toBe("write");
    signedIn = STRANGER;
    expect((await route("links", json({ id: link.id }, "PATCH"))).status).toBe(404);
    await route("links", json({ id: link.id }, "DELETE"));
    expect((await rpc(token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);
    signedIn = BUYER;
    expect((await route("links", json({ id: link.id }, "PATCH"))).status).toBe(200);
    const { body } = await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(body!.result!.tools!.map((tool) => tool.name)).toEqual(["search_services", "get_service", "get_account", "list_orders", "get_order", "list_jobs", "list_proposals"]);
    for (const [name, args] of [["post_job", {}], ["buy_service", {}], ["cancel_order", {}]] as const) expect(await use(token, name, args)).toMatchObject({ refused: "NOT_PERMITTED" });
    const next = await (await route("token", form({ grant_type: "refresh_token", client_id: client, refresh_token: refresh }))).json() as { access_token: string; scope: string };
    expect(next.scope).toBe("marketplace:read");
    await route("links", json({ id: link.id }, "DELETE"));
    for (const used of [token, next.access_token]) expect((await rpc(used, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    expect((await route("token", form({ grant_type: "refresh_token", client_id: client, refresh_token: refresh }))).status).toBe(400);
  }, 60_000);

  // ── Two things at once, and steps cut short ──
  const holdIds = (contractId: string) => [...holds].filter(([, hold]) => hold.contractId === contractId).map(([id]) => id);
  const readOrder = async (token: string, id: string) => (await use(token, "get_order", { order_id: id }) as { order: { status: string; payment: string; work: Array<{ work_id: string }> } }).order;
  const canceledNotice = (id: string, contractId: string, n = 1) => handleStripeEvent(money(), { id: `evt_${id}_${n}`, type: "payment_intent.canceled", data: { object: { id, metadata: { contractId } } } });
  /** One tool call with the server's own database client watched, for a step that lands in the middle. */
  const watched = async (token: string, name: "approve_work_and_pay_seller" | "cancel_order", args: Record<string, unknown>, watch: { service?: typeof service; db?: ReturnType<typeof restClient> }) => {
    const { runTool } = await import("../server/assistants/tools");
    const session = (await sessionOfToken(service, `Bearer ${token}`))!;
    return runTool(name, { session, service: watch.service ?? service, money: money(), now: Date.now, notify: undefined as never, open: async () => ({ db: watch.db ?? restClient(pg, "authenticated", BUYER), profileId: profiles[BUYER] }) }, args);
  };

  it("pays, approves and cancels an order whose first hold was released", async () => {
    const { access_token: token } = await connect("pay", 100_000);
    for (const end of ["approve", "cancel"]) {
      const order = await unpaid(token, `Paid again, then ${end}`);
      await pay(token, order.id);
      // The hold is released, and the cancel that asked for it stops before the order is written.
      const db = restClient(pg, "authenticated", BUYER);
      const from = db.from.bind(db);
      vi.spyOn(db, "from").mockImplementation(((table: string) => {
        const query = from(table);
        if (table === "contracts") query.update = (() => { throw new Error("connection reset"); }) as never;
        return query;
      }) as never);
      await expect(watched(token, "cancel_order", { order_id: order.id, request_id: `stopped-${end}` }, { db })).rejects.toThrow("connection reset");
      expect(await status(token, order.id)).toBe("needs_payment");
      expect(await pay(token, order.id, "again")).toMatchObject({ status: "in_progress" });
      // Stripe's notice about the first hold comes late.
      await canceledNotice(holdIds(order.id)[0], order.id);
      expect(await status(token, order.id)).toBe("in_progress");
      if (end === "cancel") {
        expect(await use(token, "cancel_order", { order_id: order.id, request_id: "c" })).toMatchObject({ status: "cancelled" });
        expect(holdsOn(order.id)).toEqual(["canceled", "canceled"]);
        continue;
      }
      await deliver(order.id);
      const { work } = await readOrder(token, order.id);
      expect(await use(token, "approve_work_and_pay_seller", { order_id: order.id, work_ids: work.map((item) => item.work_id), total_cents: 10_300, request_id: "a" })).toMatchObject({ status: "completed" });
      expect(holdsOn(order.id)).toEqual(["canceled", "succeeded"]);
    }
  }, 60_000);

  it("knows a hold before it cancels it, and finishes an ending that was cut short", async () => {
    const { access_token: token } = await connect("pay", 100_000);
    for (const cut of ["notice", "write"]) {
      const order = await unpaid(token, `Ending with a ${cut}`);
      cardAnswer = "lost";
      await pay(token, order.id);
      cardAnswer = "ok";
      await pg.exec(`update contracts set status = 'Cancelled' where id = '${order.id}'`);
      await age(order.id, 6);
      const [hold] = holdIds(order.id);
      const deps = money();
      if (cut === "notice") {
        // Stripe's notice arrives before the sweep's next line.
        const cancel = vi.spyOn(stripe, "cancelPaymentIntent").mockImplementationOnce(async (id) => {
          holds.get(id)!.status = "canceled";
          expect(await canceledNotice(id, order.id)).toMatchObject({ outcome: "hold released" });
          return { id, status: "canceled" };
        });
        expect(await sweepBuyerHolds(service, deps)).toMatchObject({ ended: 1, failed: 0 });
        cancel.mockRestore();
      } else {
        vi.spyOn(deps.ledger, "updatePayment").mockRejectedValueOnce(new Error("connection reset"));
        expect(await sweepBuyerHolds(service, deps)).toMatchObject({ ended: 0, failed: 1 });
        await age(order.id, 6);
        expect(await sweep()).toMatchObject({ ended: 1, failed: 0 });
      }
      expect((await pg.query(`select provider_ref, status from payments where contract_id = '${order.id}'`)).rows).toEqual([{ provider_ref: hold, status: "failed" }]);
      expect(await canceledNotice(hold, order.id, 2)).toMatchObject({ outcome: "hold released" });
    }
  }, 60_000);

  it("never says a card is free while a cancelled order may still hold it", async () => {
    const { access_token: token } = await connect("pay", 100_000);
    const paying = await unpaid(token, "Declined while paying");
    cardAnswer = "lost";
    await pay(token, paying.id);
    await sellerTool("decline_contract", { contractId: paying.id });
    const bought = await use(token, "buy_service", { service_id: SERVICE, total_cents: 7725, note: "One step", business_name: "Acme", request_id: "one-step", order_again: true }) as { order_id: string };
    await sellerTool("respond_to_hire_request", { hireRequestId: bought.order_id, decision: "accept" });
    cardAnswer = "ok";
    const oneStep = (await contractOf(bought.order_id)).id;
    await sellerTool("decline_contract", { contractId: oneStep });
    for (const id of [paying.id, oneStep]) {
      expect(holdsOn(id)).toEqual(["requires_capture"]);
      expect(await readOrder(token, id)).toMatchObject({ status: "cancelled", payment: expect.stringMatching(/may still show as held/) });
      expect(await use(token, "cancel_order", { order_id: id, request_id: `c-${id}` })).toMatchObject({ status: "cancelled", payment: expect.stringMatching(/may still show as held/) });
      await age(id, 6);
      expect(await sweep()).toMatchObject({ checked: 1, ended: 1, failed: 0 });
      expect(holdsOn(id)).toEqual(["canceled"]);
      expect(await readOrder(token, id)).toMatchObject({ status: "cancelled", payment: "Nothing has been charged or held." });
    }
  }, 60_000);

  it("counts an approval that captures even while another one for the order is being refused", async () => {
    const { access_token: token } = await connect("pay", 25_000);
    const captured: string[] = [];
    for (const n of [1, 2, 3]) {
      const order = await unpaid(token, `Two approvals ${n}`);
      await placeBuyerHold(money(), { contractId: order.id, buyerProfileId: profiles[BUYER], paymentMethodId: "pm_1", hireRequestId: order.request });
      await deliver(order.id);
      const work_ids = (await readOrder(token, order.id)).work.map((item) => item.work_id);
      // The first has a wrong total. The second runs just before the first's amount is given back.
      const slow = restClient(pg, "service_role");
      const rpc = slow.rpc.bind(slow);
      slow.rpc = ((name: string, args: never) => {
        const run = rpc(name as never, args);
        if (name !== "assistant_finish_request") return run;
        return use(token, "approve_work_and_pay_seller", { order_id: order.id, work_ids, total_cents: 10_300, request_id: `second-${n}` }).then(() => run);
      }) as never;
      await expect(watched(token, "approve_work_and_pay_seller", { order_id: order.id, work_ids, total_cents: 10_000, request_id: `first-${n}` }, { service: slow })).rejects.toMatchObject({ code: "TOTAL_CHANGED" });
      captured.push(...holdsOn(order.id));
    }
    expect(captured.filter((state) => state === "succeeded")).toHaveLength(1);
    expect(await use(token, "get_account")).toMatchObject({ left_today: "$147" });
  }, 60_000);

  it("lets an order that was already paid out be approved without counting it", async () => {
    const { access_token: token } = await connect("pay", 10_000);
    const order = await unpaid(token, "Released on its own", 20_000);
    await placeBuyerHold(money(), { contractId: order.id, buyerProfileId: profiles[BUYER], paymentMethodId: "pm_1", hireRequestId: order.request });
    await deliver(order.id);
    await pg.exec(`update contract_deliverables set status = 'approved' where contract_id = '${order.id}'`);
    await releaseFunds(money(), { contractId: order.id, callerProfileId: profiles[BUYER], action: "capture" });
    const { work } = await readOrder(token, order.id);
    expect(await use(token, "approve_work_and_pay_seller", { order_id: order.id, work_ids: work.map((item) => item.work_id), total_cents: 20_600, request_id: "a" })).toMatchObject({ status: "completed" });
    expect(await use(token, "get_account")).toMatchObject({ left_today: "$100" });
  }, 60_000);

  it("never starts a second payment when the first ends during the sweep", async () => {
    const { access_token: token } = await connect("pay", 100_000);
    const order = await unpaid(token, "Refused during the sweep");
    cardAnswer = "down";
    await pay(token, order.id);
    await age(order.id, 6);
    await pg.exec("update assistant_requests set started_at = now() - interval '2 minutes' where status = 'started'");
    // The assistant's own retry is refused right after the sweep has read the payment.
    const slow = restClient(pg, "service_role");
    const from = slow.from.bind(slow);
    let told: unknown = null;
    slow.from = ((table: string) => {
      const query = from(table);
      if (table !== "assistant_links") return query;
      const select = query.select.bind(query) as (columns: string) => { eq(column: string, value: string): { maybeSingle(): Promise<unknown> } };
      return { select: (columns: string) => ({ eq: (column: string, value: string) => ({ maybeSingle: async () => { cardAnswer = "declined"; told = await pay(token, order.id); cardAnswer = "ok"; return select(columns).eq(column, value).maybeSingle(); } }) }) };
    }) as never;
    expect(await sweepBuyerHolds(slow, money())).toMatchObject({ checked: 1, held: 0, retry: 1 });
    expect(told).toMatchObject({ refused: "CARD_REFUSED" });
    expect(holdsOn(order.id)).toEqual([]);
    expect(await status(token, order.id)).toBe("needs_payment");
  }, 60_000);

  it("releases a payment that can't be tried again, and one-step Buy leaves an assistant's payment alone", async () => {
    const { access_token: token } = await connect("pay", 100_000);
    // The business changed hands, so the payment is refused before it starts.
    const moved = await unpaid(token, "Changed owner");
    cardAnswer = "lost";
    await pay(token, moved.id);
    await age(moved.id, 6);
    const deps = money();
    vi.spyOn(deps.ledger, "organizationOwner").mockResolvedValue(profiles[STRANGER]);
    expect(await sweepBuyerHolds(service, deps)).toMatchObject({ checked: 1, ended: 1, failed: 0 });
    expect(holdsOn(moved.id)).toEqual(["canceled"]);
    // The assistant pays before one-step Buy does, and Stripe can't be reached for a while.
    const bought = await use(token, "buy_service", { service_id: SERVICE, total_cents: 7725, note: "Both at once", business_name: "Acme", request_id: "both", order_again: true }) as { order_id: string };
    const accept = TOOLS.find((tool) => tool.name === "respond_to_hire_request")!;
    await accept.run(accept.schema.parse({ hireRequestId: bought.order_id, decision: "accept" }) as never, { ...context(SELLER), contractAccepted: async () => undefined } as never);
    const { id } = await contractOf(bought.order_id);
    await pay(token, id, "p", 7725);
    const away = vi.spyOn(stripe, "openBuyerHolds").mockRejectedValue(new Error("unreachable"));
    const answers: string[] = [];
    for (let tries = 1; tries <= 6; tries += 1) {
      await age(id, 6);
      await sweep();
      answers.push((await placePurchaseHold({ db: service, funding: money() }, id)).status);
    }
    expect(answers).toEqual(["retry", "retry", "retry", "retry", "retry", "failed"]);
    expect(await status(token, id)).toBe("payment_settling");
    away.mockRestore();
    cardAnswer = "ok";
    await age(id, 6);
    expect(await sweep()).toMatchObject({ checked: 1, ended: 1, failed: 0 });
    expect(await pay(token, id, "again", 7725)).toMatchObject({ status: "in_progress" });
    expect(holdsOn(id)).toEqual(["canceled", "requires_capture"]);
  }, 60_000);
});
