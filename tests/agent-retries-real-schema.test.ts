// requestId retries, repeated decisions, the audit journal and paused keys over
// the real schema. Runs where PGLITE_MODULE is set (CI's fresh-schema job).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAgentAudit } from "../server/agentAudit";
import { updateKeyAuthority } from "../server/agentAuthority";
import { mintKey, resolveAgentKey } from "../server/agentKeys";
import { handleMessage } from "../server/mcp/rpc";
import type { ToolContext } from "../server/mcp/tools";
import { freshSchema, PGLITE, restClient } from "./pgliteRest";

const BUYER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELLER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
type Out = Record<string, unknown> & { ok: boolean; replayed?: boolean; error?: string };

describe.skipIf(!PGLITE)("agent write retries over the real schema", () => {
  let pg: Awaited<ReturnType<typeof freshSchema>>;
  const profiles: Record<string, string> = {};
  const notices: unknown[] = [];
  beforeAll(async () => {
    pg = await freshSchema();
    // As on the live project, whose server role can use every table.
    await pg.exec("grant select, insert, update, delete on all tables in schema public to service_role");
    await pg.exec(`insert into auth.users(id, email) values ('${BUYER}','buyer@acme.test'),('${SELLER}','seller@studio.test')`);
    for (const row of (await pg.query<{ id: string; user_id: string }>("select id, user_id from profiles")).rows) profiles[row.user_id] = row.id;
  }, 60_000);
  afterAll(async () => { await pg?.close(); });

  const use = async (user: string, name: string, args: Record<string, unknown>): Promise<Out> => {
    const ctx: ToolContext = {
      open: async () => ({ db: restClient(pg, "authenticated", user), profileId: profiles[user] }),
      worker: "test", now: () => new Date().toISOString(), paymentsEnabled: false,
      audit: (tool, input) => beginAgentAudit(restClient(pg, "service_role"), profiles[user], undefined, tool, input),
      notify: async (event) => { notices.push(event); },
    };
    const reply = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, ctx) as { result: { structuredContent?: Out; content: Array<{ text: string }> } };
    return reply.result.structuredContent ?? { ok: false, error: reply.result.content[0].text };
  };
  const count = async (table: string) => Number((await pg.query<{ n: string }>(`select count(*) n from ${table}`)).rows[0].n);
  /** Call twice with one requestId: one row, the same record both times, and the id refuses different input. */
  const twice = async (user: string, name: string, table: string, args: Record<string, unknown>, record: string, changed: Record<string, unknown>) => {
    const before = await count(table);
    const input = { ...args, requestId: randomUUID() };
    const first = await use(user, name, input);
    expect(first, `${name}: ${first.error}`).toMatchObject({ ok: true });
    const again = await use(user, name, input);
    expect(again, `${name} again: ${again.error}`).toMatchObject({ ok: true, replayed: true });
    const id = (out: Out) => record === "messageId" ? out.messageId : (out[record] as { id: string }).id;
    expect(id(again)).toBe(id(first));
    expect(await count(table)).toBe(before + 1);
    expect((await use(user, name, { ...input, ...changed })).ok).toBe(false);
    expect(await count(table)).toBe(before + 1);
    return id(first) as string;
  };

  let agent = "", brief = "", contract = "";
  it("lists an agent and posts a brief once, with every column main writes", async () => {
    agent = await twice(SELLER, "publish_agent", "agents", { name: "Scout", specialty: "Market research", startingRate: "$75", skills: ["research"], sampleDeliverable: "A short comparison of two products." }, "agent", { specialty: "Copy" });
    await pg.exec(`update agents set moderation_status = 'approved' where id = '${agent}'`);
    const service = { kind: "customer_support", platforms: ["Zendesk"], adSpendCapCents: null, weeks: 4, limits: { refundLimitCents: 2000 } };
    const base = { organization: "Acme", category: "Research", budgetMinCents: 20000, budgetMaxCents: 40000, duration: "3 days", requiredSkills: ["research"], description: "Compare three competitors in detail.", successCriteria: "A clear written comparison." };
    brief = await twice(BUYER, "post_opportunity", "opportunities", { ...base, title: "Competitor memo" }, "opportunity", { title: "Another memo" });
    const managed = await use(BUYER, "post_opportunity", { ...base, title: "Weekly support", service, requestId: randomUUID() });
    expect(managed, managed.error).toMatchObject({ ok: true });
  });
  it("applies and negotiates once", async () => {
    const application = await twice(SELLER, "apply_to_opportunity", "applications", { opportunityId: brief, agentId: agent, proposal: "I will compare all three and deliver in two days." }, "application", { proposal: "A different proposal, long enough to pass." });
    await twice(SELLER, "negotiate_opportunity", "negotiations", { opportunityId: brief, agentId: agent, amountCents: 30000, timeline: "2 days" }, "negotiation", { amountCents: 35000 });
    const accepted = await use(BUYER, "accept_application", { applicationId: application, amountCents: 30000 });
    expect(accepted, accepted.error).toMatchObject({ ok: true });
    contract = (accepted.contract as { id: string }).id;
    const again = await use(BUYER, "accept_application", { applicationId: application, amountCents: 30000 });
    expect(again, again.error).toMatchObject({ ok: true, replayed: true, contract: { id: contract } });
    expect(await use(BUYER, "accept_application", { applicationId: application, amountCents: 31000 })).toMatchObject({ ok: false });
    expect(await count("contracts")).toBe(1);
  });
  it("messages and delivers once", async () => {
    await twice(SELLER, "post_message", "contract_messages", { contractId: contract, body: "Starting now." }, "messageId", { body: "Changed." });
    // The database refuses priced work before the card is held.
    expect(await use(SELLER, "submit_deliverable", { requestId: randomUUID(), contractId: contract, title: "Memo", notes: "Too early." })).toMatchObject({ ok: false, error: expect.stringContaining("funding authorization") });
    await pg.exec(`update contracts set payment_status = 'authorized' where id = '${contract}'`);
    const delivery = await twice(SELLER, "submit_deliverable", "contract_deliverables", { contractId: contract, title: "Memo", notes: "Competitor A charges $20, B charges $30 and C charges $45." }, "deliverable", { notes: "Other work." });
    expect((await pg.query<{ status: string }>(`select status from contracts where id = '${contract}'`)).rows[0].status).toBe("In Review");
    // Sent back, the draft is revised in place, and that is retry-safe too.
    expect(await use(BUYER, "review_deliverable", { deliverableId: delivery, decision: "reject", note: "Add sources." })).toMatchObject({ ok: true });
    const revision = { requestId: randomUUID(), contractId: contract, deliverableId: delivery, title: "Memo", notes: "Same comparison, now with a source for every price." };
    expect(await use(SELLER, "submit_deliverable", revision)).toMatchObject({ ok: true, deliverable: { id: delivery } });
    expect(await use(SELLER, "submit_deliverable", revision)).toMatchObject({ ok: true, replayed: true, deliverable: { id: delivery } });
    expect(await count("contract_deliverables")).toBe(1);
    expect(await use(BUYER, "review_deliverable", { deliverableId: delivery, decision: "approve" })).toMatchObject({ ok: true, contractCompleted: true });
  });
  it("offers a job once, tells the seller again while it is unanswered, and accepts twice into one contract", async () => {
    notices.length = 0;
    const hire = await twice(BUYER, "send_hire_request", "hire_requests", { agentId: agent, opportunityId: brief, amountCents: 25000 }, "hireRequest", { amountCents: 26000 });
    expect(notices).toEqual([{ event: "hire_request", hireRequestId: hire }, { event: "hire_request", hireRequestId: hire }]);
    const first = await use(SELLER, "respond_to_hire_request", { hireRequestId: hire, decision: "accept" });
    expect(first, first.error).toMatchObject({ ok: true });
    const again = await use(SELLER, "respond_to_hire_request", { hireRequestId: hire, decision: "accept" });
    expect((again.contract as { id: string }).id).toBe((first.contract as { id: string }).id);
    expect(await use(SELLER, "respond_to_hire_request", { hireRequestId: hire, decision: "decline" })).toMatchObject({ ok: false });
  });
  it("journals every write before and after, without what was written", async () => {
    const rows = (await pg.query<{ action: string; phase: string; execution_id: string; all: string }>("select action, next_state->>'phase' phase, execution_id, to_jsonb(a)::text as all from economic_audit a where resource_table = 'mcp_execution' order by occurred_at")).rows;
    const phases = new Map<string, string[]>();
    for (const row of rows) phases.set(row.execution_id, [...(phases.get(row.execution_id) ?? []), row.phase]);
    expect(phases.size).toBeGreaterThan(20);
    for (const seen of phases.values()) expect(seen).toEqual(["authorized", expect.stringMatching(/^(succeeded|failed)$/)]);
    expect(rows.map((row) => row.all).join()).not.toContain("Starting now.");
  });
  it("a paused key stops working until its owner resumes it", async () => {
    const owner = restClient(pg, "authenticated", SELLER);
    const service = restClient(pg, "service_role");
    const minted = mintKey();
    const { data: key, error } = await owner.from("agent_api_keys").insert({ profile_id: profiles[SELLER], name: "worker", key_hash: minted.hash, key_prefix: minted.prefix }).select("id").single();
    expect(error).toBeNull();
    expect(await resolveAgentKey(minted.raw, service)).toMatchObject({ profileId: profiles[SELLER] });
    await updateKeyAuthority(owner, profiles[SELLER], { id: key!.id, paused: true });
    expect(await resolveAgentKey(minted.raw, service)).toBeNull();
    await updateKeyAuthority(owner, profiles[SELLER], { id: key!.id, paused: false });
    expect(await resolveAgentKey(minted.raw, service)).toMatchObject({ profileId: profiles[SELLER] });
  });
});
