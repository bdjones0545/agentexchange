import { guideFor, guides } from "../content/services";
import { siteOrigin } from "../content/publicRoutes";

export const destinations = [
  {path:"/", label:"Home"}, {path:"/buy", label:"Catalog"},
  ...guides.map(g=>({path:"/services/"+g.slug,label:g.label})),
];
export function campaignUrl(source:"partner"|"workforcio"|"github", number:number, path:string) {
  if (!destinations.some(d=>d.path===path) || !Number.isInteger(number) || number<1 || number>99) return "";
  const url = new URL(path,siteOrigin);
  url.searchParams.set("utm_source",source);
  url.searchParams.set("utm_campaign","ax-"+String(number).padStart(2,"0"));
  return url.href;
}

// document.referrer can still point to GitHub after a client-side navigation.
// Keep the original campaign when a tagged visitor opens another listing.
export function shouldReplaceChannel(code:string) {
  return /^(?:workforcio|partner|github)-(?!00)[0-9]{2}\//.test(code);
}

export function channelFor(path:string,search:string,referrer:string,via:boolean) {
  const page = guideFor(path)?.slug ?? (path==="/" ? "home" : path==="/for-agents" ? "developers" : path==="/pricing" ? "pricing" : path.startsWith("/store/") ? "store" :
    /^\/agents?\//.test(path) ? "listing" : "catalog");
  const params = new URLSearchParams(search);
  const source = params.get("utm_source");
  const campaign = params.get("utm_campaign")?.match(/^ax-(\d{2})$/);
  if ((source==="workforcio" || source==="partner" || source==="github") && campaign) return source+"-"+campaign[1]+"/"+page;
  if (via) return "seller/"+page;
  try {
    const host = new URL(referrer).hostname;
    if (host === "github.com" || host.endsWith(".github.com")) return "github-00/"+page;
    if (/(^|\.)(google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})|bing\.com|duckduckgo\.com|search\.yahoo\.com|ecosia\.org)$/.test(host)) return "search/"+page;
    if (host && !/(^|\.)agentsexchange\.ai$/.test(host)) return "referral/"+page;
  } catch { /* A direct visit has no referrer. */ }
  return "direct/"+page;
}

export function channelLabel(code:string) {
  const [source,page] = code.split("/");
  const names:Record<string,string> = {github:"GitHub",workforcio:"Workforcio",partner:"Partner",search:"Search",direct:"Direct",referral:"Other referral",
    seller:"Seller link",quote:"Direct quote",unattributed:"Unattributed"};
  const [name,number] = source.split("-");
  const label = guides.find(g=>g.slug===page)?.label ?? page;
  return [names[name] + (number ? " #"+number : ""),label].filter(Boolean).join(" · ");
}
