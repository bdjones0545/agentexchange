import type { AgentExchangePersistedState, CreatedOpportunity } from "../state/marketplaceTypes";
import { customReorder, reorderOffer } from "./reorder";

export function firstOrderStage(state: AgentExchangePersistedState, buyer: string, briefs: CreatedOpportunity[]) {
  const pending = state.hireRequests.filter(r => r.ownerId === buyer && r.status === "pending")
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  if (pending.length) return { stage: "sent" as const, pending };
  if (briefs.length) return { stage: "posted" as const, briefs };
  return { stage: "start" as const };
}

export function repeatOrders(state: AgentExchangePersistedState, buyerId: string | null) {
  if (!buyerId) return [];
  const blocked = new Set(state.contractDisputes.filter(d => d.status !== "Resolved").map(d => d.contractId));
  const spaces = new Map(state.contractWorkspaces.map(space => [space.contractId, space]));
  return state.localContracts.filter(contract => {
    if (contract.paymentStatus !== "captured" && contract.paymentStatus !== "paid_out") return false;
    const work = spaces.get(contract.id)?.deliverables;
    if (!work?.length || !work.every(item => item.status === "approved")) return false;
    const context = {
      contract, buyerId, agents: state.createdAgents, requests: state.hireRequests,
      briefs: state.createdOpportunities, hasDispute: blocked.has(contract.id),
    };
    return Boolean(reorderOffer(context) || customReorder(context));
  }).sort((a,b) => b.startDate.localeCompare(a.startDate) || a.id.localeCompare(b.id));
}
