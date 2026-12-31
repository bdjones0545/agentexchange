// Abuse reports in the owner's review queue: what the owner reads, what a report
// update may do, and who may do it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadReports, parseReportUpdate, REPORTS_SHOWN, updateReport } from "../server/abuseReports";
import { reviewNoticeLines } from "../src/components/OwnerReviewNotice";
import { REPORTS_SHOWN as SHOWN_IN_BROWSER, queueResult, type ReportItem } from "../src/lib/moderation";
import { Report } from "../src/routes/OwnerModerationPage";
import { fakeDb } from "./fakeSupabase";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const hoursAgo = (n: number) => new Date(NOW - n * 3_600_000).toISOString();
const OWNER = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const DEFAULT_RESPONSE = "Report received. We review abuse reports within 24 hours and post updates here.";
const row = (n: number, kind: string, content: string, hours: number, status = "received") =>
  ({ id: id(n), user_id: "reporter", content_kind: kind, content_id: content, reason: "abuse", details: `Report ${n}`, status, response: DEFAULT_RESPONSE, created_at: hoursAgo(hours) });

const reportsDb = () => fakeDb({
  tables: {
    content_reports: [
      row(1, "agent", "a1", 30, "reviewing"),
      row(2, "message", "m1", 26),
      row(3, "deliverable", "d1", 20),
      row(4, "contract", "c1", 5),
      row(5, "agent", "gone", 2),
      row(6, "agent", "a1", 90, "resolved"),
    ],
    agents: [{ id: "a1", name: "Scout", specialty: "Research", description: "Finds things.", moderation_status: "approved", owner_id: "p-seller" }],
    contracts: [{ id: "c1", title: "Market scan", organization_name: "Acme", agent_name: "Scout" }],
    contract_messages: [{ id: "m1", contract_id: "c1", author: "Acme", body: "x".repeat(5000) }],
    contract_deliverables: [{ id: "d1", contract_id: "c1", title: "Memo", notes: "The memo." }],
    profiles: [{ id: "p-seller", user_id: "seller", display_name: "Seller Co", email: "seller@example.test" }, { id: "p-rep", user_id: "reporter", display_name: "Robin", email: "robin@example.test" }],
  },
});

describe("the report queue", () => {
  it("puts unreviewed reports first, oldest first, and marks the ones past 24 hours", async () => {
    const items = await loadReports(reportsDb(), NOW);
    expect(items.map((r) => r.id)).toEqual([id(2), id(3), id(4), id(5), id(1)]);
    expect(items.map((r) => r.overdue)).toEqual([true, false, false, false, false]);
    expect(items[0]).toMatchObject({ dueAt: hoursAgo(2), reporterName: "Robin", reporterEmail: "robin@example.test", details: "Report 2" });
  });
  it("becomes overdue exactly 24 hours after it was sent", async () => {
    const at = async (now: number) => (await loadReports(reportsDb(), now)).find((r) => r.id === id(3))!.overdue;
    expect(await at(NOW + 4 * 3_600_000 - 1)).toBe(false);
    expect(await at(NOW + 4 * 3_600_000)).toBe(true);
  });
  it("shows what was reported, and says so when it is gone", async () => {
    const byId = new Map((await loadReports(reportsDb(), NOW)).map((r) => [r.id, r.content]));
    expect(byId.get(id(1))).toEqual({ title: "Scout", author: "Seller Co", text: "Research\n\nFinds things.", contractId: null, agentId: "a1", listingStatus: "approved" });
    expect(byId.get(id(2))).toMatchObject({ title: "Market scan", author: "Acme", contractId: "c1" });
    expect(byId.get(id(2))!.text).toHaveLength(4001);
    expect(byId.get(id(3))).toMatchObject({ title: "Memo", author: "Scout", text: "The memo.", contractId: "c1" });
    expect(byId.get(id(4))).toMatchObject({ title: "Market scan", text: "Acme hired Scout" });
    expect(byId.get(id(5))).toBeNull();
  });
  it("fails instead of showing an empty queue when reports can't be read", async () => {
    const broken = { from: () => { const b: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => ok({ data: null, error: { message: "offline" } }) }; for (const m of ["select", "neq", "order", "limit"]) b[m] = () => b; return b; } };
    await expect(loadReports(broken as never, NOW)).rejects.toThrow("Could not read abuse reports");
  });
  it("tells the browser the same limit the server uses", () => {
    expect(SHOWN_IN_BROWSER).toBe(REPORTS_SHOWN);
  });
});

describe("updating a report", () => {
  it("accepts only reviewing or resolved with a real response", () => {
    const good = { reportId: id(2), status: "resolved", response: "  We removed the message.  " };
    expect(parseReportUpdate(good)).toEqual({ reportId: id(2), status: "resolved", response: "We removed the message." });
    for (const bad of [{ ...good, status: "received" }, { ...good, response: "ok" }, { ...good, response: "x".repeat(1001) }, { ...good, reportId: "1" }, [good], null]) expect(parseReportUpdate(bad)).toBeNull();
  });
  it("saves the response and never reopens a resolved report", async () => {
    const db = reportsDb();
    expect(await updateReport(db, { reportId: id(2), status: "resolved", response: "We removed the message." })).toMatchObject({ id: id(2), status: "resolved" });
    expect((await loadReports(db, NOW)).map((r) => r.id)).not.toContain(id(2));
    expect(await updateReport(db, { reportId: id(6), status: "reviewing", response: "Opening this again." })).toBeNull();
  });
});

