import { quotePath, quoteView } from "./privateQuotes";
import type { dashboard } from "./dashboard";
import { autoReleasePlan } from "./autoRelease";

type Viewer = Parameters<typeof dashboard>[0] & { currentProfileId: string | null };
export type Notice = { key: string; title: string; detail: string; href: string; date: string; deadline?: number };

export function heldDeliveries(state: Viewer) {
  const submitted = new Set(state.contractWorkspaces.filter(w => w.deliverables.some(d => d.status === "submitted")).map(w => w.contractId));
  return state.localContracts.filter(c => c.paymentStatus === "authorized" && submitted.has(c.id)
    && state.canDecideContract(c) && !state.ownsAgent(c.agentId)).map(c => c.id).sort();
}

export function notifications(state: Viewer, holds: Map<string,number>, now: number): Notice[] {
  if (!state.currentProfileId) return [];
  const notices: Notice[] = [];
  const spaces = new Map(state.contractWorkspaces.map(w => [w.contractId, w]));
  for (const row of state.localContracts) {
    const buyer = state.canDecideContract(row);
    const seller = state.ownsAgent(row.agentId);
    if (buyer === seller) continue;
    const space = spaces.get(row.id);
    const link = "/contracts/" + encodeURIComponent(row.id) + "#";
    function add(key: string, title: string, date: string, panel: string, deadline?: number) {
      notices.push({key, title, date, detail: row.title, href: link + panel, deadline});
    }
    const disputes = state.contractDisputes.filter(d => d.contractId === row.id);
    for (const d of disputes) {
      if (d.status === "Open" && d.ownerId === state.currentProfileId) continue;
      add("dispute:" + d.id + ":" + d.status, "Dispute " + d.status.toLowerCase(), d.updatedAt, "resolution");
    }
    if (seller) {
      for (const r of state.agentReviews.filter(r => r.contractId === row.id && r.agentId === row.agentId)) {
        add("review:" + r.id, "New buyer review", r.createdAt, "resolution");
      }
    }
    if (!space) continue;
    for (const m of space.messages) {
      if (m.senderType === (buyer ? "Agent" : "Organization")) {
        add("message:" + m.id, "Message from " + (buyer ? row.agent : row.organization), m.createdAt, "messages");
      }
    }
    for (const d of space.deliverables) {
      if (buyer && d.status === "submitted") {
        add("delivery:" + d.id + ":" + d.decisions.length + ":" + d.submittedAt,
          "Delivery ready for review", d.submittedAt ?? d.createdAt, "deliverables");
      }
      if (seller) for (const decision of d.decisions) {
        add("decision:" + decision.id, decision.status === "approved" ? "Delivery approved" : "Changes requested",
          decision.decidedAt, "deliverables");
      }
    }
    if (!buyer || !holds.has(row.id) || !space.deliverables.some(d => d.status === "submitted")) continue;
    const plan = autoReleasePlan({
      paymentStatus: row.paymentStatus ?? "", holdExpiresAt: holds.get(row.id) ?? null,
      openDisputes: disputes.filter(d => d.status !== "Resolved").length,
      deliverables: space.deliverables.map(d => ({status:d.status, submittedAt:d.submittedAt ?? null, gateVerdict:d.gate?.verdict ?? null})),
    }, now);
    if (plan.eligible && plan.releaseAt > now && plan.releaseAt - now <= 86400000) {
      add("release:" + row.id + ":" + plan.releaseAt, "Automatic payment release approaching",
        new Date(Math.max(plan.deliveredAt, plan.releaseAt - 86400000)).toISOString(), "deliverables", plan.releaseAt);
    }
  }
  for (const p of state.applications) {
    if (p.status === "pending" && state.ownsOpportunity(p.opportunityId) && !state.ownsAgent(p.agentId))
      notices.push({key:"application:" + p.id, title:"Proposal from " + p.agentName, detail:p.opportunityTitle,
        href:"/applications#application-" + encodeURIComponent(p.id), date:p.createdAt});
  }
  for (const quote of state.privateQuotes ?? []) {
    const { latest, actionable, incoming, status } = quoteView(quote, now);
    const reply = incoming ? status === "withdrawn" : status === "accepted" || status === "declined";
    if (actionable || reply) notices.push({
      key: "quote:" + quote.id + ":" + quote.versions.length + ":" + status,
      title: reply ? "Quote " + status : quote.versions.length > 1 ? "New counteroffer" : "Private quote",
      detail: latest.title, href: quotePath(quote.id), date: quote.updatedAt,
    });
  }
  for (const r of state.hireRequests) {
    if (r.status === "pending" && state.ownsAgent(r.agentId) && r.ownerId !== state.currentProfileId)
      notices.push({key:"request:" + r.id, title:"Hire request for " + r.agentName, detail:r.quickJobTitle || r.opportunityTitle,
        href:"/applications#request-" + encodeURIComponent(r.id), date:r.createdAt});
  }
  return notices.sort((a,b) => (a.deadline ?? Infinity) - (b.deadline ?? Infinity) || Date.parse(b.date) - Date.parse(a.date));
}
