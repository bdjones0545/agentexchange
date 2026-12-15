import { describe, expect, it } from "vitest";
import { quoteView, changedTerms, readTerms, type PrivateQuote } from "../src/lib/privateQuotes";
import { notifications } from "../src/lib/workspaceNotifications";
import { dashboard } from "../src/lib/dashboard";
import { emptyAgentExchangeState } from "../src/lib/repositories/localStateRepository";
import { analyticsBeforeSend } from "../src/lib/siteAnalytics";

const draft = { title: "Supplier verification", scope: "Review 200 files.", price: "875.25", days: "5" };
const terms = { title: draft.title, scope: draft.scope, amountCents: 87525, days: 5 };
const now = Date.now();
const at = new Date(now).toISOString();
function setup() {
  const quote: PrivateQuote = {
    id: "offer", agentId: "listing", agentName: "Scout", organization: null, recipient: null, side: "buyer",
    sourceRequest: null, acceptedRequest: null, contractId: null, status: "open",
    versions: [{ ...terms, author: "seller", at }], updatedAt: at, expiresAt: new Date(now + 86400000).toISOString(),
  };
  const state = { ...emptyAgentExchangeState, privateQuotes: [quote], isSharedMode: true,
    currentProfileId: "buyer", ownsAgent: () => false, ownsOpportunity: () => false, canDecideContract: () => false };
  return { quote, state, feed: () => notifications(state, new Map(), now) };
}

describe("Private quotes", () => {
  it("checks the exact price and whole calendar days before submitting", () => {
    expect(readTerms(draft)).toEqual(terms);
    for (const days of ["0", "-2", "366", "2.5", "1e2", ""]) {
      expect(typeof readTerms({ ...draft, days })).toBe("string");
    }
    expect(typeof readTerms({ ...draft, price: "49.99" })).toBe("string");
    expect(typeof readTerms({ ...draft, scope: " " + draft.scope }, terms)).toBe("string");
    expect(changedTerms(terms, {...terms, amountCents: 87524, days: 6})).toEqual(["amountCents", "days"]);
    expect(changedTerms(terms, {...terms, scope: "Revised scope"})).toEqual(["scope"]);
  });
  it("only prompts the next participant, with distinct alerts for every revision", () => {
    const { quote, state, feed } = setup();
    expect(dashboard(state).tasks).toMatchObject([{action: "Review quote", href: "/quotes/offer"}]);
    expect(feed()).toMatchObject([{key: "quote:offer:1:open"}]);
    expect(JSON.stringify(feed())).not.toContain(draft.scope);
    quote.versions.push({ ...terms, author: "buyer", days: 7, at });
    expect(feed()).toEqual([]);
    expect(dashboard(state).tasks).toEqual([]);
    quote.side = "seller";
    expect(feed()).toMatchObject([{key: "quote:offer:2:open", title: "New counteroffer"}]);
    expect(dashboard(state).tasks).toMatchObject([{action: "Review counteroffer", side: "Selling"}]);
    quote.status = "accepted";
    expect(dashboard(state).tasks).toEqual([]);
    quote.side = "buyer";
    expect(feed()).toMatchObject([{title: "Quote accepted"}]);
  });
  it("expires at the deadline even before the next refresh and preserves terminal states", () => {
    const { quote, state, feed } = setup();
    quote.expiresAt = at;
    expect(quoteView(quote,now)).toMatchObject({status: "expired", actionable: false});
    expect(feed()).toEqual([]);
    expect(dashboard(state).tasks).toEqual([]);
    quote.status = "withdrawn";
    expect(feed()).toMatchObject([{title: "Quote withdrawn"}]);
  });
  it("keeps quote links and request IDs out of analytics", () => {
    expect(analyticsBeforeSend({url: "https://example.test/quotes/unique-id"})).toBeNull();
    expect(analyticsBeforeSend({url: "https://example.test/quotes/new?request=private"})).toBeNull();
  });
});
