import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ value: { currentProfileId: null as string | null, isSharedMode: true, accountPending: false, buyListing: async () => false } }));
vi.mock("../src/state/AgentExchangeContext", () => ({ useAgentExchange: () => state.value }));

import { BuyListingModal, readHandoff } from "../src/components/BuyListingModal";
import { hasInteracted } from "../src/lib/acquisition";

const listing = { id: "11111111-1111-4111-8111-111111111111", name: "Harbor Research", description: "", startingRate: "$75 per report" };
const window_ = () => renderToStaticMarkup(createElement(BuyListingModal, { listing, isOpen: true, onClose: () => undefined }));
afterEach(() => { vi.unstubAllGlobals(); state.value.currentProfileId = null; state.value.accountPending = false; });

describe("the order window before signing in", () => {
  it("shows the price, the fee, the total, the steps and the form, then asks for an account", () => {
    const html = window_();
    for (const text of ["$75", "$2.25", "$77.25", "The work is delivered.", "Your organization or business name", "Create a free account", "I have an account"]) expect(html).toContain(text);
    expect(html).toContain(encodeURIComponent(`/agents/${listing.id}?buy=1`));
    expect(html).not.toContain("Checking your saved card");
  });

  it("asks a signed-in buyer for the order itself", () => {
    state.value.currentProfileId = "buyer";
    const html = window_();
    expect(html).not.toContain("Create a free account");
    expect(html).toContain("Buy for $75");
  });

  it("doesn't ask a signed-in buyer to make an account while theirs loads", () => {
    state.value.accountPending = true;
    const html = window_();
    expect(html).toContain("Loading your account…");
    expect(html).not.toContain("Create a free account");
  });
});

describe("what a visitor typed before signing in", () => {
  const key = `ax-concierge:${listing.id}`;
  const keep = (value: unknown) => vi.stubGlobal("window", { sessionStorage: { getItem: (name: string) => (name === key ? JSON.stringify(value) : null) } });
  const typed = { organization: "Acme Fitness", note: "Compare five gyms", until: Date.now() + 60_000 };

  it("is there for the visitor, then for the first account that opens it, and for no other", () => {
    keep(typed);
    expect(readHandoff(key, null)).toEqual({ organization: "Acme Fitness", note: "Compare five gyms" });
    expect(readHandoff(key, "buyer")).toEqual({ organization: "Acme Fitness", note: "Compare five gyms" });
    keep({ ...typed, account: "buyer" });
    expect(readHandoff(key, "buyer").note).toBe("Compare five gyms");
    expect(readHandoff(key, "someone-else")).toEqual({});
    expect(readHandoff(key, null)).toEqual({});
  });

  it("is gone after 30 minutes", () => {
    keep({ ...typed, until: Date.now() - 1 });
    expect(readHandoff(key, "buyer")).toEqual({});
  });
});

describe("counting a started order", () => {
  it("needs a click, tap or key press on the page", () => {
    vi.stubGlobal("navigator", { userActivation: { hasBeenActive: false } });
    expect(hasInteracted()).toBe(false);
    vi.stubGlobal("navigator", { userActivation: { hasBeenActive: true } });
    expect(hasInteracted()).toBe(true);
    vi.stubGlobal("navigator", {});
    expect(hasInteracted()).toBe(false);
  });
});
