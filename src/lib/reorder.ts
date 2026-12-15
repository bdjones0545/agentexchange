import type { ContractDispute, ContractWorkspace, CreatedAgent, CreatedOpportunity, HireRequest, LocalContract } from "../state/marketplaceTypes";
import { listingPriceCents, previousPurchaseNote } from "./listingPurchase";

type ReorderContext = {
  contract: LocalContract;
  buyerId: string | null;
  agents: CreatedAgent[];
  requests: HireRequest[];
  briefs: CreatedOpportunity[];
  hasDispute: boolean;
};

// Only reuse instructions from the authenticated buyer's original listing purchase.
// A public brief, another contract with a similar name or a weekly renewal is not a purchase.
function previousOrder({ contract, buyerId, agents, requests, briefs, hasDispute }: ReorderContext) {
  if (!buyerId || contract.status !== "Completed" || contract.sourceType !== "hire-request" ||
      (contract.currency && contract.currency !== "USD") || contract.serviceTerms || hasDispute || contract.paymentStatus === "refunded" ||
      !contract.agentId || !contract.sourceId || !contract.organizationId) return null;

  const listing = agents.find(agent => agent.id === contract.agentId);
  if (!listing || ["Engaged","Unavailable"].includes(listing.availability) || listing.listed === false || listing.ownerId === buyerId ||
      (listing.moderationStatus && listing.moderationStatus !== "approved")) return null;
  const request = requests.find(item => item.id === contract.sourceId);
  if (!request?.opportunityId || request.agentId !== listing.id || request.ownerId !== buyerId ||
      request.status !== "accepted") return null;
  const brief = briefs.find(item => item.id === request.opportunityId);
  if (!brief || brief.ownerId !== buyerId || brief.organizationId !== contract.organizationId ||
      brief.status !== "closed" || brief.workType === "managed_service") return null;

  if (brief.privateAgentId && brief.privateAgentId!==listing.id) return null;
  return { listing, brief, contract };
}

export function customReorder(context:ReorderContext) {
  const prior=previousOrder(context);
  if (!prior) return null;
  const {listing,brief,contract}=prior;
  if (brief.privateAgentId!==listing.id || !brief.title.startsWith("Custom: ") ||
      !contract.amountCents || !["captured","paid_out"].includes(contract.paymentStatus ?? "") ||
      listing.moderationStatus!=="approved" || !listing.ownerId) return null;
  return {listing,organization:contract.organization,scope:brief.summary,title:brief.title.slice(8),amount:contract.amountCents};
}

export function reorderOffer(context:ReorderContext) {
  const prior=previousOrder(context);
  if (!prior) return null;
  const {listing,brief,contract}=prior;
  const price=listingPriceCents(listing.startingRate);
  if (!price || brief.title.startsWith("Custom: ")) return null;
  const note = previousPurchaseNote(brief.summary);
  if (note === null) return null;
  return { listing, price, organization: contract.organization, note };
}

/** Match by client, agent and job kind. Same names across accounts are common. */
export function earlierDelivery(
  current: LocalContract,
  contracts: LocalContract[],
  workspaces: ContractWorkspace[],
  disputes: ContractDispute[],
) {
  if (!current.agentId || !current.organizationId || current.status !== "Completed") return null;
  const approved = new Map(workspaces.map(workspace => [
    workspace.contractId, workspace.deliverables.filter(item => item.status === "approved"),
  ]));
  const currentItems = approved.get(current.id);
  if (!currentItems?.length) return null;
  const blocked = new Set(disputes.filter(item => item.status !== "Resolved").map(item => item.contractId));
  const currentDate = Date.parse(current.startDate);
  const previous = contracts.filter(item =>
    item.id !== current.id && item.agentId === current.agentId && item.organizationId === current.organizationId &&
    item.status === "Completed" && item.sourceType === "hire-request" && !item.serviceTerms &&
    item.paymentStatus !== "refunded" && item.jobKind === current.jobKind && !blocked.has(item.id) &&
    Date.parse(item.startDate) < currentDate && approved.get(item.id)?.length,
  ).sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate))[0];
  if (!previous) return null;
  return [
    { contract: previous, items: approved.get(previous.id)! },
    { contract: current, items: currentItems },
  ];
}