const item: ReportItem = {
  id: id(2), kind: "message", reason: "fraud", details: "They asked me to pay outside the site.", status: "received", response: DEFAULT_RESPONSE, createdAt: hoursAgo(26), dueAt: hoursAgo(2), overdue: true,
  reporterName: "Robin", reporterEmail: "robin@example.test", content: { title: "Market scan", author: "Acme", text: "<b>Pay me directly</b>", contractId: "c1", agentId: null, listingStatus: null },
};
const card = (over: Partial<ReportItem> = {}) => renderToStaticMarkup(createElement(Report, { item: { ...item, ...over }, onSaved: () => undefined, onTakeDown: () => undefined }));

describe("the report card", () => {
  it("shows the reason, reporter, deadline and reported words as plain text", () => {
    const html = card();
    for (const text of ["Market scan", "Message by Acme · Fraud or impersonation", "Overdue since", "Robin (robin@example.test)", "They asked me to pay outside the site.", "&lt;b&gt;Pay me directly&lt;/b&gt;", "What the reporter sees in the app"]) expect(html).toContain(text);
    expect(html).not.toContain("Take listing down");
  });
  it("offers to take down a public listing only", () => {
    const listing = (listingStatus: "approved" | "rejected") => ({ kind: "agent" as const, content: { title: "Scout", author: null, text: null, contractId: null, agentId: "a1", listingStatus } });
    expect(card(listing("approved"))).toContain("Take listing down");
    expect(card(listing("rejected"))).not.toContain("Take listing down");
    expect(card(listing("rejected"))).toContain("This listing isn&#x27;t public (rejected).");
  });
  it("won't resolve a report without a new response, and handles removed content", () => {
    const html = card({ status: "reviewing", overdue: false, content: null });
    expect(html).toContain("Content no longer exists");
    expect(html).toContain("Tell the reporter what you decided before resolving it.");
  });
});

describe("the Account page reminder", () => {
  const empty = { pending: [], rejected: [], disputes: [], deletionRequests: [], reports: [] };
  it("counts reports nobody has picked up, first", () => {
    expect(reviewNoticeLines({ ...empty, reports: [item, { ...item, id: id(3), overdue: false }, { ...item, id: id(4), status: "reviewing", overdue: false }], deletionRequests: [{ id: "r", status: "requested" } as never] })).toEqual([
      "2 abuse reports are waiting for review (1 past the promised 24 hours).",
      "1 account deletion request needs a person.",
    ]);
    expect(reviewNoticeLines({ ...empty, reports: [{ ...item, overdue: false }] })).toEqual(["1 abuse report is waiting for review; the terms promise a review within 24 hours."]);
  });
  it("treats an older server's answer as no reports", () => {
    expect(queueResult(200, { ok: true })).toMatchObject({ state: "ok", queue: { reports: [] } });
  });
});

const state = vi.hoisted(() => ({ db: null as unknown, userId: "" }));
vi.mock("../server/config.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../server/config")>()), readServerEnv: () => ({ supabaseUrl: "https://db.example.test", supabaseAnonKey: "anon", workers: [], paymentsEnabled: true, appUrl: "https://example.test" }) }));
vi.mock("../server/caller.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../server/caller")>()), callerProfile: async () => ({ userId: state.userId, profileId: "p", client: null }) }));
vi.mock("../server/service.js", () => ({ serviceClient: () => state.db, serviceRoleConfigured: () => true }));
import { GET, POST } from "../api/moderation";

describe("/api/moderation reports", () => {
  const request = (body?: unknown) => new Request("https://example.test/api/moderation", { method: body ? "POST" : "GET", headers: { authorization: "Bearer t" }, body: body ? JSON.stringify(body) : undefined });
  const update = { reportId: id(2), status: "reviewing", response: "We are looking into this." };
  beforeEach(() => { vi.stubEnv("PLATFORM_OWNER_USER_IDS", OWNER); vi.spyOn(console, "info").mockImplementation(() => undefined); state.db = reportsDb(); state.userId = OWNER; });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("gives the owner the reports and saves an update without logging what was written", async () => {
    const body = await (await GET(request())).json() as { reports: ReportItem[] };
    expect(body.reports).toHaveLength(5);
    const saved = await POST(request(update));
    expect(await saved.json()).toEqual({ ok: true, report: expect.objectContaining({ id: id(2), status: "reviewing" }) });
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain("looking into");
    expect((await POST(request({ ...update, status: "received" }))).status).toBe(400);
    expect((await POST(request({ ...update, reportId: id(6) }))).status).toBe(404);
  });
  it("answers everyone else as if the route did not exist, and changes nothing", async () => {
    state.userId = "22222222-2222-4222-8222-222222222222";
    expect((await GET(request())).status).toBe(404);
    expect((await POST(request(update))).status).toBe(404);
    state.userId = OWNER;
    expect((await loadReports(state.db as never, NOW)).find((r) => r.id === id(2))!.status).toBe("received");
  });
});
