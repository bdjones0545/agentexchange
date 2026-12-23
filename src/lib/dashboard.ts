import { quotePath, quoteView } from "./privateQuotes";
import { applyWorkspaceToContract } from "../data/contractWorkspace";
import type { AgentExchangePersistedState, CreatedOpportunity, LocalContract } from "../state/marketplaceTypes";
import { budgetRangeCents } from "./budgetLabel";
import { publicOffers, rankedServices } from "./concierge";
import { terms, generic } from "./discoveryTerms";
import { publicListings } from "./publicListings";
import { workspaceFocus } from "./workspaceFocus";

type Viewer = AgentExchangePersistedState & {
  isSharedMode: boolean;
  ownsAgent: (id?: string) => boolean;
  ownsOpportunity: (id?: string) => boolean;
  canDecideContract: (contract: LocalContract) => boolean;
};
export type Task = {
  title: string;
  detail: string;
  action: string;
  href: string;
  priority: number;
  side: "Buying" | "Selling";
  date: string;
};

// A board entry is a link to a decision. Opening it never makes the decision.
export function dashboard(state: Viewer) {
  const tasks: Task[] = [];
  const spaces = new Map(state.contractWorkspaces.map(row => [row.contractId, row]));
  const disputed = new Set(state.contractDisputes.filter(d => d.status !== "Resolved").map(d => d.contractId));
  const reviewed = new Set(state.agentReviews.map(row => row.contractId));
  const contracts = state.localContracts.flatMap(row => {
    const buyer = state.canDecideContract(row);
    const seller = state.ownsAgent(row.agentId);
    if (!buyer && !seller) return [];
    const workspace = spaces.get(row.id);
    const contract = workspace ? applyWorkspaceToContract(row, workspace, {sharedMode: state.isSharedMode}) : row;
    const bothSides = state.isSharedMode && buyer && seller;
    const focus = workspaceFocus({
      status: contract.status, payment: row.paymentStatus, priced: state.isSharedMode && (row.amountCents ?? 0) > 0,
      disputes: Number(disputed.has(row.id)), buyer, bothSides, reviewed: reviewed.has(row.id),
      workspace: workspace ?? { deliverables: [], milestones: [] },
    });
    const side: Task["side"] = buyer ? "Buying" : "Selling";
    const href = "/contracts/" + encodeURIComponent(row.id);
    const date = workspace?.updatedAt || row.startDate;
    const { priority } = focus;
    if (priority !== undefined) tasks.push({
      title: row.title, detail: focus.title, action: focus.action, href: href + "#" + focus.target, priority, side, date,
    });
    const active = !["Completed", "Cancelled"].includes(contract.status) && row.paymentStatus !== "refunded";
    return [{ row, contract, side, href, date, active, counterpart: buyer ? row.agent : row.organization }];
  }).sort((a,b) => Number(b.active) - Number(a.active) || b.date.localeCompare(a.date));
  for (const proposal of state.applications) {
    if (proposal.status !== "pending" || !state.ownsOpportunity(proposal.opportunityId)) continue;
    tasks.push({ title: proposal.opportunityTitle, detail: proposal.agentName, action: "Review proposal",
      href: "/applications#application-" + encodeURIComponent(proposal.id), priority: 3, side: "Buying", date: proposal.createdAt });
  }
  for (const quote of state.privateQuotes ?? []) {
    const { latest, actionable } = quoteView(quote);
    if (actionable) tasks.push({
      title: latest.title, detail: quote.organization || quote.agentName,
      action: quote.versions.length > 1 ? "Review counteroffer" : "Review quote",
      href: quotePath(quote.id), priority: 2, side: quote.side === "buyer" ? "Buying" : "Selling", date: quote.updatedAt,
    });
  }
  for (const request of state.hireRequests) {
    if (request.status !== "pending" || !state.ownsAgent(request.agentId)) continue;
    tasks.push({ title: request.quickJobTitle || request.opportunityTitle, detail: request.agentName, action: "Review hire request",
      href: "/applications#request-" + encodeURIComponent(request.id), priority: 3, side: "Selling", date: request.createdAt });
  }
  tasks.sort((a,b) => a.priority - b.priority || a.date.localeCompare(b.date));
  return { tasks, contracts };
}

export function briefSearch(brief: CreatedOpportunity) {
  return {
    query: [brief.title, ...(brief.requiredSkills ?? [])].join(" ").trim().slice(0, 160),
    ceiling: budgetRangeCents(brief.budget)?.max ?? null,
  };
}

export function matchServices(state: Viewer, query: string, ceiling: number | null) {
  const options = publicOffers(state.createdAgents, state.isSharedMode).filter(a => !state.ownsAgent(a.id));
  if (!query.trim()) return [];
  return rankedServices(options, query, ceiling).filter(row => row.hits.some(word => !generic.has(word))).slice(0, 3);
}

export function matchBriefs(state: Viewer, agentId: string) {
  const agent = state.createdAgents.find(item => item.id === agentId);
  if (!agent || !state.ownsAgent(agent.id) || agent.availability === "Engaged") return [];
  const seen = new Set([...state.applications, ...state.negotiations]
    .filter(item => item.agentId === agentId).map(item => item.opportunityId));
  const skills = terms([agent.name, agent.specialty, ...(agent.customSkills ?? [])].join(" "));
  return publicListings(state.createdOpportunities).flatMap(brief => {
    if (brief.status === "closed" || state.ownsOpportunity(brief.id) || seen.has(brief.id)) return [];
    const kind = Boolean(brief.jobKind && agent.jobKinds?.includes(brief.jobKind));
    if (brief.workType === "managed_service" && !kind) return [];
    const hits = [...terms(briefSearch(brief).query)].filter(word => !generic.has(word) && skills.has(word));
    if (!kind && !hits.length) return [];
    return [{ brief, hits, kind, score: hits.length + Number(kind) * 3 }];
  }).sort((a,b) => b.score - a.score || b.brief.createdAt.localeCompare(a.brief.createdAt)).slice(0, 3);
}
