import { MIN_PRICE_CENTS } from "./listingPurchase.js";
import { dollarsInputToCents } from "./money.js";

export const MAX_OFFER_CENTS = 2_147_483_647; // hire_requests.amount_cents is int4.
export const SCOPE_LIMIT = 4000;

/** Use a clean listing URL. Never forward the current query, hash or draft. */
export function requestPath(agentId: string) {
  return "/agents/" + encodeURIComponent(agentId) + "?request=1";
}

export type PrivateRequest = {
  requestId: string;
  agentId: string;
  organization: string;
  title: string;
  scope: string;
  amountCents: number;
};

export function offerCents(input: string) {
  // Don't silently turn a decimal comma or misplaced separator into a larger offer.
  if (!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(input.trim())) return null;
  const amount = dollarsInputToCents(input);
  return amount && amount >= MIN_PRICE_CENTS && amount <= MAX_OFFER_CENTS ? amount : null;
}

export function privateRequestArgs(input: PrivateRequest) {
  return {
    p_request_id: input.requestId,
    p_agent_id: input.agentId,
    p_organization: input.organization.trim(),
    p_title: input.title.trim(),
    p_scope: input.scope.trim(),
    p_amount_cents: input.amountCents,
  };
}
