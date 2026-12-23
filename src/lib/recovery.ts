import { trackChannel } from "./acquisition";

type Stage = "details" | "offer" | "card" | "retry";
export type Progress = { listing:string; kind:"buy"|"request"; stage:Stage; updated:number };
export type Draft = { organization:string; note:string; title?:string; offer?:string; organizationId?:string };
const marker = (account:string) => "ax-progress:"+account;
const key = (account:string) => "ax-working-copy:"+account;
export const changed = "ax-progress-changed";

export function forget(account:string,listing?:string) {
  try {
    const item=JSON.parse(localStorage.getItem(marker(account)) || "null");
    if (!listing || item?.listing===listing) {
      if (item?.listing) sessionStorage.removeItem("ax-buy-draft:"+account+":"+item.listing);
      localStorage.removeItem(marker(account));
    }
    if (!listing || JSON.parse(sessionStorage.getItem(key(account)) || "null")?.listing===listing)
      sessionStorage.removeItem(key(account));
    window.dispatchEvent(new Event(changed));
  } catch { /* Storage is optional. */ }
}

export function progress(account:string):Progress|null {
  try {
    const item = JSON.parse(localStorage.getItem(marker(account)) || "null");
    if (typeof item?.listing!=="string" || !["buy","request"].includes(item.kind)
      || !["details","offer","card","retry"].includes(item.stage) || !(item.updated>Date.now()-7*86400000)) return null;
    return item;
  } catch { return null; }
}

export function remember(account:string|null, listing:string, kind:Progress["kind"],stage:Stage,draft:Draft) {
  if (!account) return;
  const item = {listing,kind,stage,updated:Date.now()};
  try {
    // Only the service and stopping point survive closing the tab.
    localStorage.setItem(marker(account),JSON.stringify(item));
    sessionStorage.setItem(key(account),JSON.stringify({...item,draft}));
    window.dispatchEvent(new Event(changed));
  } catch { /* The buyer can still place the order. */ }
  trackChannel(stage);
}

export function restore(account:string|null,listing:string,kind:Progress["kind"]):Draft|undefined {
  if (!account) return;
  try {
    const data = JSON.parse(sessionStorage.getItem(key(account)) || "null");
    const item = progress(account);
    if (data && !(data.updated>Date.now()-1800000)) sessionStorage.removeItem(key(account));
    if (item?.listing!==listing || item.kind!==kind || data?.listing!==listing || data.kind!==kind
      || item.updated!==data.updated || !(data.updated>Date.now()-1800000)) return;
    const d = data.draft;
    if (typeof d?.note!=="string" || typeof d.organization!=="string") return;
    return {note:d.note.slice(0,kind==="buy"?1500:4000), organization:d.organization.slice(0,120),
      title:typeof d.title==="string"?d.title.slice(0,150):"",offer:typeof d.offer==="string"?d.offer.slice(0,18):"",
      organizationId:typeof d.organizationId==="string"?d.organizationId:undefined};
  } catch { return; }
}
