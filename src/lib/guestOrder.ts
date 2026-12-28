import { requestPath, SCOPE_LIMIT } from "./privateRequest";
import { PURCHASE_NOTE_MAX } from "./listingPurchase";

export type GuestFlow = "buy" | "request";

// Hand off an editable draft for the same listing, in this tab only. Signing
// in never sends an offer, creates an order or authorizes a payment.
const draftKey = (id: string, flow: GuestFlow) => (flow === "buy" ? "ax-concierge:" : "ax-private-scope:") + id;

export function guestDestination(id: string, flow: GuestFlow, hasDraft: boolean) {
  const path = "/agents/" + encodeURIComponent(id);
  if (flow === "buy") return path + "?buy=1" + (hasDraft ? "&concierge=1" : "");
  return requestPath(id) + (hasDraft ? "&resume=1" : "");
}

// Only recognize the internal routes that this handoff can create. Never
// display arbitrary redirect text, drafts or a price supplied in a URL.
export function checkoutTarget(destination: string | null | undefined) {
  const match = destination?.match(/^\/agents\/([a-z0-9_-]{1,80})\?(buy|request)=1(?:&(?:concierge|resume)=1)?$/i);
  if (!match) return null;
  const [, id, action] = match;
  const flow: GuestFlow = action === "buy" ? "buy" : "request";
  const hasDraft = destination === guestDestination(id,flow,true);
  if (!hasDraft && destination !== guestDestination(id,flow,false)) return null;
  return {id, flow, hasDraft};
}

export function clearGuestDraft(id: string, flow: GuestFlow) {
  try { sessionStorage.removeItem(draftKey(id, flow)); } catch { /* Optional. */ }
}

export function saveGuestDraft(id: string, flow: GuestFlow, text: string) {
  clearGuestDraft(id, flow);
  if (!text) return true;
  try {
    const value = flow === "buy" ? {note: text.slice(0, PURCHASE_NOTE_MAX)} : {scope: text.slice(0, SCOPE_LIMIT)};
    sessionStorage.setItem(draftKey(id, flow), JSON.stringify({...value, until: Date.now() + 1800000}));
    return true;
  } catch { return false; }
}

export function readGuestDraft(id: string, flow: GuestFlow): string {
  try {
    const stored = JSON.parse(sessionStorage.getItem(draftKey(id, flow)) ?? "null");
    const text = flow === "buy" ? stored?.note : stored?.scope;
    if (Number.isSafeInteger(stored?.until) && stored.until > Date.now() && typeof text === "string") {
      return text.slice(0, flow === "buy" ? PURCHASE_NOTE_MAX : SCOPE_LIMIT);
    }
  } catch { /* Ignore malformed/blocked storage. */ }
  clearGuestDraft(id, flow);
  return "";
}
