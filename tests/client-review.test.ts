import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "../api/client-review";
import { newAccess, sharedReport } from "../src/lib/portal";

const org = "11111111-1111-4111-8111-111111111111";
const delivery = "22222222-2222-4222-8222-222222222222";
const item = { title: "Summary", text: "Approved text", date: "2026-12-12" };
const report = { client: "Studio", brand: { name: "", color: "#112233", logo: "" },
  title: "Report", intro: "", items: [{ ...item, contractId: "private" }], messages: ["private"] };
const keys = await newAccess();
const create = { action: "create", ...keys, organizationId: org, deliveryIds: [delivery], report, days: 1 };
const view = { action: "view", guest: keys.guest };
const reply = { ...view, action: "reply", version: 1, decision: "changes", note: "Add details" };
const revoke = { ...keys, action: "revoke" };
const post = (body: unknown, token = "") => POST(new Request("https://example.invalid/api/client-review", {
  method: "POST", body: JSON.stringify(body), headers: {
    "content-type": "application/json", ...(token && { authorization: "Bearer " + token }),
  },
}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
const canPublish=vi.hoisted(()=>vi.fn(async()=>true));
vi.mock("../server/agencyBilling.js",()=>({mayPublish:canPublish}));
vi.mock("../server/config.js", () => ({ readServerEnv: () => ({}) }));
vi.mock("../server/caller.js", () => ({
  bearerToken: (request: Request) => request.headers.get("authorization")?.slice(7),
  callerProfile: async (_env: unknown, profileId: string) => ({ profileId, client: database(false) }),
}));
vi.mock("../server/service.js", () => ({ serviceClient: () => database(true) }));

// Apply the actual query filters to a tiny in-memory store, with separate caller and service access.
function database(service: boolean) {
  return { from(name: string) {
    if (service !== (name === "client_report_links")) throw new Error("Wrong database role");
    const table = tables[name];
    let rows = table.slice();
    let patch: Row | undefined;
    let remove = false;
    const query = {
      select: () => query,
      limit: () => query,
      in(key: string, values: unknown[]) { rows = rows.filter(row => values.includes(row[key])); return query; },
      eq(key: string, value: unknown) { rows = rows.filter(row => row[key] === value); return query; },
      is(key: string, value: unknown) { return query.eq(key, value); },
      neq(key: string, value: unknown) { rows = rows.filter(row => row[key] !== value); return query; },
      gt(key: string, value: number) { rows = rows.filter(row => Number(row[key]) > value); return query; },
      lte(key: string, value: number) { rows = rows.filter(row => Number(row[key]) <= value); return query; },
      insert(row: Row) { rows = [{ version: 1, reply: null, ...row }]; table.push(...rows); return query; },
      update(row: Row) { patch = row; return query; },
      delete() { remove = true; return query; },
      then(resolve: (result: unknown) => void) { query.apply(); resolve({ data: rows }); },
      apply() {
        if (remove) tables[name] = table.filter(row => !rows.includes(row));
        if (patch) for (const row of rows) Object.assign(row, patch);
      },
      maybeSingle() { query.apply(); return { data: rows[0] ?? null }; },
    };
    return query;
  } };
}

beforeEach(() => {
  tables = {
    organizations: [{ id: org, owner_id: "buyer" }],
    contract_deliverables: [{ id: delivery, contract_id: "private", title: item.title, notes: item.text,
      approved_at: item.date, status: "approved" }],
    contracts: [{ id: "private", organization_id: org, organization_name: "Studio", status: "Completed" }],
    disputes: [], client_report_links: [],
  };
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it("checks Agency on new publication and preserves access and revocation after cancellation",async()=>{
  canPublish.mockResolvedValueOnce(false);
  expect((await post(create,"buyer")).status).toBe(403);
  expect(tables.client_report_links).toHaveLength(0);
  expect((await post(create,"buyer")).status).toBe(200);
  canPublish.mockResolvedValue(false);
  try {
    expect((await post(view)).status).toBe(200);
    expect((await post(revoke,"buyer")).status).toBe(200);
  } finally { canPublish.mockResolvedValue(true); }
});

it("requires the buyer and the owner secret, and shares only the selected report", async () => {
  expect((await post(create)).status).toBe(401);
  expect((await post(create, "other")).status).toBe(400);
  expect((await post({ ...create, owner: keys.guest }, "buyer")).status).toBe(404);
  expect((await post(create, "buyer")).status).toBe(200);
  const stored = JSON.stringify(tables.client_report_links);
  for (const secret of [keys.guest, keys.owner, "private"]) expect(stored).not.toContain(secret);
  const response = await post(view);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const snapshot = await response.json();
  expect(snapshot.report).toEqual(sharedReport(report));
  expect(Object.keys(snapshot).sort()).toEqual(["expires", "published", "reply", "report", "version"]);
  expect((await post(revoke, "other")).status).toBe(404);
  expect((await post(revoke, "buyer")).status).toBe(200);
  expect((await post(view)).status).toBe(404);
});

it.each(["draft", "refunded", "active", "disputed", "other client", "modified text"])("blocks %s work", async reason => {
  const order = tables.contracts[0];
  if (reason === "draft") tables.contract_deliverables[0].status = "draft";
  if (reason === "refunded") order.payment_status = "refunded";
  if (reason === "active") order.status = "Active";
  if (reason === "disputed") tables.disputes.push({ contract_id: order.id, status: "Open" });
  if (reason === "other client") order.organization_id = "other";
  if (reason === "modified text") tables.contract_deliverables[0].notes = "different";
  expect((await post(create, "buyer")).status).toBe(400);
  expect(tables.client_report_links).toHaveLength(0);
});

it("accepts one reply per version and rejects stale revisions", async () => {
  await post(create, "buyer");
  expect((await post({ ...reply, note: " " })).status).toBe(400);
  expect((await (await post(reply)).json()).reply.note).toBe(reply.note);
  expect((await post(reply)).status).toBe(409);
  const update = { ...create, action: "update", version: 1 };
  expect(await (await post(update, "buyer")).json()).toMatchObject({ version: 2, reply: null });
  expect((await post(update, "buyer")).status).toBe(409);
  expect((await post(reply)).status).toBe(409);
  expect((await post({ ...reply, version: 2, decision: "approved", note: "" })).status).toBe(200);
  expect(tables.contracts[0].status).toBe("Completed");
});

it("expires before cleanup and restricts cleanup to the cron job", async () => {
  vi.stubEnv("CRON_SECRET", "test-cron");
  vi.useFakeTimers();
  await post(create, "buyer");
  vi.setSystemTime(Date.now() + 86400000);
  expect((await post(view)).status).toBe(404);
  expect((await post(reply)).status).toBe(409);
  const url = "https://example.invalid/api/client-review";
  expect((await GET(new Request(url))).status).toBe(401);
  expect(tables.client_report_links).toHaveLength(1);
  expect((await GET(new Request(url, { headers: { authorization: "Bearer test-cron" } }))).status).toBe(200);
  expect(tables.client_report_links).toHaveLength(0);
});
