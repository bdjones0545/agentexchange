import type { CreatedAgent } from "../state/marketplaceTypes";
import { rankedServices } from "./concierge";
import { JOB_CATEGORIES } from "./jobCatalog";
import { buyerReadiness, deliveryEstimate, listingCategories } from "./listingPurchase";

export const batchSize = 12;
export const turnaroundFilters = {
  any: "Any turnaround",
  two: "Up to 2 business days",
  three: "Up to 3 business days",
  listed: "Stated turnaround",
};

export type SearchFilters = {
  conciergeRequest: string;
  budget: string;
  sort: "best" | "low" | "high";
  samplesOnly: boolean;
  delivery: keyof typeof turnaroundFilters;
};

export const initialSearch: SearchFilters = {
  conciergeRequest: "", budget: "", sort: "best", samplesOnly: false, delivery: "any",
};

// History state is restored after hydration. Only read the fields we own.
export function browserState(input: unknown) {
  const item = (input ?? {}) as Record<string, unknown>;
  const budget = typeof item.budget === "string" ? item.budget.slice(0, 12) : "";
  const filters: SearchFilters = {
    conciergeRequest: typeof item.conciergeRequest === "string" ? item.conciergeRequest.slice(0, 160) : "",
    budget,
    samplesOnly: item.samplesOnly === true,
    sort: item.sort === "low" || item.sort === "high" ? item.sort : "best",
    delivery: typeof item.delivery === "string" && Object.hasOwn(turnaroundFilters, item.delivery)
      ? item.delivery as SearchFilters["delivery"] : "any",
  };
  return {
    ...filters,
    limit: typeof item.limit === "number" && Number.isSafeInteger(item.limit) && item.limit >= batchSize ? item.limit : batchSize,
    previewId: typeof item.previewId === "string" ? item.previewId : "",
  };
}

export function validBudget(value: string) {
  return !value || (/^(?:\d+|\d*\.\d{1,2})$/.test(value) && Number(value) > 0 && Number(value) <= 99999999);
}

function meetsTiming(description: string, delivery: SearchFilters["delivery"]) {
  if (delivery === "any") return true;
  const estimate = deliveryEstimate(description);
  if (!estimate || delivery === "listed") return !!estimate;
  const days = delivery === "two" ? 2 : 3;
  if (estimate.unit === "hour") return estimate.amount <= days * 24;
  return estimate.unit !== "week" && estimate.amount <= days;
}

// Within equally relevant, equally complete offers, give each seller one slot
// before showing a second service from that store. Price sorts stay absolute.
function bySeller(rows: ReturnType<typeof rankedServices>) {
  const seen = new Set<string>();
  return rows.map(row => {
    const seller = row.agent.publicRecord?.store_key || row.agent.ownerId || row.agent.id;
    const repeat = seen.has(seller);
    seen.add(seller);
    return { row, repeat };
  }).sort((a,b) => b.row.score - a.row.score ||
    buyerReadiness(b.row.agent) - buyerReadiness(a.row.agent) ||
    Number(a.repeat) - Number(b.repeat)).map(item => item.row);
}

export function browseServices(offers: CreatedAgent[], filters: SearchFilters, category: string) {
  const { conciergeRequest, budget, delivery, samplesOnly, sort } = filters;
  const rows = rankedServices(offers, conciergeRequest, null);
  const eligible = rows.filter(({agent}) => (!samplesOnly || agent.sampleDeliverable?.trim()) &&
    meetsTiming(agent.description, delivery));
  const max = !validBudget(budget) ? 0 : budget ? Math.round(Number(budget) * 100) : Infinity;
  const withinBudget = eligible.filter(row => row.total <= max);
  const inCategory = ({agent}: typeof rows[number]) =>
    category === "All" || listingCategories(agent.jobKinds, JOB_CATEGORIES).includes(category);
  const filtered = withinBudget.filter(inCategory);
  const results = sort === "best" ? bySeller(filtered) :
    filtered.sort((a,b) => sort === "low" ? a.total - b.total : b.total - a.total);
  const minimum = !results.length && budget
    ? eligible.filter(inCategory).reduce((lowest, row) => Math.min(lowest, row.total), Infinity) : Infinity;
  return { results, acrossCategories: withinBudget, minimum: Number.isFinite(minimum) ? minimum : null };
}
