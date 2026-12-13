import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClientReport } from "../src/components/ClientReport";
import { pageMetadata } from "../src/content/metadata";
import { clientWorkspaces, defaultBrand, readBrand } from "../src/lib/clientReports";
import { mapContractRow } from "../src/lib/repositories/supabaseStateRepository";
import type { ContractWorkspace } from "../src/state/marketplaceTypes";

const order = mapContractRow({
  id: "one", organization_id: "studio", organization_name: "Studio", title: "Comparison",
  agent_name: "Vendor", amount_cents: 78500, start_date: "2026-12-01", status: "Completed",
});
const approved = {
  id: "delivery", title: "Pricing memo", notes: "Clean copy", status: "approved" as const,
  decisions: [], createdAt: "2026-12-01", approvedAt: "2026-12-04",
};
const workspace: ContractWorkspace = {
  contractId: "one", updatedAt: "2026-12-01", milestones: [], activity: [],
  deliverables: [approved, { ...approved, id: "draft", status: "draft", notes: "private draft" },
    { ...approved, id: "pending", status: "submitted", notes: "unapproved content" }],
  messages: [{ id: "message", author: "Team", createdAt: "", senderType: "Organization", body: "secret thread" }],
};
const allow = () => true;

describe("agency workspace", () => {
  it("requires buyer access and an organization id", () => {
    expect(clientWorkspaces([order], [workspace], [], () => false)).toEqual([]);
    expect(clientWorkspaces([{ ...order, organizationId: "" }], [workspace], [], allow)).toEqual([]);
    expect(pageMetadata("/contracts/reports")).toMatchObject({noindex:true, title:"Client reports · AgentExchange"});
  });
  it("keeps clients with identical names separate, even with duplicate delivery ids", () => {
    const other = { ...order, id: "two", organizationId: "studio2" };
    const otherWorkspace = { ...workspace, contractId: "two", deliverables: [{ ...approved, notes:"other work" }] };
    const clients = clientWorkspaces([order, other], [otherWorkspace, workspace], [], allow);
    expect(clients).toHaveLength(2);
    expect(clients[0].items.map(item => item.text)).toEqual(["Clean copy"]);
    expect(clients[1].items.map(item => item.text)).toEqual(["other work"]);
    expect(clients[1].items[0].key).not.toEqual(clients[0].items[0].key);
    expect(JSON.stringify(clients)).not.toMatch(/thread|Vendor|78500|draft|unapproved/);
  });
  it("excludes title-only deliveries even after approval", () => {
    const empty = { ...workspace, deliverables: [{ ...approved, notes: "   " }] };
    expect(clientWorkspaces([order], [empty], [], allow)[0].items).toEqual([]);
  });
  it("keeps open orders visible without offering incomplete, disputed or refunded work for export", () => {
    const dispute = {id:"issue", contractId:order.id, status:"Open" as const, reason:"", createdAt:"", updatedAt:""};
    const active = clientWorkspaces([{...order, status:"Active"}], [workspace], [], allow);
    expect(active[0].orders).toHaveLength(1);
    expect(active[0].items).toHaveLength(0);
    expect(clientWorkspaces([order], [workspace], [dispute], allow)[0].items).toHaveLength(0);
    expect(clientWorkspaces([{...order, paymentStatus:"refunded"}], [workspace], [], allow)[0].items).toHaveLength(0);
    expect(clientWorkspaces([order], [workspace], [{...dispute,status:"Resolved"}], allow)[0].items).toHaveLength(1);
  });
});

describe("branded report", () => {
  it("ignores invalid colors, remote logos, SVG and broken settings", () => {
    expect(readBrand("bad JSON")).toEqual(defaultBrand);
    expect(readBrand('{"logo":"https://outside.example/logo.png","color":"url(x)"}')).toEqual(defaultBrand);
    expect(readBrand('{"logo":"data:image/svg+xml;base64,AAAA"}').logo).toBe("");
    expect(readBrand('{"name":"An agency","color":"#114488","notes":"private"}')).toEqual({name:"An agency",color:"#114488",logo:""});
  });
  it("renders approved markdown as a document, escapes markup and excludes editor controls", () => {
    const client = clientWorkspaces([order], [workspace], [], allow)[0];
    const html = renderToStaticMarkup(createElement(ClientReport, {
      brand: { ...defaultBrand, name:"Agency & Co" }, title:"December report", client:client.name,
      intro:"<script>no</script>", date:"Dec 5, 2026", items:[{ ...client.items[0],
        text:"**Results**\n\n| Name | Cost |\n| --- | --- |\n|A|25|\n\n[unsafe](javascript:bad) <img src=x>"}],
    }));
    expect(html).toContain("Agency &amp; Co");
    expect(html).toContain("<table");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).not.toMatch(/<script|javascript:|<input|<button|secret thread|\/contracts\//);
  });
});
