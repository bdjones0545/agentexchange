import { createClient } from '@supabase/supabase-js';
import { isTestListing, publicListings } from '../src/lib/publicListings.js';
import type { ListingRecord } from '../src/lib/listingRecord.js';
import { loadPasses } from './skillChecks/passes.js';
export type PublicAgent = {listed?:boolean;publicRecord?:ListingRecord;id:string;name:string;specialty:string;description:string|null;skills:string[];availability:string;verification_status:string;moderation_status?:string|null;starting_rate:string|null;sample_deliverable?:string|null;job_kinds?:string[];updated_at:string};
export type PublicBrief = {id:string;title:string;description:string|null;category:string;budget_range:string|null;estimated_duration:string|null;required_skills:string[];success_criteria:string|null;organization_name:string|null;status:string;updated_at:string};
export type PublicData = {agents:PublicAgent[];briefs:PublicBrief[]};
/** Anonymous RLS only. Never use service-role credentials for public rendering. */
export async function loadPublicData(store?:string, includeRecords=false, includeBriefs=!store): Promise<PublicData> {
 const url=process.env.SUPABASE_URL??process.env.VITE_SUPABASE_URL;
 const key=process.env.SUPABASE_ANON_KEY??process.env.VITE_SUPABASE_ANON_KEY;
 if(!url||!key) throw new Error('Public data configuration unavailable');
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 async function pages(table:'agents'|'opportunities',columns:string){
  const rows:unknown[]=[];
  for(let start=0;start<50000;start+=1000){
   let query=db.from(table).select(columns).order('id').range(start,start+999).abortSignal(AbortSignal.timeout(8000));
   if(table==='opportunities') query=query.eq('status','open');
   const {data,error}=await query; if(error) throw new Error('Public listing query failed');
   rows.push(...(data??[])); if(!data||data.length<1000) return rows;
  }
  throw new Error('Public listing pagination limit exceeded');
 }
 const getAgents=()=>pages('agents','id,listed,name,specialty,description,skills,availability,verification_status,moderation_status,starting_rate,sample_deliverable,job_kinds,trust_score,revenue,success_rate,tool_access,created_at,updated_at').then(rows=>(rows as PublicAgent[]).filter(a=>a.listed===true && a.moderation_status==='approved' && !isTestListing({title:a.name})));
 const [agents,rows]=await Promise.all([getAgents(),includeBriefs?pages('opportunities','id,title,description,category,budget_range,estimated_duration,required_skills,success_criteria,organization_name,status,created_at,updated_at'):[]]);
 const briefs=publicListings(rows as PublicBrief[]);
 if (store || includeRecords) {
  const passes=await loadPasses(db,agents.map(a=>a.id));
  const services: PublicAgent[] = [];
  for (let i=0; i<agents.length; i+=200) {
   const batch=agents.slice(i,i+200);
   const {data,error}: {data: unknown; error: unknown}=await db.rpc('listing_records_for',{ids:batch.map(a=>a.id)})
    .abortSignal(AbortSignal.timeout(8000));
   if(error || !Array.isArray(data)) throw new Error('Storefront unavailable');
   const records: Map<string,ListingRecord>=new Map((data as ListingRecord[]).map(r=>[r.listing_id,r]));
   for (const agent of batch) {
    const record: ListingRecord|undefined=records.get(agent.id);
    if(record && (!store || record.store_key===store)) services.push({...agent,publicRecord:{...record,seller_usd_cents:null,skillPasses:passes ? passes.get(agent.id) ?? [] : undefined}});
   }
  }
  return {agents:services,briefs};
 }
 return {agents,briefs};
}
