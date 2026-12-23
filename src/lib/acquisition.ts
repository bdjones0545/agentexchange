import { channelFor, shouldReplaceChannel } from "./channels";
import { isAppUserAgent, refusesTracking } from "./metaPixel";
import { supabase } from "./supabase";

export type ActivityStep = "visit" | "view" | "sample" | "start" | "link";
export type Acquisition = {
  steps: Partial<Record<ActivityStep,number>>;
  funded: number;
  buyers: number;
  newBuyers: number;
  repeatBuyers: number;
  paidOrders: number;
  referredOrders: number;
  referralPayoutCents: number;
  discountCostCents: number;
  linkRequests: number;
  quotes: number;
};

const refKey = "ax-seller-ref";
const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function allowed() {
  return typeof navigator !== "undefined" && !refusesTracking(navigator)
    && !isAppUserAgent(navigator.userAgent) && !navigator.webdriver;
}

/**
 * Whether the visitor has clicked, tapped or typed on this page. Crawlers open
 * every "?buy=1" link they find, and those are not people starting an order.
 */
export const hasInteracted = () => typeof navigator !== "undefined" && navigator.userActivation?.hasBeenActive === true;

export function referralFrom(path: string, search: string) {
  const ref = new URLSearchParams(search).get("via");
  if (!ref || !validId.test(ref)) return null;
  return path === "/agents/" + ref || /^\/store\/[a-f0-9]{64}$/.test(path) ? ref : null;
}

const campaignKey = "ax-source";
type ChannelStep = Exclude<ActivityStep,"link"> | "card" | "resume" | "details" | "offer" | "retry" | "request";

function currentChannel() {
  const item = JSON.parse(sessionStorage.getItem(campaignKey) ?? "null");
  return item?.until>Date.now() && typeof item.code==="string" ? item.code as string : null;
}

export function trackChannel(action:ChannelStep, requestId?:string) {
  if (!supabase || !allowed()) return;
  try {
    const code = currentChannel();
    if (!code) return;
    const key = ["ax-step",new Date().toISOString().slice(0,10),code,action].join(":");
    if (!requestId && sessionStorage.getItem(key)) return;
    if (!requestId) sessionStorage.setItem(key,"1");
    void Promise.resolve(supabase.rpc("market_channel",{code,action,request_id:requestId ?? null})).catch(()=>undefined);
  } catch { /* Never block a purchase. */ }
}

// Only fixed event names and public listing IDs. No browser ID or search text.
// Counts are approximate and must never authorize discounts or payments.
export function countStep(step: ActivityStep, id?: string) {
  if (!supabase || !allowed() || (step !== "visit" && (!id || !validId.test(id)))) return;
  try {
    if (step!=="link") trackChannel(step);
    const key = ["ax-metric",new Date().toISOString().slice(0,10),step,step === "link" ? id : ""].join(":");
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key,"1");
    void Promise.resolve(supabase.rpc("count_market_step", {step_name:step,listing_id:id ?? null}))
      .catch(()=>undefined);
  } catch { /* Optional, never block ordering. */ }
}

export function recordLanding(path: string, search: string) {
  if (!supabase || !allowed() || !/^\/(?:$|(?:agents?|store|stores|buy|services|marketplace|for-agents|pricing)(?:\/|$))/.test(path)) return;
  const ref = referralFrom(path, search);
  try {
    const code = channelFor(path,search,typeof document==="undefined" ? "" : document.referrer,!!ref);
    if (!currentChannel() || ref || shouldReplaceChannel(code)) {
      sessionStorage.setItem(campaignKey,JSON.stringify({code,until:Date.now()+86400000}));
    }
  } catch { /* optional */ }
  countStep("visit");
  if (ref) {
    countStep("link",ref);
    try { sessionStorage.setItem(refKey,JSON.stringify({ref,until:Date.now()+86400000})); } catch { /* optional */ }
  }
}

export function attributeRequest(requestId: string) {
  if (!supabase || !allowed()) return;
  try {
    trackChannel("request",requestId);
    const link = JSON.parse(sessionStorage.getItem(refKey) ?? "null");
    if (link && link.until > Date.now() && validId.test(link.ref)) {
      void Promise.resolve(supabase.rpc("attribute_seller_link",{request_id:requestId,referred_by:link.ref}))
        .catch(()=>undefined);
    }
  } catch { /* A failed attribution never changes the order. */ }
}
