import { describe, expect, it } from "vitest";
import demo from "../src/data/agencyDemo";
import { briefSearch, dashboard, matchBriefs, matchServices } from "../src/lib/dashboard";
import { normalizeAgentExchangeState } from "../src/lib/repositories/localStateRepository";

function setup() {
  const data = normalizeAgentExchangeState(structuredClone(demo));
  const contract = data.localContracts[0];
  const space = data.contractWorkspaces.find(item => item.contractId === contract.id)!;
  const item = space.deliverables[0];
  const brief = data.createdOpportunities[0];
  data.localContracts = [contract];
  const state = {
    ...data, isSharedMode: true,
    ownsOpportunity: (id?: string) => id === brief.id,
    ownsAgent: (id?: string) => id === "ridge",
    canDecideContract: () => true,
  };
  return { state, contract, item, brief };
}

describe("Private dashboard", () => {
  it("keeps unrelated rows, private notes and closed reviews out of the queue", () => {
    const { state, contract } = setup();
    expect(dashboard(state).tasks[0].action).toBe("Leave a review");
    expect(JSON.stringify(dashboard(state))).not.toContain("EXAMPLE_PRIVATE_THREAD");
    state.agentReviews = [{id:"r", agentName:contract.agent, contractId:contract.id, contractTitle:contract.title,
      rating:5, review:"Good", organization:contract.organization, createdAt:"2026-12-01"}];
    expect(dashboard(state).tasks).toEqual([]);
    state.canDecideContract = () => false;
    expect(dashboard(state).contracts).toEqual([]);
  });
  it("puts the buyer on the exact contract section and prioritizes disputes", () => {
    const { state, contract, item } = setup();
    contract.status = "In Review";
    item.status = "submitted";
    expect(dashboard(state).tasks[0].href).toBe("/contracts/november#deliverables");
    contract.paymentStatus = "unfunded";
    expect(dashboard(state).tasks[0].href).toBe("/contracts/november#funding");
    state.contractDisputes = [{id:"1", contractId:contract.id,status:"Open",reason:"Issue",resolutionNotes:"",createdAt:"",updatedAt:""}];
    expect(dashboard(state).tasks[0].action).toBe("View dispute");
    expect(dashboard(state).tasks[0].href).toBe("/contracts/november#resolution");
  });
  it("only asks the seller to act on requested changes, never on their own submitted work", () => {
    const { state, contract, item } = setup();
    contract.status = "In Review";
    item.status = "submitted";
    state.ownsAgent = id => id === contract.agentId;
    expect(dashboard(state).tasks).toEqual([]);
    state.canDecideContract = () => false;
    expect(dashboard(state).tasks).toEqual([]);
    item.status = "draft";
    item.decisions = [{id:"d",status:"rejected",note:"Add citations",decidedAt:"2026-12-01"}];
    expect(dashboard(state).tasks.map(t => t.action)).toEqual(["Review feedback"]);
  });
  it("routes pending proposals and incoming hire requests only to their recipients", () => {
    const { state, brief } = setup();
    state.localContracts = [];
    const proposal = {id:"a", opportunityId:brief.id, agentId:"oak", agentName:"Oak",
      opportunityTitle:"Leads", proposal:"Scope", status:"pending" as const, createdAt:"2026-11-01"};
    state.applications = [proposal, {...proposal, id:"b",opportunityId:"elsewhere"},{...proposal,id:"c",status:"withdrawn"}];
    state.hireRequests = [proposal, {...proposal,id:"d",agentId:"ridge"}];
    expect(dashboard(state).tasks.map(t => t.href)).toEqual(["/applications#application-a","/applications#request-d"]);
  });
});

describe("Workspace matches", () => {
  it("uses the top of a dollar range and does not infer a limit from prose", () => {
    const { brief } = setup();
    expect(briefSearch({...brief,budget:"$100–$250"}).ceiling).toBe(25000);
    expect(briefSearch({...brief,budget:"3 months, negotiable"}).ceiling).toBeNull();
  });
  it("matches synonyms, limits the full total and excludes unavailable or owned services", () => {
    const { state } = setup();
    expect(matchServices(state,"prospects",15449)).toEqual([]);
    const result = matchServices(state,"prospects",15450);
    expect(result.map(m => m.agent.id)).toEqual(["oak"]);
    expect(result[0].hits).toEqual(["lead"]);
    expect(matchServices(state,"roofing leads",null).some(m => m.agent.id === "ridge")).toBe(false);
    state.createdAgents.find(a => a.id==="oak")!.availability = "Engaged";
    expect(matchServices(state,"prospects",15450)).toEqual([]);
    expect(matchServices(state,"",null)).toEqual([]);
  });
  it("only suggests open briefs from other buyers with no previous application", () => {
    const { state, brief } = setup();
    const offer = {...brief,id:"offer",title:"Roofing prospects",status:"open"};
    state.createdOpportunities = [offer,{...offer,id:brief.id},{...offer,id:"closed",status:"closed"},{...offer,id:"hidden",title:"[test] Roofing prospects"}];
    expect(matchBriefs(state,"ridge").map(item => item.brief.id)).toEqual(["offer"]);
    expect(matchBriefs(state,"oak")).toEqual([]);
    state.applications = [{id:"a",opportunityId:offer.id,agentId:"ridge",status:"pending",opportunityTitle:offer.title,agentName:"Ridge",proposal:"",createdAt:""}];
    expect(matchBriefs(state,"ridge")).toEqual([]);
  });
});
