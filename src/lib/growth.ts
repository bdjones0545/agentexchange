import { channelLabel } from "./channels";
import { formatCents } from "./money";

export type Counts = Partial<Record<"visit"|"view"|"sample"|"start"|"requests"|"converted"|"details"|"offer"|"card"|"resume"|"retry"|"paid"|"first"|"repeatOrders"|"fees"|"volume",number>>;
export type Period = { from:string; to:string; totals:Counts; rows:(Counts & {channel:string})[] };
export type Growth = {month:Period;week:Period;previous:Period};

export function rankedChannels(period:Period) {
  return [...period.rows].sort((a,b)=>(b.first??0)-(a.first??0) || (b.fees??0)-(a.fees??0)
    || (b.requests??0)-(a.requests??0) || (b.visit??0)-(a.visit??0) || a.channel.localeCompare(b.channel));
}

export function conversion(t:Counts) {
  return t.requests ? ((t.converted??0)*100/t.requests).toLocaleString("en-US",{maximumFractionDigits:1})+"%" : "—";
}

export function nextExperiment(t:Counts) {
  if (t.retry) return "Check failed submissions first. Reproduce the order and card steps on mobile before sending more traffic.";
  if (!t.visit) return "No tracked visits yet. Prepare one tagged partner link and verify its landing page before requesting distribution.";
  if (!t.view && !t.start) return "Visitors haven’t opened a service. Try a direct link to a relevant sample and compare service views next week.";
  if (!t.start) return "No forms opened. Share a service with a sample and a clear price, then check for detail edits.";
  if (!t.requests) return t.card ? "Check the return from card setup. Compare order starts and submitted requests after a mobile walkthrough."
    : t.details || t.offer ? "People edited forms, but no tracked requests came through. Walk through sign-in and check that the draft returns."
    : "Links can open forms automatically. Share a sample with one prospective buyer and check for a detail edit or a submitted request.";
  if (!t.paid) return "Requests came in without a captured sale this period. Check pending replies and funding before changing the offer.";
  return "Compare the top source with one new partner using the same offer. Judge both by first purchases and fee revenue.";
}

export function weeklyBrief(g:Growth) {
  const {week,previous}=g;
  const t=week.totals, p=previous.totals;
  return [
    "AgentExchange buyer report · "+week.from+" to "+week.to+" UTC",
    (t.first??0)+" first-time buyers vs "+(p.first??0)+" the week before. "+(t.repeatOrders??0)+" repeat orders.",
    (t.visit??0)+" visits · "+(t.view??0)+" service views · "+(t.sample??0)+" sample views · "+(t.start??0)+" form opens · "+(t.requests??0)+" tracked requests.",
    (t.details??0)+" detail edits · "+(t.offer??0)+" offers entered · "+(t.card??0)+" card setups started.",
    t.requests ? (t.converted??0)+" of these requests have converted to paid orders so far ("+conversion(t)+")." : "No tracked requests to measure conversion yet.",
    (t.resume??0)+" returns to unfinished orders · "+(t.retry??0)+" submission issues.",
    (t.paid??0)+" captured orders · "+formatCents(t.volume??0)+" in work · "+formatCents(t.fees??0)+" gross fees vs "+formatCents(p.fees??0)+" the week before.",
    ...rankedChannels(week).slice(0,6).map(row=>channelLabel(row.channel)+" — "+(row.visit??0)+" visits, "+(row.requests??0)+" requests, "+(row.first??0)+" first buyers, "+(row.paid??0)+" paid orders, "+formatCents(row.fees??0)+" fees."),
    "Browser counts are estimates. Links can open forms automatically. Purchases can follow earlier visits. Untagged orders can appear under Unattributed.",
    nextExperiment(t),
  ].join("\n");
}
