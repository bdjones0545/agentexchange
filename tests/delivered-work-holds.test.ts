// When a buyer may cancel a card hold, over the real schema: the ledger, the
// money operations and the delivery triggers, with only Stripe stood in for.
// Runs where PGLITE_MODULE is set (CI's fresh-schema job).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HOLD_KEPT_AFTER_DELIVERY, releaseFunds, type FundingDeps } from "../server/funding";
import { supabaseLedger } from "../server/ledger";
import { operationStore } from "../server/moneyOperations";
import type { StripeGateway } from "../server/stripe";
import { freshSchema, PGLITE, restClient } from "./pgliteRest";

const BUYER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELLER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORG = "11111111-1111-4111-8111-111111111111";
const THEIRS = "22222222-2222-4222-8222-222222222222";
const OWN = "33333333-3333-4333-8333-333333333333";

describe.skipIf(!PGLITE)("a card hold and delivered work", () => {
  let pg: Awaited<ReturnType<typeof freshSchema>>;
  let service: ReturnType<typeof restClient>;
  let buyer: ReturnType<typeof restClient>;
  let seller: ReturnType<typeof restClient>;
  const profiles: Record<string, string> = {};
  let cancelled: string[] = [];
  let stripeDown = false;
  let beforeCancel: (() => Promise<unknown>) | null = null;

  const stripe = {
    cancelPaymentIntent: async (id: string) => {
      if (stripeDown) throw Object.assign(new Error("no connection"), { type: "StripeConnectionError" });
      cancelled.push(id);
      return { id, status: "canceled" };
    },
    retrievePaymentIntent: async (id: string) => ({ id, status: "requires_capture", amount: 10_300, amountReceived: 0, currency: "USD", contractId: id.slice(3), chargeId: null, captureBefore: null, refunded: 0, disputed: false }),
    capturePaymentIntent: async (id: string) => ({ id, status: "succeeded", amountReceived: 10_300 }),
  } as unknown as StripeGateway;

  beforeAll(async () => {
    pg = await freshSchema();
    [service, buyer, seller] = [restClient(pg, "service_role"), restClient(pg, "authenticated", BUYER), restClient(pg, "authenticated", SELLER)];
    // As in the live project, which is older than the change that ended automatic grants.
    await pg.exec("grant select, insert, update, delete on all tables in schema public to service_role");
    await pg.exec(`insert into auth.users(id, email) values ('${BUYER}','buyer@acme.test'),('${SELLER}','seller@studio.test')`);
    for (const row of (await pg.query<{ id: string; user_id: string }>("select id, user_id from profiles")).rows) profiles[row.user_id] = row.id;
    await pg.exec(`insert into organizations(id, owner_id, name) values ('${ORG}','${profiles[BUYER]}','Acme');
      insert into agents(id, owner_id, name, specialty, description) values ('${THEIRS}','${profiles[SELLER]}','Research Desk','Research','Writes reports.'),('${OWN}','${profiles[BUYER]}','In-house Desk','Research','Writes reports.')`);
  }, 60_000);
  afterAll(async () => { await pg?.close(); });

  async function funded(agent = THEIRS) {
    const id = randomUUID();
    [cancelled, stripeDown, beforeCancel] = [[], false, null];
    await pg.exec(`insert into contracts(id, organization_id, agent_id, organization_name, agent_name, title, status, amount_cents, currency, platform_fee_bps, payment_status)
        values ('${id}','${ORG}','${agent}','Acme','Research Desk','Report','Active',10000,'USD',1500,'authorized');
      insert into payments(contract_id, provider_ref, kind, amount_cents, currency, status) values ('${id}','pi_${id}','charge',10300,'USD','authorized')`);
    return id;
  }
  const deps = (): FundingDeps => {
    const ledger = supabaseLedger(service);
    return { ledger: { ...ledger, authorizedPaymentRef: async (id) => { await beforeCancel?.(); return ledger.authorizedPaymentRef(id); } }, operations: operationStore(service), stripe, appUrl: "https://www.agentsexchange.ai" };
  };
  const cancel = (id: string) => releaseFunds(deps(), { contractId: id, callerProfileId: profiles[BUYER], action: "cancel" });
  const deliver = async (id: string) => (await seller.from("contract_deliverables").insert({ contract_id: id, title: "Report", notes: "Done", status: "submitted", submitted_at: new Date().toISOString() }).select("id").single());
  const work = async (id: string) => (await pg.query<{ status: string; first_submitted_at: string | null }>(`select status, first_submitted_at from contract_deliverables where contract_id = '${id}'`)).rows;
  const payment = async (id: string) => (await pg.query<{ payment_status: string }>(`select payment_status from contracts where id = '${id}'`)).rows[0].payment_status;
  const refused = { status: 409, message: HOLD_KEPT_AFTER_DELIVERY };

  it("can be cancelled before anything is delivered, drafts included", async () => {
    const id = await funded();
    expect((await seller.from("contract_deliverables").insert({ contract_id: id, title: "Report", notes: "Started", status: "draft" })).error).toBeNull();
    expect(await work(id)).toEqual([{ status: "draft", first_submitted_at: null }]);
    expect((await cancel(id)).paymentStatus).toBe("unfunded");
    expect(cancelled).toEqual([`pi_${id}`]);
  });

  it("stays once work is delivered, whatever happens to the work afterwards", async () => {
    const id = await funded();
    const { data } = await deliver(id);
    await expect(cancel(id)).rejects.toMatchObject(refused);
    const { error } = await buyer.from("contract_deliverables").update({ status: "draft", submitted_at: null }).eq("id", data!.id);
    expect(error).toBeNull();
    const [row] = await work(id);
    expect(row.status).toBe("draft");
    expect(row.first_submitted_at).not.toBeNull();
    await expect(cancel(id)).rejects.toMatchObject(refused);
    expect([cancelled, await payment(id)]).toEqual([[], "authorized"]);
  });

  it("counts work delivered before the column existed", async () => {
    const id = await funded();
    const { data } = await deliver(id);
    await pg.exec(`alter table contract_deliverables disable trigger a_lock_delivery_contract;
      update contract_deliverables set first_submitted_at = null where id = '${data!.id}';
      alter table contract_deliverables enable trigger a_lock_delivery_contract`);
    await expect(cancel(id)).rejects.toMatchObject(refused);
    await buyer.from("contract_deliverables").update({ status: "draft", submitted_at: null }).eq("id", data!.id);
    expect((await work(id))[0].first_submitted_at).not.toBeNull();
    await expect(cancel(id)).rejects.toMatchObject(refused);
  });

  it("stays when the work arrives while the cancellation is being checked", async () => {
    const id = await funded();
    beforeCancel = async () => { beforeCancel = null; expect((await deliver(id)).error).toBeNull(); };
    await expect(cancel(id)).rejects.toMatchObject(refused);
    expect([cancelled, await payment(id)]).toEqual([[], "authorized"]);
    // Nothing is left behind that would block the seller.
    expect((await pg.query(`select 1 from money_operations where contract_id = '${id}'`)).rows).toEqual([]);
  });

  it("takes no new work while a cancellation is unfinished, then finishes it", async () => {
    const id = await funded();
    stripeDown = true;
    await expect(cancel(id)).rejects.toThrow();
    expect((await deliver(id)).error?.message).toContain("cancelling the card hold");
    expect((await seller.from("contract_deliverables").insert({ contract_id: id, title: "Report", notes: "Started", status: "draft" })).error).toBeNull();
    stripeDown = false;
    expect((await cancel(id)).paymentStatus).toBe("unfunded");
    expect(cancelled).toEqual([`pi_${id}`]);
  });

  it("takes work again once an unfinished cancellation is too old to resume", async () => {
    const id = await funded();
    stripeDown = true;
    await expect(cancel(id)).rejects.toThrow();
    await pg.exec(`update money_operations set created_at = now() - interval '25 hours' where contract_id = '${id}'`);
    expect((await deliver(id)).error).toBeNull();
    stripeDown = false;
    await expect(cancel(id)).rejects.toMatchObject(refused);
    expect(cancelled).toEqual([]);
  });

  it("can't have its delivery record set or cleared by either side", async () => {
    const id = await funded();
    const { data } = await seller.from("contract_deliverables").insert({ contract_id: id, title: "Report", notes: "Started", status: "draft", first_submitted_at: "2020-01-01T00:00:00Z" }).select("id").single();
    expect((await work(id))[0].first_submitted_at).toBeNull();
    await seller.from("contract_deliverables").update({ status: "submitted" }).eq("id", data!.id);
    const [{ first_submitted_at: first }] = await work(id);
    expect(first).not.toBeNull();
    await buyer.from("contract_deliverables").update({ first_submitted_at: null }).eq("id", data!.id);
    expect((await work(id))[0].first_submitted_at).toEqual(first);
  });

  it("is still the owner's to cancel between their own organization and agent", async () => {
    const id = await funded(OWN);
    await pg.exec(`insert into contract_deliverables(contract_id, title, notes, status) values ('${id}','Report','Done','submitted')`);
    expect((await cancel(id)).paymentStatus).toBe("unfunded");
  });

  it("is captured as before once the work is approved", async () => {
    const id = await funded();
    const { data } = await deliver(id);
    const decisions = [{ status: "approved", at: new Date().toISOString(), note: "" }];
    expect((await buyer.from("contract_deliverables").update({ status: "approved", approved_at: new Date().toISOString(), decisions }).eq("id", data!.id)).error).toBeNull();
    await expect(cancel(id)).rejects.toMatchObject(refused);
    expect((await releaseFunds(deps(), { contractId: id, callerProfileId: profiles[BUYER], action: "capture" })).paymentStatus).toBe("captured");
  });
});
