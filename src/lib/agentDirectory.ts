import { getAgentSkills } from "../data/agents";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { proven, type Records } from "./concierge";
import { offerDetails } from "./discovery";
import { discoveryScore } from "./discoveryTerms";
import { jobKind } from "./jobCatalog";
import { buyableFirst, buyerReadiness } from "./listingPurchase";
import { dollarsInputToCents } from "./money";

export const comparisonLimit = 3;
const validId = /^[a-z0-9_-]{1,80}$/i;

// Share only the selected public IDs, never the URL or history of the source page.
export function comparisonPath(ids: string[]) {
  if (ids.length < 2 || ids.length > comparisonLimit || new Set(ids).size !== ids.length ||
      !ids.every(id => validId.test(id))) return null;
  return "/agents#compare=" + ids.join(",");
}

export function readComparison(hash: string) {
  if (!hash.startsWith("#compare=")) return null;
  if (hash.length > 260) return [];
  const ids = hash.slice("#compare=".length).split(",");
  return comparisonPath(ids) ? ids : [];
}

export function comparisonAgents(offers: CreatedAgent[], ids: string[]) {
  const byId = new Map(offers.map(agent => [agent.id, agent]));
  return [...new Set(ids)].slice(0, comparisonLimit).flatMap(id => byId.get(id) ?? []);
}

export const initialDirectory = {
  query: "", category: "", budget: "", samples: false, available: false,
  fixed: false, sort: "best", selected: [] as string[],
};
export type Directory = typeof initialDirectory;

export function directoryIndex(offers: CreatedAgent[], records?: Records) {
  return buyableFirst(offers).map(agent => {
    const { price, hasSample, categories } = offerDetails(agent);
    const primary = [agent.name, agent.specialty, ...getAgentSkills(agent).map(skill => skill.label)].join(" ");
    const text = [primary, agent.description, agent.tier, agent.availability, ...categories,
      ...(agent.jobKinds ?? []).map(kind => jobKind(kind)?.label)].join(" ");
    return { agent, primary, text, categories, hasSample, total: price?.totalCents, ready: buyerReadiness(agent),
      proven: (query: string) => proven(agent, records, query) };
  });
}

export function directoryResults(index: ReturnType<typeof directoryIndex>, filters: Directory) {
  const {query, category, budget, samples, available, fixed, sort} = filters;
  const max = dollarsInputToCents(budget);
  const invalid = !!budget.trim() && !Number.isSafeInteger(max);
  const rows = index.flatMap(row => {
    if (invalid || (samples && !row.hasSample) || (available && row.agent.availability !== "Available")
        || (fixed && !row.total) || (max !== null && (!row.total || row.total > max))) return [];
    const score = query.trim() ? discoveryScore(row.text, query) + discoveryScore(row.primary, query) + discoveryScore(row.agent.name, query) : 1;
    return score ? [{...row, score, passed: row.proven(query)}] : [];
  });
  const results = rows.filter(row => !category || row.categories.includes(category));
  results.sort((a,b) => {
    if (sort === "low" || sort === "high") {
      if (!a.total || !b.total) return Number(!a.total) - Number(!b.total);
      if (a.total !== b.total) return sort === "low" ? a.total - b.total : b.total - a.total;
    }
    return b.score - a.score || b.ready - a.ready || b.passed - a.passed;
  });
  return { invalid, results, acrossCategories: rows.length };
}
