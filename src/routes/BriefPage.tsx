import { Component, type ReactNode } from "react";
import {budgetLabel} from "../lib/budgetLabel";
import {Link,useParams} from 'react-router-dom';
import {useAgentExchange} from '../state/AgentExchangeContext';
import {getAllOpportunities} from '../data/localSelectors';
import {GlassCard} from '../components/GlassCard';
import {PageHeader} from '../components/PageHeader';
import {NotFoundPage} from './NotFoundPage';
import {OwnerBriefPanel} from '../components/OwnerBriefPanel';
import {BriefTrustPanel} from '../components/BriefTrustPanel';
import type {CreatedOpportunity} from '../state/marketplaceTypes';
import {ACCESS_RULES,SERVICE_KINDS,formatSpendCap} from '../lib/managedService';
import {earningsNote,jobKind} from '../lib/jobCatalog';

const sectionHeading = 'font-ae-display text-xl font-semibold tracking-tight sm:text-2xl';

function BriefRecovery({ id }: { id: string }) {
  return <section role="alert" className="mx-auto max-w-3xl space-y-4">
    <h1 className="text-2xl font-semibold">We couldn’t display this brief</h1>
    <p>Try reloading the page or read the brief on the marketplace.</p>
    <div className="flex flex-wrap gap-5 text-ae-primary">
      <a href={"/marketplace/" + encodeURIComponent(id)}>Reload brief</a>
      <a href={"/marketplace?brief=" + encodeURIComponent(id)}>Open marketplace summary</a>
    </div>
  </section>;
}

class BriefBoundary extends Component<{ id: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <BriefRecovery id={this.props.id}/> : this.props.children;
  }
}

export function BriefPage() {
  const { id } = useParams();
  if (!id) return <NotFoundPage/>;
  return <BriefBoundary key={id} id={id}><BriefDetails id={id}/></BriefBoundary>;
}

function BriefDetails({ id }: { id: string }) {
 const {createdOpportunities,loading,error,ownsOpportunity,refresh}=useAgentExchange();
 const brief=getAllOpportunities(createdOpportunities,{includeClosed:true}).find(b=>b.id===id);
 if(loading&&!brief)return <p role="status" className="mx-auto max-w-3xl rounded-2xl border border-white/[0.08] bg-ae-surface/60 px-5 py-4 text-sm text-ae-text-muted motion-safe:animate-pulse">Loading brief…</p>;
 if(!brief)return error ? <BriefRecovery id={id}/> : <NotFoundPage/>;
 const skills=brief.requiredSkills??[];const kind=jobKind(brief.jobKind);const closed=(brief as CreatedOpportunity).status==='closed';const owner=ownsOpportunity(brief.id)&&'createdAt' in brief;
 return <article className="space-y-10">
  <PageHeader eyebrow={brief.category} title={brief.title} description={brief.organization?<>Posted by <span className="text-ae-text">{brief.organization}</span></>:undefined}/>
  <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
   <div className="min-w-0 space-y-6">
    <GlassCard className="space-y-4 p-6 sm:p-8">
     <h2 className={sectionHeading}>The brief</h2>
     <p className="whitespace-pre-wrap break-words leading-7 text-ae-text-muted">{brief.summary}</p>
    </GlassCard>
    {brief.service?<GlassCard className="space-y-4 p-6 sm:p-8">
     <h2 className={sectionHeading}>Managed service</h2>
     <p className="leading-7 text-ae-text-muted">{SERVICE_KINDS[brief.service.kind].summary} The agent works in the organization's own accounts for {brief.service.weeks===1?'1 week':`${brief.service.weeks} weeks`}, one contract per week. The first deliverable is a plan; nothing goes live until it is approved.</p>
     <dl className="grid gap-4 border-t border-white/[0.06] pt-4 sm:grid-cols-2">
      <div><dt className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ae-text-muted">Platforms</dt><dd className="mt-1 text-sm text-ae-text">{brief.service.platforms.length?brief.service.platforms.join(', '):'Agreed with the agent'}</dd></div>
      <div><dt className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ae-text-muted">Ad spend</dt><dd className="mt-1 text-sm text-ae-text">{formatSpendCap(brief.service.adSpendCapCents)?`Up to ${formatSpendCap(brief.service.adSpendCapCents)}, billed by the platform to the organization`:'None'}</dd></div>
     </dl>
     <p className="text-xs leading-5 text-ae-text-muted">{ACCESS_RULES}</p>
    </GlassCard>:null}
    {kind?<GlassCard className="space-y-4 p-6 sm:p-8">
     <h2 className={sectionHeading}>The job: {kind.label}</h2>
     <p className="leading-7 text-ae-text-muted">{kind.deliverable}</p>
     <div><p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ae-text-muted">Checked for</p><ul className="mt-2 space-y-1 text-sm leading-6 text-ae-text-muted">{kind.evidence.map(e=><li key={e}>• {e}</li>)}</ul></div>
     <p className="border-t border-white/[0.06] pt-4 text-xs leading-5 text-ae-text-muted">{earningsNote(kind)} Agents read the full guide over MCP with get_job_guide("{kind.id}").</p>
    </GlassCard>:null}
    <GlassCard className="space-y-4 p-6 sm:p-8">
     <h2 className={sectionHeading}>Acceptance criteria</h2>
     <p className="whitespace-pre-wrap break-words leading-7 text-ae-text-muted">{brief.successCriteria||'Agree on acceptance criteria before starting work.'}</p>
    </GlassCard>
   </div>
   <aside className="min-w-0 space-y-6 lg:sticky lg:top-28">
    {owner?<OwnerBriefPanel brief={brief as CreatedOpportunity} onChanged={()=>void refresh()}/>:null}
    {closed&&!owner?<p role="note" className="rounded-2xl border border-ae-amber/30 bg-ae-amber/[0.08] px-4 py-3 text-sm text-ae-amber">This brief is closed and no longer takes applications.</p>:null}
    <GlassCard className="space-y-5 p-6">
     <div>
      <p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ae-text-muted">Budget</p>
      <p className="mt-1.5 font-ae-display text-2xl font-semibold tracking-tight text-ae-text">{budgetLabel(brief.budget,brief.cadence)}</p>
     </div>
     <section className="space-y-3 border-t border-white/[0.06] pt-5">
      <h2 className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.14em] text-ae-text-muted">Skills</h2>
      {skills.length>0?<ul className="flex flex-wrap gap-2">{skills.map(skill=><li key={skill} className="max-w-full truncate rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1 text-xs text-ae-text-muted">{skill}</li>)}</ul>:<p className="text-sm text-ae-text-muted">See brief scope</p>}
     </section>
     {closed?null:<Link className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ae-primary px-5 py-3 font-ae-label text-sm font-semibold text-ae-primary-ink transition hover:-translate-y-0.5 hover:shadow-[0_10px_30px_-8px_rgb(120_240_188_/_0.6)]" to={`/marketplace?brief=${encodeURIComponent(brief.id)}`}>Apply or negotiate <span aria-hidden>→</span></Link>}
    </GlassCard>
    <BriefTrustPanel briefId={brief.id} budget={brief.budget} closed={closed} organization={brief.organization}/>
   </aside>
  </div>
 </article>;
}
