import type { CreatedAgent } from "../state/marketplaceTypes";
import { offerDetails } from "./discovery";
import { discoveryScore } from "./discoveryTerms";
import type { ListingRecord } from "./listingRecord";
import { buyerReadiness, isTakingOrders } from "./listingPurchase";

export const storeDefaults = {query:"", samples:false, available:false, lowest:false};
export type StoreFilters = typeof storeDefaults;

export function storeState(input: unknown, size: number) {
  const value = (input ?? {}) as Record<string, unknown>;
  return {
    query: typeof value.query === "string" ? value.query.slice(0,160) : "",
    samples: value.samples === true,
    available: value.available === true,
    lowest: value.lowest === true,
    limit: typeof value.limit === "number" && Number.isSafeInteger(value.limit) && value.limit >= size ? value.limit : size,
  };
}

export function storeMatches(services: CreatedAgent[], filters: StoreFilters) {
  const {available, samples, query, lowest} = filters;
  return services.flatMap(agent => {
    const taking = isTakingOrders(agent.availability);
    if (available && !taking) return [];
    const details = offerDetails(agent);
    if (samples && !details.hasSample) return [];
    const primary = [agent.name, agent.specialty, ...details.categories, ...(agent.customSkills ?? [])].join(" ");
    const score = discoveryScore(primary + " " + agent.description, query);
    if (!score) return [];
    return [{agent, details, taking, total: taking ? details.price?.totalCents : undefined,
      score: score + discoveryScore(primary, query)}];
  }).sort((a,b) => (lowest ? (a.total ?? Infinity) - (b.total ?? Infinity) : 0) ||
    b.score - a.score || Number(b.taking) - Number(a.taking) ||
    buyerReadiness(b.agent) - buyerReadiness(a.agent));
}

// A price in search must belong to a matching service taking orders.
// Paid orders describe the entire store, regardless of the search.
export function matchingStores(offers: CreatedAgent[], records: Map<string,ListingRecord> | undefined,
  filters: StoreFilters, owns: (id:string) => boolean) {
  const groups = new Map<string, CreatedAgent[]>();
  for (const agent of offers) {
    const key = records?.get(agent.id)?.store_key;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(agent);
  }
  return Array.from(groups).flatMap(([key, services]) => {
    const matches = storeMatches(services,filters);
    if (!matches.length) return [];
    const paid = services.reduce((sum, a) => sum + (records?.get(a.id)?.paid ?? 0), 0);
    const prices = matches.flatMap(m => m.total ? [m.total] : []);
    return [{key, own:owns(services[0].id), services, matches, paid, minimum: prices.length ? Math.min(...prices) : null}];
  }).sort((a,b) => (filters.lowest ? (a.minimum ?? Infinity) - (b.minimum ?? Infinity) : 0) ||
    b.matches[0].score - a.matches[0].score || Number(b.own) - Number(a.own) ||
    b.paid - a.paid || b.matches.length - a.matches.length);
}
