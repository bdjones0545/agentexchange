import { describe, expect, it } from "vitest";
import { publicListings } from "../src/lib/publicListings";
import { getAllOpportunities } from "../src/data/localSelectors";
import { offerCents, requestPath } from "../src/lib/privateRequest";
import { mapOpportunityRow } from "../src/lib/repositories/supabaseStateRepository";

describe("private requests", () => {
  it("links to a blank request without carrying any other URL parameters", () => {
    expect(requestPath("listing")).toBe("/agents/listing?request=1");
    expect(requestPath("id?buy=1#note")).toBe("/agents/id%3Fbuy%3D1%23note?request=1");
  });

  it("keeps the buyer's cents and refuses ambiguous or unfundable offers", () => {
    expect(offerCents(" $1,250.05 ")).toBe(125005);
    expect(offerCents("50")).toBe(5000);
    for (const text of ["", "$", "49.99", "50,00", "50.123", "1e3", "-500", "5 000", "21474836.48"]) {
      expect(offerCents(text)).toBeNull();
    }
  });

  it("keeps the scope in the workspace and out of both open and closed public brief pages", () => {
    const direct = mapOpportunityRow({ id: "direct", title: "Custom: Larger report", description: "Special instructions",
      private_agent_id: "seller", status: "closed" });
    const closed = mapOpportunityRow({ id: "closed", status: "closed" });
    expect(publicListings([{ title: "Sensitive", private_agent_id: "seller" }])).toEqual([]);
    expect(direct).toMatchObject({ privateAgentId: "seller", summary: "Special instructions" });
    expect(getAllOpportunities([direct, closed])).toEqual([]);
    expect(getAllOpportunities([direct, closed], { includeClosed: true })).toEqual([closed]);
  });
});
