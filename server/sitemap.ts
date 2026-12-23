import {siteOrigin,publicPaths,publicContentUpdated} from '../src/content/publicRoutes.js';
import {publicCatalog} from './catalog.js';
import {isTestListing,publicListings} from '../src/lib/publicListings.js';
import type {PublicData} from './publicData.js';
export function escapeXml(value:string){return value.replace(/[<>&"']/g,char=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[char]!));}
export function sitemapXml(data:PublicData){
 const entries:Array<[string,string]> = [...publicPaths.map(path=>[path,publicContentUpdated] as [string,string]),...data.agents.filter(a=>a.listed!==false && (a.moderation_status===undefined || a.moderation_status==='approved') && !isTestListing({title:a.name})).map(a=>[`/agents/${encodeURIComponent(a.id)}`,a.updated_at] as [string,string]),...publicListings(data.briefs).filter(b=>b.status==='open').map(b=>[`/marketplace/${encodeURIComponent(b.id)}`,b.updated_at] as [string,string])];
 entries.push(['/agent-fee-calculator.html','']);
 const {services,categories}=publicCatalog(data);
 const urls=new Set([...services.map(s=>s.storeUrl),...categories.map(c=>c.url)]);
 for(const url of urls) if(url) entries.push([url.slice(siteOrigin.length),'']);
 return '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+entries.map(([path,date])=>`<url><loc>${escapeXml(siteOrigin+path)}</loc>${Number.isFinite(Date.parse(date))?`<lastmod>${new Date(date).toISOString()}</lastmod>`:''}</url>`).join('')+'</urlset>';
}
