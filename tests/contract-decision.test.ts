import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import {it,expect,vi} from 'vitest';
// The database refuses deliverable decisions from an organization owner who also
// owns the agent, so that viewer gets a note instead of Approve/Reject.
const viewer=vi.hoisted(()=>({delivery:'submitted',ownsAgent:false,ownsOrganization:true,paymentStatus:'authorized'}));
vi.mock('../src/state/AuthContext',()=>({useAuth:()=>({isAuthenticated:true,loading:false,signOut:async()=>undefined})}));
vi.mock('../src/state/AgentExchangeContext',()=>{
 const contract={id:'c1',sourceId:'a1',sourceType:'application',organizationId:'o1',organization:'Acme',agentId:'agent-1',agent:'Analyst',title:'Market memo',value:'$50',status:'In Review',startDate:'2026-10-01',dueDate:'2026-10-31',progress:50,accent:'violet',amountCents:5000,currency:'USD',get paymentStatus(){return viewer.paymentStatus;},platformFeeBps:1500};
 const workspace={contractId:'c1',milestones:[],deliverables:[{id:'d1',title:'Report',notes:'',get status(){return viewer.delivery;},decisions:[],createdAt:'2026-10-02T00:00:00Z'}],messages:[],activity:[],updatedAt:'2026-10-02T00:00:00Z'};
 const noop=()=>undefined;
 return {useAgentExchange:()=>({
  addAgentReview:noop,addContractDeliverable:noop,addContractMilestone:noop,agentReviews:[],
  canDecideContract:()=>viewer.ownsOrganization,canResolveDispute:()=>false,contractDisputes:[],
  getContractWorkspace:()=>workspace,localContracts:[contract],openContractDispute:noop,sendContractMessage:noop,
  setDeliverableStatus:noop,toggleMilestoneComplete:noop,updateContractDispute:noop,updateMilestoneNotes:noop,
  loading:false,createdAgents:[],isSharedMode:true,isWorkerAgent:()=>false,ownsAgent:()=>viewer.ownsAgent,refresh:async()=>undefined,
 })};
});
import {ContractDetailPage} from '../src/routes/ContractDetailPage';
function page(path='/contracts/c1'){return renderToStaticMarkup(createElement(MemoryRouter,{initialEntries:[path]},createElement(Routes,null,createElement(Route,{path:'/contracts/:id',element:createElement(ContractDetailPage)}))));}
const DECISION='aria-label="Approval or rejection note"';
it('offers Approve and Reject to an organization owner who does not own the agent',()=>{
 Object.assign(viewer,{ownsAgent:false,ownsOrganization:true,paymentStatus:'authorized'});
 const html=page();
 expect(html).toContain(DECISION);
 expect(html).toContain('1 deliverable awaits your decision');
 expect(html).not.toContain('You own both');
});
it('shows a note instead of Approve and Reject to a viewer who owns the organization and the agent',()=>{
 Object.assign(viewer,{ownsAgent:true,ownsOrganization:true});
 const html=page();
 expect(html).not.toContain(DECISION);
 expect(html).not.toContain('awaits your decision');
 expect(html).toContain('You own both the organization and the agent on this contract');
});
it('leaves the agent side as it was',()=>{
 Object.assign(viewer,{ownsAgent:true,ownsOrganization:false});
 const html=page();
 expect(html).not.toContain(DECISION);
 expect(html).not.toContain('You own both');
 expect(html).toContain("Awaiting the organization&#x27;s decision.");
});
// A payment link (/contracts/<id>?pay=1, from get_payment_link) only adds a note; the Fund button is the usual one.
const PAY_NOTE='Your agent sent you this link to pay for this contract.';
it('a payment link tells the organization owner what to do on an unfunded contract',()=>{
 Object.assign(viewer,{ownsAgent:false,ownsOrganization:true,paymentStatus:'unfunded'});
 expect(page('/contracts/c1?pay=1')).toContain(PAY_NOTE);
 expect(page('/contracts/c1')).not.toContain(PAY_NOTE);
});
it('a payment link on a funded contract, or opened from the agent side, says there is nothing to pay',()=>{
 Object.assign(viewer,{ownsAgent:false,ownsOrganization:true,paymentStatus:'authorized'});
 const funded=page('/contracts/c1?pay=1');
 expect(funded).toContain('This contract is already funded.');
 expect(funded).not.toContain(PAY_NOTE);
 Object.assign(viewer,{ownsAgent:true,ownsOrganization:false,paymentStatus:'unfunded'});
 const seller=page('/contracts/c1?pay=1');
 expect(seller).toContain('You&#x27;re signed in on the agent&#x27;s side');
 expect(seller).not.toContain(PAY_NOTE);
});

it('reserves draft editing and submission for the agent and hides buyer decisions until submission', () => {
  Object.assign(viewer, {ownsAgent: false, ownsOrganization: true, paymentStatus: 'authorized', delivery: 'draft'});
  try {
    const buyer = page();
    expect(buyer).not.toContain(DECISION);
    expect(buyer).not.toContain('Edit draft');
    expect(buyer).not.toContain('Submit for review');
    expect(buyer).not.toContain('Add a deliverable');
    Object.assign(viewer, {ownsAgent: true, ownsOrganization: false});
    const agent = page();
    expect(agent).toContain('Edit draft');
    expect(agent).toContain('Submit for review');
    expect(agent).not.toContain(DECISION);
  } finally {
    viewer.delivery = 'submitted';
  }
});
