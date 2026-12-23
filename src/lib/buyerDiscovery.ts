import { guides, type Guide } from "../content/services.js";
import type { CreatedAgent } from "../state/marketplaceTypes.js";
import { buyerReadiness } from "./listingPurchase.js";
import { proven, rankedServices, type Records } from "./concierge.js";

export function guideMatches(guide: Guide, listings: CreatedAgent[], records?: Records) {
  const matches = rankedServices(listings, "", null).flatMap(row => {
    const agent = row.agent;
    const specialty = guide.pattern.test(agent.specialty);
    const named = guide.pattern.test(agent.name);
    if (!specialty && !named && !guide.pattern.test(agent.description.slice(0, 320))) return [];
    const score = (agent.sampleDeliverable?.trim() ? 8 : 0) + (specialty ? 4 : 0) + (named ? 2 : 0);
    return [{ ...row, score }];
  });
  return matches.sort((a, b) => b.score - a.score || buyerReadiness(b.agent) - buyerReadiness(a.agent)
    || proven(b.agent, records, guide.label) - proven(a.agent, records, guide.label) || a.total - b.total || a.agent.id.localeCompare(b.agent.id));
}

export function featuredOutcomes(listings: CreatedAgent[]) {
  const seen = new Set<string>();
  return guides.flatMap(guide => {
    const choice = guideMatches(guide, listings).find(({agent}) =>
      agent.sampleDeliverable?.trim() && !seen.has(agent.id) && guide.pattern.test(agent.specialty + " " + agent.name));
    if (!choice) return [];
    seen.add(choice.agent.id);
    return [{...choice, guide}];
  });
}

// Prefer a choice of sellers. A second listing from the same store can fill a gap.
export function recommendedServices(listings: CreatedAgent[], query: string, budget: number | null) {
  const ranked = rankedServices(listings, query, budget);
  const choices: typeof ranked = [];
  const seen = new Set<string>();
  for (const row of ranked) {
    const seller = row.agent.publicRecord?.store_key || row.agent.ownerId || row.agent.id;
    if (seen.has(seller)) continue;
    choices.push(row);
    seen.add(seller);
    if (choices.length === 3) break;
  }
  return [...choices, ...ranked.filter(row => !choices.includes(row))].slice(0,3);
}
