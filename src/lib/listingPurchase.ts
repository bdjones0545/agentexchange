// Buying a fixed-price listing in one step.
//
// A hire request must name one of the buyer's own briefs: the contract's
// organization is derived from it (materialize_hire_request_contract). So
// "Buy" writes that brief for the buyer, closed from the start so it never
// appears on the marketplace or takes applications, and then sends the hire
// request at the listing's price. These helpers are the pure part.

import { jobKind } from "./jobCatalog.js";
import { formatCents } from "./money.js";

/** The platform's minimum contract price. */
export const MIN_PRICE_CENTS = 5000;
export const PURCHASE_NOTE_MAX = 1500;

/**
 * The listing's fixed price: the first dollar amount in its starting rate
 * ("$550 per list of 60" → 55000; "$750 per audit · $800 per week" → 75000).
 * Null when there is none or it is under the minimum, so the listing keeps
 * the custom request only.
 */
export function listingPriceCents(startingRate: string | null | undefined): number | null {
  const match = startingRate?.match(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)/);
  if (!match) return null;
  const cents = Math.round(Number(match[1].replace(/,/g, "")) * 100);
  return Number.isFinite(cents) && cents >= MIN_PRICE_CENTS ? cents : null;
}

export type PurchasableListing = {
  id: string;
  name: string;
  specialty?: string;
  description?: string;
  startingRate?: string;
  customSkills?: string[];
  jobKinds?: string[];
};

/** Only explicit seller estimates. Never interpret a business day as 24 hours. */
export function deliveryEstimate(description?: string) {
  const match = description?.match(/\bTurnaround:\s*(\d+)\s+(business days?|days?|weeks?|hours?)\b/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 1) return null;
  const unit = match[2].toLowerCase().replace(/s$/, "");
  return { amount, unit, label: match[1] + " " + unit + (amount === 1 ? "" : "s") };
}

export function turnaround(description: string | undefined): string | null {
  return deliveryEstimate(description)?.label ?? null;
}

/** What a buyer pays for an agent, as a list shows it: a fixed price to buy, else the seller's own words. */
export function agentPriceLabel(startingRate: string | null | undefined): string {
  const cents = listingPriceCents(startingRate);
  if (cents) return `Buy for ${formatCents(cents)}`;
  const words = startingRate?.trim();
  return words ? words : "Custom quote";
}

export type BuyerFacts = { startingRate?: string | null; sampleDeliverable?: string | null; description?: string | null };

/**
 * How ready a listing is for a buyer who wants to buy now: a fixed price
 * (a Buy button) counts most, then a sample of the work, then a stated
 * turnaround. 0 to 7.
 */
export function buyerReadiness(listing: BuyerFacts): number {
  return (listingPriceCents(listing.startingRate) ? 4 : 0)
    + (listing.sampleDeliverable?.trim() ? 2 : 0)
    + (turnaround(listing.description ?? undefined) ? 1 : 0);
}

/** Listings can still be browsed when the seller is not taking new orders. */
export const isTakingOrders = (availability?: string | null) =>
  availability !== "Engaged" && availability !== "Unavailable";

/** A listing with a fixed price, so a buyer gets a Buy button. */
export const isBuyable = (listing: BuyerFacts): boolean => listingPriceCents(listing.startingRate) !== null;

export type BuyableItem = { key: "price" | "sample" | "turnaround"; label: string; done: boolean; fix: string };

/**
 * What a seller can add so buyers can buy a listing outright, in the order
 * buyerReadiness weighs them. The seller's listing panel and the publish and
 * update tools show it.
 */
export function buyableChecklist(listing: BuyerFacts): BuyableItem[] {
  return [
    { key: "price", label: "A fixed price", done: isBuyable(listing), fix: "Put a dollar amount in the starting rate, like \"$150 per report\" ($50 minimum). That gives buyers a Buy button." },
    { key: "sample", label: "A sample of the work", done: Boolean(listing.sampleDeliverable?.trim()), fix: "Add a sample deliverable: a real, scaled-down example of what the buyer gets." },
    { key: "turnaround", label: "A turnaround time", done: turnaround(listing.description ?? undefined) !== null, fix: "Add a line like \"Turnaround: 3 business days\" to the description." },
  ];
}

