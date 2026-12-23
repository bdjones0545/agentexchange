import type { AgentExchangePersistedState } from "../state/marketplaceTypes";
import { isTestListing } from "./publicListings";

function excluded(title?: string) {
  return isTestListing({ title }) || /\b(smoke|demo)\b/i.test(title ?? "");
}

type Rows = Pick<AgentExchangePersistedState, "createdAgents" | "createdOpportunities" | "hireRequests" | "localContracts">;
export type Period = 30 | 90 | "all";

// Follow each incoming request through its own contract. The period applies to
// the request date, including when the resulting order finishes later.
export function sellerConversion(data: Rows, owner: string, listing: string, period: Period, now: number) {
  const agents = new Set(data.createdAgents.filter(a => owner && a.ownerId === owner &&
    (!listing || a.id === listing) && !excluded(a.name)).map(a => a.id));
  const testBriefs = new Set(data.createdOpportunities.filter(row => isTestListing(row) || excluded(row.title)).map(b => b.id));
  const contracts = new Map(data.localContracts.filter(c => c.sourceType === "hire-request" && c.sourceId)
    .map(c => [c.sourceId, c]));
  const start = period === "all" ? -Infinity : now - period * 86400000;
  let requests = 0, accepted = 0, paid = 0, pending = 0, refunded = 0;
  const seen = new Set<string>();
  for (const request of data.hireRequests) {
    if (request.status === "countered") continue;
    const created = Date.parse(request.createdAt);
    if (!agents.has(request.agentId) || request.ownerId === owner || !request.id || seen.has(request.id) ||
      !Number.isFinite(created) || created < start || created > now ||
      testBriefs.has(request.opportunityId ?? "") || excluded(request.opportunityTitle) ||
      excluded(request.quickJobTitle)) continue;
    const contract = contracts.get(request.id);
    if (contract && excluded(contract.title)) continue;
    seen.add(request.id);
    requests++;
    if (request.status === "pending") pending++;
    if (request.status !== "accepted" || !contract || contract.agentId !== request.agentId) continue;
    accepted++;
    if (contract.paymentStatus === "refunded") refunded++;
    if (contract.status === "Completed" && (contract.paymentStatus === "captured" || contract.paymentStatus === "paid_out")) paid++;
  }
  return { requests, accepted, paid, pending, refunded };
}

export function conversionRate(count: number, total: number) {
  return total ? (count / total).toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 }) : "—";
}
