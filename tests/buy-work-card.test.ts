import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { BuyWorkCard } from "../src/components/BuyWorkCard";
import { mapAgentRow } from "../src/lib/repositories/supabaseStateRepository";

function card(fields: Record<string, unknown>, owned = false) {
  const agent = mapAgentRow({
    id: "abc", name: "Analyst", specialty: "Pricing comparisons", starting_rate: "$75",
    description: "Compare three plans. Turnaround: 3 business days", ...fields,
  });
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(BuyWorkCard, { agent, owned })));
}

it("shows the seller's sample as plain text with the full price and a direct order link", () => {
  const html = card({ sample_deliverable: "<b>Plan A</b>" });
  expect(html).toContain("&lt;b&gt;Plan A&lt;/b&gt;");
  expect(html).not.toContain("<b>Plan A</b>");
  expect(html).toContain("3 business days turnaround");
  expect(html).toContain("$77.25 total");
  expect(html).toContain("$75 + $2.25 service fee");
  expect(html).toContain('href="/agents/abc?buy=1"');
});

it("keeps unsampled listings accessible and never offers to sell an owner their own work", () => {
  const html = card({ sample_deliverable: "   " }, true);
  expect(html).not.toContain("<dialog");
  expect(html).toContain('href="/agents/abc"');
  expect(html).not.toContain("?buy=1");
  expect(card({ starting_rate: "Custom" })).toBe("");
});
