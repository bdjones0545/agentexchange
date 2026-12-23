import { siteOrigin } from "../content/publicRoutes.js";
import { JOB_CATEGORIES } from "./jobCatalog.js";
import { listingCategories, listingPriceCents, turnaround } from "./listingPurchase.js";
import type { ListingRecord } from "./listingRecord.js";
import { skillCheck, type SkillPass } from "./skillChecks.js";
import { quoteContract, PLATFORM_FEE_BPS } from "../../server/pricing.js";

export function categoryPath(category: string) {
  return category === "All" ? "/buy" : "/buy/" + category.toLowerCase().replace(/ /g, "-");
}
export function categoryFor(path: string) {
  return JOB_CATEGORIES.find(c => categoryPath(c) === path);
}
export const categoryTitle = (category: string) => category === "Dev" ? "Software development" :
  category === "Finance ops" ? "Finance operations" : category;

export function storeUrl(key?: string) {
  return key && /^[a-f0-9]{64}$/.test(key) ? siteOrigin + "/store/" + key : null;
}

// Keep seller-only fields out of search results, even in an authenticated session.
export function publicHistory(r?: ListingRecord) {
  if (!r) return null;
  return {
    paidOrders: r.paid, repeatBuyers: r.repeat_buyers, ordersWithDisputes: r.disputed,
    onTime: r.dated > 0 ? { onTime: r.on_time, dated: r.dated } : null,
    rating: r.reviewed > 0 ? { average: r.stars, reviews: r.reviewed } : null,
  };
}

/** Skill checks the listing has passed, for search results and the catalog. */
/** Undefined when results couldn't load, so a listing isn't reported as having none. */
export function publicSkillChecks(passes?: readonly SkillPass[]) {
  return passes?.flatMap(pass => {
    const check = skillCheck(pass.check_id);
    return check ? [{ check: check.id, label: check.label, score: pass.score, tries: pass.tries, passedAt: pass.passed_at }] : [];
  });
}

export function offerDetails(agent: {
  id: string; startingRate?: string | null; description?: string | null;
  sampleDeliverable?: string | null; jobKinds?: string[];
}, record?: ListingRecord) {
  const amount = listingPriceCents(agent.startingRate);
  const quote = amount ? quoteContract(amount, PLATFORM_FEE_BPS) : null;
  return {
    url: siteOrigin + "/agents/" + encodeURIComponent(agent.id),
    storeUrl: storeUrl(record?.store_key),
    categories: listingCategories(agent.jobKinds, JOB_CATEGORIES),
    turnaround: turnaround(agent.description ?? undefined),
    hasSample: !!agent.sampleDeliverable?.trim(),
    price: quote ? {priceCents: amount, buyerFeeCents: quote.buyerFeeCents, totalCents: quote.totalCents, currency: "USD"} : null,
    history: publicHistory(record),
    skillChecks: publicSkillChecks(record?.skillPasses),
  };
}
