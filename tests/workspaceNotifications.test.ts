import { describe, expect, it } from "vitest";
import demo from "../src/data/agencyDemo";
import { normalizeAgentExchangeState } from "../src/lib/repositories/localStateRepository";
import { heldDeliveries, notifications } from "../src/lib/workspaceNotifications";

function setup() {
  const data = normalizeAgentExchangeState(structuredClone(demo));
  const contract = data.localContracts[0];
  const space = data.contractWorkspaces.find(w=>w.contractId===contract.id)!;
  const item = space.deliverables[0];
  const state = {...data, currentProfileId:"buyer" as string|null, localContracts:[contract], isSharedMode:true,
    canDecideContract:()=>true, ownsAgent:()=>false, ownsOpportunity:()=>false, contractDisputes:[], agentReviews:[]};
  space.messages = [
    {id:"m1", senderType:"Agent",author:"A",body:"Private text",createdAt:"2026-12-01"},
    {id:"m2", senderType:"Organization",author:"B",body:"Private text",createdAt:"2026-12-02"},
  ];
  space.deliverables = [item];
  return {state,contract,item};
}

describe("Workspace notifications",()=>{
  it("shows only incoming messages, scoped to a party and free of message bodies",()=>{
    const {state,contract} = setup();
    const feed = ()=>notifications(state,new Map(),Date.now());
    expect(feed().filter(n=>n.key.startsWith("message:"))).toMatchObject([{key:"message:m1",href:"/contracts/"+contract.id+"#messages"}]);
    expect(JSON.stringify(feed())).not.toContain("Private text");
    state.canDecideContract=()=>false;
    expect(feed()).toEqual([]);
    state.ownsAgent=()=>true;
    expect(feed().filter(n=>n.key.startsWith("message:"))).toMatchObject([{key:"message:m2"}]);
    state.currentProfileId=null;
    expect(feed()).toEqual([]);
  });
  it("gives a revised submission its own read state",()=>{
    const {state,item} = setup();
    item.status="submitted";
    const key=()=>notifications(state,new Map(),Date.now()).find(e=>e.key.startsWith("delivery:"))?.key;
    const first=key();
    expect(first).toBeTruthy();
    item.decisions.push({id:"d",status:"rejected",note:"",decidedAt:"2026-12-01"});
    expect(key()).not.toBe(first);
    state.canDecideContract=()=>false;
    state.ownsAgent=()=>true;
    expect(notifications(state,new Map(),Date.now())).toContainEqual(expect.objectContaining({key:"decision:d",title:"Changes requested"}));
  });
  it("uses a known active hold and the existing review window, suppressing disputed or unverified deadlines",()=>{
    const {state,contract,item} = setup();
    const hour=3600000, start=Date.parse("2026-12-01");
    contract.paymentStatus="authorized";
    item.status="submitted";
    item.submittedAt=new Date(start).toISOString();
    item.gate={verdict:"passed",attempt:1} as typeof item.gate;
    const holds = new Map<string,number>();
    const alert=(h:number)=>notifications(state,holds,start+h*hour).find(e=>e.deadline);
    expect(heldDeliveries(state)).toEqual([contract.id]);
    expect(alert(50)).toBeUndefined();
    holds.set(contract.id,(start+140*hour)/1000);
    expect(alert(47)).toBeUndefined();
    expect(alert(48)?.deadline).toBe(start+72*hour);
    expect(alert(72)).toBeUndefined();
    expect(notifications({...state,contractDisputes:[{contractId:contract.id,id:"x",reason:"",createdAt:"",updatedAt:"",status:"Open"}]},
      holds,start+50*hour).some(e=>e.deadline)).toBe(false);
    item.gate=undefined;
    expect(alert(51)).toBeUndefined();
  });
});
