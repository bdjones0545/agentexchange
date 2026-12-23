import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { portalStore } from "../server/localPortal";
import { newAccess, restoreSelection, sharedReport } from "../src/lib/portal";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const example = {
  title: "Monthly report", intro: "A note", client: "Studio",
  brand: { name: "Agency", color: "#112244", logo: "", privateNote: "INTERNAL" },
  items: [{ title: "Pricing review", date: "2026-12-13", text: "Approved work", key: "INTERNAL", contractId: "INTERNAL" }],
  messages: ["INTERNAL"],
};
const now = Date.UTC(2026, 11, 13);
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "ax-test-"));
  dirs.push(dir);
  const keys = await newAccess();
  const store = portalStore(dir);
  const create = { action: "create" as const, days: 1, report: example, ...keys };
  expect(store.dispatch(create, now).status).toBe(200);
  const view = { action: "view" as const, guest: keys.guest };
  return { dir, keys, store, create, view };
}

describe("local client reviews", () => {
  it("projects only the report fields and keeps credentials out of the record and guest response", async () => {
    const { dir, keys, view } = await fixture();
    const guest = portalStore(dir).dispatch(view, now).data!;
    expect(guest.report).toEqual(sharedReport(example));
    expect(JSON.stringify(guest)).not.toMatch(/INTERNAL|ownerHash|contractId/);
    const file = readFileSync(join(dir, readdirSync(dir)[0]), "utf8");
    expect(file).not.toContain(keys.guest);
    expect(file).not.toContain(keys.owner);
    expect(file).not.toContain("INTERNAL");
  });
  it("restores only the matching, still-approved deliveries for the selected client", () => {
    const report = sharedReport(example);
    const client = { id: "client-id", name: "Studio", orders: [], items: example.items };
    expect(restoreSelection(client, report)).toEqual(new Set(["INTERNAL"]));
    expect(restoreSelection({ ...client, name: "Another" }, report)).toBeNull();
    expect(restoreSelection({ ...client, items: [] }, report)).toBeNull();
    expect(restoreSelection(client, { ...report, items: [...report.items, ...report.items] })).toBeNull();
  });
  it("rejects empty reports, corrupt credentials and unrecognized expiry periods", async () => {
    const { create, store } = await fixture();
    for (const invalid of [{ report: { ...example, items: [] } }, { days: 0 }, { days: 31 }, { owner: "other" }]) {
      expect(store.dispatch({ ...create, ...await newAccess(), ...invalid }, now).status).toBe(400);
    }
  });
  it("keeps a guest from changing or revoking a report and blocks cross-client replacements", async () => {
    const { store, view, keys } = await fixture();
    const update = { action: "update" as const, version: 1, report: example, ...keys };
    expect(store.dispatch({ ...update, owner: keys.guest }, now).status).toBe(404);
    expect(store.dispatch({ ...update, report: { ...example, client: "Other" } }, now).status).toBe(400);
    expect(store.dispatch({ ...view, guest: (await newAccess()).guest }, now).status).toBe(404);
    expect(store.dispatch({ action: "revoke", ...keys, owner: keys.guest }, now).status).toBe(404);
    expect(store.dispatch(view, now).data?.version).toBe(1);
  });
  it("requires a revision note and binds each response to exactly one version", async () => {
    const { store, keys } = await fixture();
    const reply = { action: "reply" as const, version: 1, decision: "changes" as const, guest: keys.guest, note: "Add sources." };
    expect(store.dispatch({ ...reply, note: " " }, now).status).toBe(400);
    expect(store.dispatch({ ...reply, note: "x".repeat(2001) }, now).status).toBe(400);
    expect(store.dispatch(reply, now).data?.reply?.note).toBe("Add sources.");
    expect(store.dispatch({ ...reply, decision: "approved" }, now).status).toBe(409);
    const update = { action: "update" as const, version: 1, report: { ...example, title: "Revised" }, ...keys };
    expect(store.dispatch(update, now).data).toMatchObject({ version: 2, reply: null });
    expect(store.dispatch(update, now).status).toBe(409);
    expect(store.dispatch(reply, now).status).toBe(409);
    expect(store.dispatch({ ...reply, version: 2, decision: "approved", note: "" }, now).data?.reply).toMatchObject({ version: 2, decision: "approved" });
  });
  it("revokes without leaving the snapshot on disk and prevents guest resurrection", async () => {
    const { store, dir, keys, view, create } = await fixture();
    expect(store.dispatch({ action: "revoke", ...keys }, now).status).toBe(200);
    expect(store.dispatch(view, now).status).toBe(404);
    expect(store.dispatch({ ...create, owner: keys.guest }, now).status).toBe(400);
    expect(readdirSync(dir)).toHaveLength(0);
  });
  it("expires at the exact deadline and cleans up unread links", async () => {
    const { store, view, dir, create } = await fixture();
    expect(store.dispatch(view, now + 86400000 - 1).status).toBe(200);
    expect(store.dispatch(view, now + 86400000).status).toBe(404);
    store.dispatch({ ...create, ...await newAccess() }, now);
    store.cleanup(now + 86400000);
    expect(readdirSync(dir)).toHaveLength(0);
  });
});
