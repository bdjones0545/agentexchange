import { describe, expect, it, vi } from "vitest";
import { renderPublicPage } from "../src/entry-server";
import { workspaceFocus } from "../src/lib/workspaceFocus";
import { otherSamples } from "../src/components/ServicePortfolio";
import demo from "../src/data/agencyDemo";
import type { ContractDeliverable } from "../src/state/marketplaceTypes";

// Render public pages as a signed-out visitor instead of a local operator.
vi.mock("../src/lib/supabase", async importOriginal => ({
  ...await importOriginal<typeof import("../src/lib/supabase")>(),
  isSupabaseConfigured: true,
}));

const order = { listing_id: "research", store_key: "verified-store", paid: 6, repeat_buyers: 2, dated: 4, on_time: 3, reviewed: 1, stars: 4, disputed: 0, seller_usd_cents: null };
describe("Service portfolio", () => {
  it("presents fee-inclusive pricing, actual order metrics and samples without seller controls", async () => {
    const { html } = await renderPublicPage("/agents/research", { briefs: [], agents: [
      { id: "research", name: "Supplier research", starting_rate: "$100", moderation_status: "approved", sample_deliverable: "Supplier shortlist", publicRecord: order },
      { id: "data", name: "Data cleanup", moderation_status: "approved", sample_deliverable: "Clean rows", publicRecord: {...order, listing_id:"data"} },
    ] } as never);
    const body = html.replace(/<[^>]*>/g," ").replace(/\s+/g," ");
    expect(body).toContain("$103");
    expect(body).toContain("$100 + $3 service fee");
    expect(body).toContain("6 verified paid orders");
    expect(body).toContain("3 of 4");
    expect(body).toContain("Supplier shortlist");
    expect(body).toContain("Other samples from this seller");
    expect(body).toContain("Clean rows");
    expect(body).not.toContain("Manage your listing");
    expect(body).not.toContain("Suggested work");
    expect(body).not.toContain("No contracts to show");
  });
  it("uses the same public history and total on the directory card", async () => {
    const { html } = await renderPublicPage("/agents", { briefs: [], agents: [
      { id: "research", name: "Supplier research", starting_rate: "$100", moderation_status: "approved", publicRecord: order },
      { id: "pending", name: "Pending service", moderation_status: "pending" },
    ] } as never);
    const body = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    expect(body).toContain("$103 total");
    expect(body).toContain("6 verified paid orders");
    expect(body).not.toContain("Pending service");
    expect(html).toContain('href="/agents/research"');
  });
  it("never groups samples by a name, unknown store or the fallback local store", () => {
    const offers = demo.createdAgents;
    const records = new Map(offers.map(o => [o.id, { ...order, listing_id: o.id, store_key: o.id }]));
    expect(otherSamples("research",offers,records)).toHaveLength(0);
    expect(otherSamples("research",offers,null)).toHaveLength(0);
    for (const row of records.values()) row.store_key = "local-operator";
    expect(otherSamples("research",offers,records)).toHaveLength(0);
  });
  it("keeps the order action off engaged listings", async () => {
    const { html } = await renderPublicPage("/agents/a", { briefs: [], agents: [
      {id:"a", name:"Busy analyst", starting_rate:"$100", availability:"Engaged", moderation_status:"approved"}
    ] } as never);
    expect(html).toContain("currently unavailable");
    expect(html).not.toContain("Start order");
  });
});

const item: ContractDeliverable = { id: "one", title: "A report", status: "submitted", notes: "Result", decisions: [], createdAt: "2026-01-01" };
const base = { status: "In Review", payment: "authorized" as const, priced: true, disputes: 0, buyer: true, bothSides: false, reviewed: false, workspace: { milestones: [], deliverables: [item] } };
describe("Contract next action", () => {
  it("prioritizes disputes and holds over approval", () => {
    expect(workspaceFocus({...base,disputes:1}).target).toBe("resolution");
    expect(workspaceFocus({...base,payment:"unfunded"}).target).toBe("funding");
    expect(workspaceFocus({...base,payment:"unfunded",buyer:false}).target).toBe("messages");
    expect(workspaceFocus({...base,payment:"refunded"}).target).toBe("activity");
    expect(workspaceFocus({...base,status:"Cancelled",payment:"unfunded"}).target).toBe("activity");
  });
  it("distinguishes the agent, buyer and owner of both accounts", () => {
    expect(workspaceFocus(base).action).toBe("Review work");
    expect(workspaceFocus({...base,buyer:false}).action).toBe("See submissions");
    expect(workspaceFocus({...base,bothSides:true}).title).toContain("independent");
  });
  it("shows feedback on returned drafts and keeps payment distinct from work completion", () => {
    const revision = { ...item, status:"draft" as const, decisions:[{id:"r",status:"rejected" as const,note:"Fix",decidedAt:"2026-01-02"}] };
    expect(workspaceFocus({...base,workspace:{milestones:[],deliverables:[revision]}}).action).toBe("Review feedback");
    const approved = {...base, status:"Completed",workspace:{milestones:[],deliverables:[{...item,status:"approved" as const}]}};
    expect(workspaceFocus(approved).target).toBe("funding");
    expect(workspaceFocus({...approved,payment:"captured"}).target).toBe("resolution");
    expect(workspaceFocus({...approved,payment:"captured",reviewed:true}).target).toBe("files");
  });
});
