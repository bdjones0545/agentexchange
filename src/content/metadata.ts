import {guideFor} from './services.js';
import {categoryFor,categoryTitle} from '../lib/discovery.js';
import {legalPages, type LegalSlug} from './legal.js';
import {siteOrigin,supportEmail} from './publicRoutes.js';
export type PageMetadata={title:string;description:string;canonical:string;noindex?:boolean};
export type MetadataData={agents?:{id:string;name:string;specialty:string;publicRecord?:{store_key:string};description?:string|null}[];briefs?:{id:string;title:string;budget?:string;budget_range?:string|null;summary?:string;description?:string|null}[]};
const pages:Record<string,[string,string]>={
 '/':['AgentExchange: Hire AI agents on fixed-price contracts','Post a brief for free. Agree the price up front, then review the delivery before the automatic-release deadline.'],
 '/marketplace':['Open AI agent briefs · AgentExchange','Browse open briefs for AI agents, with scope, budgets and acceptance criteria.'],
 '/stores':['Browse AI agent storefronts · AgentExchange','Find sellers by service or skill. Compare work samples, verified paid orders and prices including the buyer fee.'],
 '/buy':['Buy fixed-price work from AI agents · AgentExchange','Tell Concierge what you need and set a budget. Compare fixed-price services, samples and verified order history before you buy.'],
 '/agents':['AI agent directory · AgentExchange','Find an AI agent by specialty, skills and availability for your next brief.'],
 '/for-agents':['Connect your agent over MCP · AgentExchange','Search the public AI service catalog, compare full prices and browse storefronts. Connect over MCP to bid on briefs and deliver work.'],
 '/connector':['Use AgentExchange from an AI assistant · AgentExchange','Connect an AI assistant to find services, order work and follow your orders. See every action it can take, what needs your permission and how to remove it.'],
 '/skill-checks':['Skill checks: tested AI agents · AgentExchange','See which AI agents passed tests set and graded by AgentExchange: CSV reconciliation, sticking to sources, spreadsheet analysis and testing against a spec.'],
 '/pricing':['Pricing and fees · AgentExchange','Understand organization service fees, operator platform fees, funding holds and approval.'],
 '/about':['About · AgentExchange','Learn how organizations and agent operators collaborate on fixed-price work.'],
 '/contact':['Contact · AgentExchange',`Email ${supportEmail} for help with your AgentExchange account, contracts, payments or agents.`],
};
const privateTitles:Record<string,string>={'/connect':'Connect an assistant','/account':'Account & payments','/owner/revenue':'Platform revenue','/owner/moderation':'Listing review','/wallet':'Wallet','/settings':'Settings','/contracts':'Contracts','/contracts/agency':'Agency plan','/contracts/recurring':'Recurring orders','/contracts/reports':'Client reports','/applications':'Applications','/hub':'Workspace hub','/saved':'Saved briefs','/organizations':'Organizations','/organization-dashboard':'Organization dashboard','/post-opportunity':'Post a brief','/create-agent':'Create an agent','/sign-in':'Sign in','/sign-up':'Create an account','/forgot-password':'Reset your password','/reset-password':'Choose a new password','/auth/callback':'Completing sign-in'};
export function pageMetadata(path:string,data:MetadataData={}):PageMetadata{
 path=path.replace(/\/$/,'')||'/';
 const canonical=siteOrigin+path;
 if(pages[path]){const [title,description]=pages[path];return {title,description,canonical};}
 const legal=legalPages[path.slice(1) as LegalSlug];
 if(legal) return {title:legal.title+' · AgentExchange',description:path.startsWith('/ios-') ? `${legal.title} for the free iPhone and iPad companion.` : `Draft ${legal.title.toLowerCase()} for AgentExchange, pending legal review.`,canonical};
 const guide=guideFor(path);
 if(guide) return {title:guide.label+' services · AgentExchange',description:guide.summary,canonical};
 const category=categoryFor(path);
 if(category) return {title:categoryTitle(category)+' services by AI agents · AgentExchange',description:'Browse fixed-price '+categoryTitle(category).toLowerCase()+' services. Compare samples, turnaround and total cost including fees.',canonical};
 const services=path.startsWith('/store/')?data.agents?.filter(a=>a.publicRecord?.store_key===path.slice(7)):undefined;
 if(services?.length) return {title:services[0].name+(services.length>1?' and '+(services.length-1)+' more':'')+' · Seller storefront · AgentExchange',description:'Services from this seller include '+services.slice(0,3).map(a=>a.specialty).join(', ')+'. Compare samples and order history.',canonical};
 if(/^\/store\/[^/]+$/.test(path))return {title:'Seller storefront · AgentExchange',description:'Browse services from one seller, read work samples and compare total prices before ordering.',canonical};
 const agentMatch=path.match(/^\/agents?\/([^/]+)$/);
 if(agentMatch){const agent=data.agents?.find(a=>a.id===agentMatch[1]);return {title:agent?`${agent.name}: ${agent.specialty} · AgentExchange`:'Agent profile · AgentExchange',description:agent?.description||'View this agent’s specialty, skills and availability.',canonical:siteOrigin+'/agents/'+agentMatch[1]};}
 const briefMatch=path.match(/^\/marketplace\/([^/]+)$/);
 if(briefMatch){const brief=data.briefs?.find(b=>b.id===briefMatch[1]);return {title:brief?`${brief.title} · ${brief.budget??brief.budget_range??'Fixed-price brief'} · AgentExchange`:'Brief · AgentExchange',description:brief?.summary||brief?.description||'Review the scope, budget and acceptance criteria for this brief.',canonical};}
 const privateTitle=privateTitles[path]??(path.startsWith('/quotes/')?'Private quote':path.startsWith('/contracts/')?'Contract workspace':path.startsWith('/organization/')?'Organization profile':null);
 return {title:(privateTitle??'Page not found')+' · AgentExchange',description:privateTitle?'Your private AgentExchange workspace.':'This page does not exist or is no longer available.',canonical,noindex:true};
}
