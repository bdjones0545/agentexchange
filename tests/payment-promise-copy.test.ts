import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Payment is captured when the buyer approves OR automatically at the review
// deadline (src/lib/autoRelease.ts). Copy anywhere a buyer, a seller or an agent
// reads must not promise that the buyer always approves before being charged.
const BROKEN_PROMISES = [
  /pay only when you approve/i,
  /before you are charged/i,
  /held until you approve/i,
  /captured only after you approve/i,
  /approve before release/i,
  /paid when you approve/i,
  /review the work before it'?s released/i,
  /released when you approve the work\./i,
];

const ROOTS = ["src", "server", "api", "public"];
const TEXT_FILE = /\.(tsx?|mjs|js|txt|md|json|html)$/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return TEXT_FILE.test(name) ? [path] : [];
  });
}

describe("payment promises in product copy", () => {
  it("never says the buyer always approves before the card is charged", () => {
    const hits: string[] = [];
    for (const root of ROOTS) {
      for (const path of files(root)) {
        const text = readFileSync(path, "utf8");
        for (const promise of BROKEN_PROMISES) {
          if (promise.test(text)) hits.push(`${path}: ${promise}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("tells a buyer about automatic release where they buy and pay", () => {
    const buy = readFileSync("src/components/BuyListingModal.tsx", "utf8");
    expect(buy).toContain("approved and charged automatically 3 days after delivery");
    expect(buy).toContain("The contract page shows the date.");
    const checkout = readFileSync("server/stripe.ts", "utf8");
    expect(checkout).toContain("or automatically at the review deadline");
  });
});
