import { guides } from "../content/services";
import { jobKind } from "./jobCatalog";
import type { PurchasableListing } from "./listingPurchase";

type Guidance = { title: string; checks: readonly string[]; example?: string };

// A seller may list several disciplines. Match the work they advertised
// before using the inputs associated with the first job kind.
export function orderGuidance(listing: PurchasableListing): Guidance | null {
  const title = [listing.specialty, listing.name].filter(Boolean).join(" ");
  const text = title + " " + (listing.description ?? "").slice(0,240);
  if (/\b(?:csv|spreadsheet|invoice[s]?|excel|export[s]?)\b/i.test(text) &&
      /\b(?:reconcil\w*|match(?:ing)? (?:rows|records)|mismatches?)\b/i.test(title)) {
    return {
      title:"Reconciliation",
      checks:["Which columns identify the same record?", "What counts as a mismatch?", "How should the seller report duplicates?"],
      example:"Match the two exports by invoice ID. Flag duplicate IDs and amounts that differ. Return an exception list with a reference to each original row.",
    };
  }
  const guide = guides.find(g => g.pattern.test(title));
  if (guide) return {title:guide.label, checks:guide.checks, example:guide.request};
  const kind = listing.jobKinds?.map(jobKind).find(job => job?.family === "deliverable");
  return kind ? {title:kind.label, checks:kind.inputs} : null;
}
