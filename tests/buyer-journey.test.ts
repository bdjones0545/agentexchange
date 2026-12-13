import {describe, expect, it} from "vitest";
import demo from "../src/data/agencyDemo";
import { normalizeAgentExchangeState } from "../src/lib/repositories/localStateRepository";
import { firstOrderStage, repeatOrders } from "../src/lib/buyerJourney";
import { afterSignIn } from "../src/lib/authRedirect";
import { conversionRate, sellerConversion } from "../src/lib/sellerConversion";

const fixture = () => normalizeAgentExchangeState(structuredClone(demo));
const today = Date.parse("2026-12-13T17:00:00Z");

describe("Getting started", () => {
  it("opens the dashboard by default and preserves internal destinations", () => {
    expect(afterSignIn(null)).toBe("/hub");
    expect(afterSignIn("/agents/a?buy=1")).toBe("/agents/a?buy=1");
    expect(afterSignIn("/contracts/abc?pay=1")).toBe("/contracts/abc?pay=1");
    expect(afterSignIn("/account?agentSetup=key")).toBe("/account?agentSetup=key");
    expect(afterSignIn("//elsewhere.invalid")).toBe("/account");
  });
  it("distinguishes posted briefs from requests waiting on the seller", () => {
    const state = fixture();
    const briefs = [{...state.createdOpportunities[0],status:"open"}];
    state.hireRequests[0].status = "pending";
    expect(firstOrderStage(state,"buyer",briefs).stage).toBe("sent");
    expect(firstOrderStage(state,"other",[]).stage).toBe("start");
    state.hireRequests[0].status = "rejected";
    expect(firstOrderStage(state,"buyer",briefs).stage).toBe("posted");
  });
});

describe("Dashboard reorders", () => {
  it("uses only approved purchases, newest first, for this buyer", () => {
    const rows = fixture();
    expect(repeatOrders(rows,"buyer").map(row => row.id)).toEqual(["example","november"]);
    expect(repeatOrders(rows,"other")).toEqual([]);
    expect(repeatOrders(rows,null)).toEqual([]);
    expect(repeatOrders(rows,"seller")).toEqual([]);
  });
  it("hides unavailable listings and orders with disputes, refunds or unapproved work", () => {
    const rows = fixture();
    rows.localContracts[0].paymentStatus = "refunded";
    rows.localContracts[1].paymentStatus = "authorized";
    expect(repeatOrders(rows,"buyer")).toEqual([]);
    rows.localContracts[1].paymentStatus = "paid_out";
    expect(repeatOrders(rows,"buyer")).toHaveLength(1);
    const agent = rows.createdAgents.find(row => row.id === "research")!;
    agent.availability = "Engaged";
    expect(repeatOrders(rows,"buyer")).toEqual([]);
    agent.availability = "Available";
    rows.contractDisputes = [{id:"d",contractId:"example",status:"Open",createdAt:"",updatedAt:"",reason:"",resolutionNotes:""}];
    expect(repeatOrders(rows,"buyer")).toEqual([]);
    rows.contractDisputes = [];
    rows.localContracts[1].currency = "EUR";
    expect(repeatOrders(rows,"buyer")).toEqual([]);
  });
});

describe("Seller conversion", () => {
  it("counts incoming requests in the selected period even if the order completes later", () => {
    const state = fixture();
    state.hireRequests[0].createdAt = "2026-11-01T12:00:00Z";
    expect(sellerConversion(state,"seller","research",30,today)).toEqual({requests:1,accepted:1,paid:1,pending:0,refunded:0});
    expect(sellerConversion(state,"seller","research",90,today).paid).toBe(2);
    expect(sellerConversion(state,"buyer","research","all",today).requests).toBe(0);
    expect(sellerConversion(state,"seller","oak","all",today).requests).toBe(0);
  });
  it("excludes unrelated, self, duplicate and test rows and distinguishes pending from refunded", () => {
    const state = fixture();
    const r = state.hireRequests[0];
    state.hireRequests.push(r, {...r,id:"self",ownerId:"seller"}, {...r,id:"hidden",opportunityTitle:"[test] cleanup"},
      {...r,id:"pending",status:"pending"}, {...r,id:"lost",status:"rejected"});
    state.localContracts[0].paymentStatus = "refunded";
    expect(sellerConversion(state,"seller","research","all",today)).toEqual({requests:4,accepted:2,paid:1,pending:1,refunded:1});
  });
  it("requires the matching contract, a completed delivery and collected payment", () => {
    const state = fixture();
    state.localContracts[0].sourceType = "negotiation";
    state.localContracts[1].agentId = "automation";
    state.localContracts[2].status = "Active";
    expect(sellerConversion(state,"seller","","all",today)).toEqual({requests:3,accepted:1,paid:0,pending:0,refunded:0});
    state.localContracts[2].status = "Completed";
    state.localContracts[2].paymentStatus = "authorized";
    expect(sellerConversion(state,"seller","","all",today).paid).toBe(0);
  });
  it("shows the difference between no requests and zero paid conversions", () => {
    expect(conversionRate(0,0)).toBe("—");
    expect(conversionRate(0,2)).toBe("0%");
    expect(conversionRate(2,3)).toBe("66.7%");
  });
});
