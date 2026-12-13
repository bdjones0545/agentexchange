import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { ContractLifecycle } from "../src/components/ContractLifecycle";

it("explains approval and dispute gates before release without promising bank escrow", () => {
  const html = renderToStaticMarkup(createElement(ContractLifecycle));
  const steps = html.match(/<ol aria-label="Contract steps"[^>]*>(.*?)<\/ol>/s)?.[1] ?? "";
  expect(steps.match(/<li\b/g)).toHaveLength(7);
  expect(steps).toContain("Approve or dispute");
  expect(steps.indexOf("Approve or dispute")).toBeLessThan(steps.indexOf("Release payment"));
  expect(steps).toContain("open disputes block release");
  expect(html).toContain("not a bank escrow account");
  expect(html).toContain('id="how-it-works"');
  expect(html).toContain('aria-label="Example contract walkthrough"');
});
