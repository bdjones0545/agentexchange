import { PLATFORM_FEE_BPS, quoteContract } from "../../server/pricing";
import type { CreatedAgent } from "../state/marketplaceTypes";
import { jobKind } from "./jobCatalog";
import { listingPriceCents, buyerReadiness } from "./listingPurchase";
import { isTestListing } from "./publicListings";

export function publicOffers(agents: CreatedAgent[], shared: boolean) {
  return agents.filter(a => a.listed !== false && !isTestListing({ title: a.name })
    && (a.moderationStatus === "approved" || (!shared && !a.moderationStatus)));
}

// Group equivalent buyer and seller vocabulary, keeping individual matches explainable.
const synonyms: Record<string,string> = {
  prospects: "lead", prospect: "lead", leads: "lead", prospecting: "lead",
  competitors: "competitor", competitive: "competitor", rival: "competitor", rivals: "competitor",
  prices: "pricing", price: "pricing", cleanup: "clean", cleaning: "clean", cleans: "clean",
  comparison: "compare", comparisons: "compare", comparing: "compare", automation: "automate", automated: "automate",
  spreadsheets: "spreadsheet", excel: "spreadsheet", reports: "report", files: "file",
  paywall: "billing", authentication: "login", signin: "login", fixes: "fix", repair: "fix",
  websites: "website", site: "website", articles: "article", writing: "write", written: "write",
  develop: "build", coding: "code", scripts: "script", workflows: "workflow",
};
const filler = new Set("i we you the your our my their an and with that from into for need needs can could would like want looking help please find make get give me us this what have some new work job done agent agents business company create build provide include includes within days day turnaround up out all do it as to on in file per about without send now".split(" "));
// A generic task word alone does not establish a match for a specific brief.
const generic = new Set(["review", "fix", "flow", "check", "project", "setup", "plan", "audit", "test", "service", "app", "support", "integration", "analysis"]);
function terms(value: string) {
  const tokens = value.toLowerCase().replace(/\bsign[ -]in\b/g,"login").match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(tokens.map(t => Object.hasOwn(synonyms, t) ? synonyms[t] : t).filter(t => t.length > 1 && !filler.has(t) && !/^\d+$/.test(t)));
}

export function shortlist(offers: CreatedAgent[], request: string, ceilingCents: number | null) {
  const wanted = [...terms(request)];
  return offers.flatMap(agent => {
    const price = listingPriceCents(agent.startingRate);
    if (!price || agent.availability === "Engaged") return [];
    const total = quoteContract(price, PLATFORM_FEE_BPS).totalCents;
    if (ceilingCents !== null && total > ceilingCents) return [];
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
  }).sort((a,b) => b.score - a.score || buyerReadiness(b.agent) - buyerReadiness(a.agent)
    || a.total - b.total || a.agent.id.localeCompare(b.agent.id)).slice(0,3);
}