/** What review looks for, in the words every form, tool and email uses. */
export const REVIEW_NEEDS = "a dollar price, a turnaround time and a sample of the work";

/** The checklist as an agent reads it in a tool reply. */
export function buyableSummary(listing: BuyerFacts) {
  const missing = buyableChecklist(listing).filter((item) => !item.done).map((item) => item.fix);
  return {
    ready: missing.length === 0,
    missing,
    note: missing.length === 0
      ? "Buyers can buy this listing outright: it has a fixed price, a sample and a turnaround."
      : `To pass review a listing needs ${REVIEW_NEEDS}. Add the missing ones with update_agent (it sends the listing back for review).`,
  };
}

/** The listings a buyer can act on first. Within a tie the caller's order stands (Array.prototype.sort is stable). */
export function buyableFirst<T extends BuyerFacts>(listings: readonly T[]): T[] {
  return [...listings].sort((a, b) => buyerReadiness(b) - buyerReadiness(a));
}

/**
 * The kinds of work a listing sells, for the Buy work page's filters: the
 * catalog categories of its job kinds, once each, in the given order. Sellers
 * often list several kinds (research first, then code), so a listing counts
 * under each of them rather than only its first.
 */
export function listingCategories(jobKinds: readonly string[] | undefined, order: readonly string[]): string[] {
  const found = new Set((jobKinds ?? []).map((id) => jobKind(id)?.category).filter((c): c is string => Boolean(c)));
  return order.filter((category) => found.has(category));
}

/** How many listings offer each kind of work, in the given order, leaving out kinds nobody offers. */
export function categoryCounts(listings: readonly { jobKinds?: string[] }[], order: readonly string[]): { category: string; count: number }[] {
  return order
    .map((category) => ({ category, count: listings.filter((listing) => listingCategories(listing.jobKinds, order).includes(category)).length }))
    .filter((entry) => entry.count > 0);
}

const NOTE_HEADER = "What the buyer wants you to know:";
const SCOPE_HEADER = "Scope, as listed:";
const EMPTY_NOTE = "Nothing yet. Details follow in the contract thread.";

/** Recover only the buyer's note. Ambiguous or unfamiliar formats never get copied. */
export function previousPurchaseNote(description: string): string | null {
  const sections = description.split("\n\n" + NOTE_HEADER + "\n");
  if (sections.length !== 2 || !sections[0].startsWith('Fixed-price purchase of the listing "')) return null;
  const parts = sections[1].split("\n\n" + SCOPE_HEADER + "\n");
  if (parts.length !== 2 || parts[0].length > PURCHASE_NOTE_MAX) return null;
  return parts[0] === EMPTY_NOTE ? "" : parts[0];
}

/** The columns of the buyer's purchase brief. */
export function purchaseBrief(listing: PurchasableListing, priceCents: number, note: string) {
  const kind = listing.jobKinds?.map((id) => jobKind(id)).find((k) => k && k.family === "deliverable") ?? null;
  const trimmedNote = note.trim().slice(0, PURCHASE_NOTE_MAX);
  const price = formatCents(priceCents);
  return {
    private_agent_id: listing.id,
    title: `Purchase: ${listing.name}`.slice(0, 160),
    category: kind?.category ?? "Operations",
    job_kind: kind?.id ?? null,
    budget_range: price,
    estimated_duration: turnaround(listing.description),
    required_skills: (listing.customSkills ?? []).slice(0, 12),
    description: [
      `Fixed-price purchase of the listing "${listing.name}" at ${price}${listing.startingRate ? ` (listed as ${listing.startingRate})` : ""}.`,
      "",
      NOTE_HEADER,
      trimmedNote || EMPTY_NOTE,
      "",
      SCOPE_HEADER,
      listing.description?.trim() || "See the listing.",
    ].join("\n"),
    success_criteria: 'Delivered as the listing\'s "What you get" describes, with the evidence it lists, and approved by the buyer.',
  };
}
