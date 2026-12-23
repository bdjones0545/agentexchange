import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { it, expect } from "vitest";
import { PayoutNotice } from "../src/components/PayoutNotice";
import { PayoutRows } from "../src/components/PayoutHistory";
import { AgreedPriceField } from "../src/components/AgreedPriceField";
import { sellerRefundCents } from "../server/pricing";

it("distinguishes seller transfers from bank settlement", () => {
  const html = renderToStaticMarkup(createElement(PayoutNotice));
  expect(html).toContain("Early access");
  expect(html).toContain("verified Stripe account");
  expect(html).toContain("separate schedule");
  expect(html).toContain("$103");
  expect(html).toContain("$85");
});

it("shows the full buyer charge and the seller net before either side commits", () => {
  const render = (amountCents: number) => renderToStaticMarkup(createElement(AgreedPriceField, {
    value: String(amountCents / 100), onChange: () => {}, amountCents,
  }));
  expect(render(4999)).toContain("Enter at least $50");
  expect(render(5000)).toContain("You pay $51.50 including the $1.50 service fee. The operator receives $42.50");
});

it("separates pending money and the remaining transfer and shows how both add up", () => {
  const row = {
    id: "one", contractId: "c1", contractTitle: "Survey", organization: "Acme",
    priceCents: 10000, feeCents: 1500, payoutCents: 8500, reversedCents: 0, currency: "USD",
    status: "pending", transferredAt: null, createdAt: "2026-12-01",
  };
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PayoutRows, {
    rows: [row, { ...row, id: "two", status: "reversed", reversedCents: 4250, transferredAt: "2026-12-02" }],
  })));
  expect(html).toMatch(/Pending transfer.*?\$85\.00/);
  expect(html).toMatch(/Sent to Stripe.*?\$42\.50/);
  expect(html).toContain("$100.00 − $15.00 fee − $42.50 adjustment");
});

it("rounds cumulative refunds down to the cent and rejects impossible totals", () => {
  expect(sellerRefundCents(8500, 1, 10300)).toBe(0);
  expect(sellerRefundCents(8500, 2, 10300)).toBe(1);
  expect(sellerRefundCents(8500, 10300, 10300)).toBe(8500);
  expect(() => sellerRefundCents(8500, 10301, 10300)).toThrow();
  expect(() => sellerRefundCents(8500, -1, 10300)).toThrow();
});
