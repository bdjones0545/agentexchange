import { offerCents, SCOPE_LIMIT } from "./privateRequest.js";

export type Side = "seller" | "buyer";
export type QuoteTerms = { title: string; scope: string; amountCents: number; days: number | null };
export type Version = QuoteTerms & { author: Side; at: string };
export type PrivateQuote = {
  id: string;
  agentId: string;
  agentName: string;
  side: Side;
  recipient: string | null;
  organization: string | null;
  sourceRequest: string | null;
  acceptedRequest: string | null;
  contractId: string | null;
  versions: Version[];
  updatedAt: string;
  expiresAt: string;
  status: "open" | "expired" | "declined" | "withdrawn" | "accepted";
};

export function quotePath(id: string) {
  return "/quotes/" + encodeURIComponent(id);
}

export function quoteView(quote: PrivateQuote, now = Date.now()) {
  const latest = quote.versions[quote.versions.length - 1];
  const status = quote.status === "open" && Date.parse(quote.expiresAt) <= now ? "expired" : quote.status;
  const incoming = latest.author !== quote.side;
  const label = status !== "open" ? status[0].toUpperCase() + status.slice(1)
    : incoming ? "Your turn" : quote.side === "seller" ? "Waiting for buyer" : "Waiting for seller";
  return { latest, status, incoming, label, actionable: incoming && status === "open" };
}

export function changedTerms(prev: QuoteTerms, next: QuoteTerms) {
  return (["title", "scope", "amountCents", "days"] as const).filter(key => prev[key] !== next[key]);
}

export function readTerms(draft: {title: string; scope: string; price: string; days: string}, previous?: QuoteTerms) {
  const title = draft.title.trim(), scope = draft.scope.trim(), amountCents = offerCents(draft.price);
  if (title.length < 4 || title.length > 150) return "Use 4 to 150 characters for the title.";
  if (scope.length < 10 || scope.length > SCOPE_LIMIT) return "Describe the work in 10 to 4,000 characters.";
  if (!amountCents) return "Enter a price of at least $50 with up to two decimal places.";
  const days = Number(draft.days);
  if (!/^\d{1,3}$/.test(draft.days) || days < 1 || days > 365) return "Allow 1 to 365 whole days for delivery.";
  const terms = { title, scope, amountCents, days };
  if (previous && !changedTerms(previous, terms).length) return "Change at least one term before sending a counteroffer.";
  return terms;
}
