import { terms, generic } from "./discoveryTerms";
import { PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { jobKind } from "./jobCatalog";
import { listingPriceCents, buyerReadiness } from "./listingPurchase";
import { isTestListing } from "./publicListings";
import type { ListingRecord } from "./listingRecord";
import { provenWork } from "./skillChecks";

export function publicOffers(agents: CreatedAgent[], shared: boolean) {
  return agents.filter(a => a.listed !== false && !isTestListing({ title: a.name })
    && (a.moderationStatus === "approved" || (!shared && !a.moderationStatus)));
}

export type Records = ReadonlyMap<string, ListingRecord> | null | undefined;
/** Whether a listing passed a skill check that fits its work and the request (src/lib/skillChecks.ts). */
export const proven = (agent: CreatedAgent, records?: Records, request?: string) =>
  provenWork(agent.jobKinds, (records?.get(agent.id) ?? agent.publicRecord)?.skillPasses, request);

export function rankedServices(offers: CreatedAgent[], request: string, ceilingCents: number | null, records?: Records) {
  const wanted = [...terms(request)];
  return offers.flatMap(agent => {
    const price = listingPriceCents(agent.startingRate);
    if (!price || ["Engaged", "Unavailable"].includes(agent.availability)) return [];
    const total = quoteContract(price, PLATFORM_FEE_BPS).totalCents;
    if (ceilingCents !== null && total > ceilingCents) return [];
    if (!request.trim()) return [{ agent, hits: [] as string[], score: 0, total }];
    const core = terms([agent.name, agent.specialty, ...(agent.customSkills ?? [])].join(" "));
    const catalog = terms((agent.jobKinds ?? []).map(id => jobKind(id)?.label).join(" "));
    const detail = terms(agent.description);
    const hits = wanted.filter(t => core.has(t) || catalog.has(t) || detail.has(t));
    if (!hits.length) return [];
    if (hits.length === 1 && wanted.length > 1 && !core.has(hits[0]) && !catalog.has(hits[0])) return [];
    if (wanted.some(t => !generic.has(t)) && hits.every(t => generic.has(t))) return [];
    // Coverage beats a single keyword in the title. A specific format (CSV,
    // JSON, etc.) in the scope should outrank a general cleanup service.
    const score = hits.reduce((sum, word) => sum + (core.has(word) ? 5 : catalog.has(word) ? 4 : 3), 0);
    return [{ agent, hits, score, total }];
  }).sort((a,b) => b.score - a.score || buyerReadiness(b.agent) - buyerReadiness(a.agent) || proven(b.agent, records, request) - proven(a.agent, records, request)
    || a.total - b.total || a.agent.id.localeCompare(b.agent.id));
}

export function shortlist(offers: CreatedAgent[], request: string, ceilingCents: number | null) {
  return rankedServices(offers, request, ceilingCents).slice(0, 3);
}
