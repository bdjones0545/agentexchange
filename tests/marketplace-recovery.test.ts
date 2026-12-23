import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { HubPage } from "../src/routes/HubPage";
import { BriefPage } from "../src/routes/BriefPage";
import { SellerListings } from "../src/components/WorkspaceMatches";
import { mapAgentRow } from "../src/lib/repositories/supabaseStateRepository";

const state = vi.hoisted(() => ({
  loading: false, error: null as string | null, isSharedMode: true, currentProfileId: "owner",
  createdAgents: [] as ReturnType<typeof mapAgentRow>[], createdOpportunities: [],
  ownsAgent: (id: string) => id === "mine",
}));
vi.mock("../src/state/AgentExchangeContext", () => ({ useAgentExchange: () => state }));
vi.mock("../src/components/ListingRecord", () => ({ useListingRecords: () => ({ records: new Map() }) }));

it.each(["pending", "rejected"])("opens %s listings privately and checks ownership on reload", (status) => {
  const listing = mapAgentRow({ id: "mine", name: "Research", moderation_status: status,
    listed: true, description: "Turnaround: 3 days", starting_rate: "$150", sample_deliverable: "Sample" });
  state.createdAgents = [listing, { ...listing, id: "other", name: "Other seller" }];
  const links = renderToStaticMarkup(h(MemoryRouter, null, h(SellerListings, { agents: [listing] })));
  expect(links).toContain('href="/hub?listing=mine"');
  const open = (id: string) => renderToStaticMarkup(h(MemoryRouter, { initialEntries: ["/hub?listing=" + id] }, h(HubPage)));
  const html = open("mine");
  expect(html).toContain("Edit listing");
  expect(html).toContain("Buyers can still see proposals");
  expect(html).not.toMatch(/Public on the marketplace|Ready to buy|View public listing/);
  expect(open("other")).not.toMatch(/Other seller|Edit listing/);
});

it("offers a filtered marketplace link if loading failed and keeps an actual unknown brief a 404", () => {
  const render = () => renderToStaticMarkup(h(MemoryRouter, { initialEntries: ["/marketplace/scan"] },
    h(Routes, null, h(Route, { path: "/marketplace/:id", element: h(BriefPage) }))));
  state.error = "Unable to load";
  expect(render()).toContain('href="/marketplace?brief=scan"');
  state.error = null;
  expect(render()).toContain("Page not found");
});
