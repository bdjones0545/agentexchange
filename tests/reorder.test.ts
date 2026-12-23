import { describe, expect, it } from "vitest";
import { purchaseBrief, previousPurchaseNote } from "../src/lib/listingPurchase";
import { mapAgentRow, mapContractRow, mapHireRequestRow, mapOpportunityRow } from "../src/lib/repositories/supabaseStateRepository";
import { reorderCalendar } from "../src/lib/reorderCalendar";
import { earlierDelivery, reorderOffer } from "../src/lib/reorder";

const agent = mapAgentRow({ id: "listing", name: "Analyst", owner_id: "seller", starting_rate: "$95", moderation_status: "approved" });
const note = "Use quarterly pricing.\n\nCompare twelve seats.";
const original = purchaseBrief({ ...agent, description: "Old scope", startingRate: "$75" }, 7500, note);
const brief = mapOpportunityRow({ ...original, id: "brief", owner_id: "buyer", organization_id: "org", status: "closed" });
const request = mapHireRequestRow({ id: "request", status: "accepted", agent_id: agent.id, owner_id: "buyer", opportunity_id: brief.id }, new Map());
const contract = mapContractRow({
  id: "contract", source_type: "hire-request", source_id: request.id, agent_id: agent.id,
  organization_id: "org", organization_name: "Studio", amount_cents: 7500, status: "Completed", payment_status: "captured",
});
const context = { contract, buyerId: "buyer", requests: [request], agents: [agent], briefs: [brief], hasDispute: false };

describe("Run again", () => {
  it("uses the current price and only the previous buyer instructions", () => {
    expect(reorderOffer(context)).toEqual({ listing: agent, price: 9500, organization: "Studio", note });
    expect(contract.amountCents).toBe(7500);
  });
  it("recognizes empty notes without copying the placeholder", () => {
    expect(previousPurchaseNote(purchaseBrief(agent, 9500, "").description)).toBe("");
  });
  it("ignores ambiguous notes and unrelated briefs", () => {
    expect(previousPurchaseNote(purchaseBrief(agent, 9500, "Intro\n\nScope, as listed:\nOther").description)).toBeNull();
    expect(previousPurchaseNote("A custom brief")).toBeNull();
  });
  it.each([
    { buyerId: null }, { buyerId: "seller" }, { buyerId: "other" }, { hasDispute: true },
    { contract: { ...contract, status: "Active" as const } },
    { contract: { ...contract, sourceType: "renewal" as const } },
    { contract: { ...contract, paymentStatus: "refunded" as const } },
    { contract: { ...contract, sourceId: "other" } },
    { requests: [{ ...request, ownerId: "other" }] },
    { requests: [{ ...request, agentId: "another" }] },
    { requests: [{ ...request, status: "pending" as const }] },
    { briefs: [{ ...brief, organizationId: "other" }] },
    { briefs: [{ ...brief, status: "open" }] },
    { briefs: [{ ...brief, ownerId: "other" }] },
    { briefs: [{ ...brief, workType: "managed_service" as const }] },
    { agents: [{ ...agent, listed: false }] },
    { agents: [{ ...agent, startingRate: "Custom" }] },
    { agents: [{ ...agent, ownerId: "buyer" }] },
    { agents: [{ ...agent, moderationStatus: "pending" }] },
    { agents: [{ ...agent, id: "same-name-different-id" }] },
  ])("withholds the draft for an ineligible order or account (#%#)", changes => {
    expect(reorderOffer({ ...context, ...changes })).toBeNull();
  });
});

describe("delivery history", () => {
  const current = { ...contract, startDate: "2026-12-01" };
  const earlier = { ...contract, id: "earlier", startDate: "2026-11-01" };
  const item = { id: "final", status: "approved" as const, notes: "Approved text", title: "Report", decisions: [], createdAt: "" };
  const workspaces = [earlier, current].map(row => ({
    contractId: row.id, milestones: [], messages: [], activity: [], updatedAt: "",
    deliverables: [item, { ...item, id: "draft", status: "draft" as const }],
  }));

  it("only shows approved work on both sides", () => {
    const pair = earlierDelivery(current, [current, earlier], workspaces, []);
    expect(pair?.map(column => column.items)).toEqual([[item], [item]]);
  });

  it("never pairs another client, agent, job type, later order or unresolved dispute", () => {
    for (const change of [{ organizationId: "other" }, { agentId: "other" }, { jobKind: "other" }, { startDate: "2027-01-01" }]) {
      expect(earlierDelivery(current, [{ ...earlier, ...change }], workspaces, [])).toBeNull();
    }
    const dispute = { contractId: earlier.id, id: "issue", reason: "", createdAt: "", updatedAt: "", status: "Open" as const };
    expect(earlierDelivery(current, [earlier], workspaces, [dispute])).toBeNull();
  });
});

describe("monthly calendar reminder", () => {
  it.each([[2027, 0, 31, "20270228"], [2028, 0, 31, "20280229"], [2026, 11, 13, "20270113"]])(
    "starts next month from %i, month index %i, day %i", (year, month, day, date) => {
      const ics = reorderCalendar("example", "http://localhost:5194", new Date(Number(year), Number(month), Number(day)));
      expect(ics).toContain("DTSTART;VALUE=DATE:" + date);
      expect(ics).toContain("RRULE:FREQ=MONTHLY;BYMONTHDAY=" + day + ",-1;BYSETPOS=1");
      expect(ics).toContain("URL:http://localhost:5194/contracts/example");
      expect(ics).not.toContain("?buy");
      expect(ics).toContain("CLASS:PRIVATE");
      expect(ics.split("\r\n").every(line => line.length <= 75)).toBe(true);
    },
  );
  it("encodes control characters in IDs instead of adding calendar fields", () => {
    const ics = reorderCalendar("id\r\nATTENDEE:someone", "http://localhost:5194");
    expect(ics).not.toContain("\r\nATTENDEE:");
  });
});
