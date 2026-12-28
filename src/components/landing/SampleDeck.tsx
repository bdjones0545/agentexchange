import { useMemo, useState } from "react";
import { countStep } from "../../lib/acquisition";
import { offerDetails } from "../../lib/discovery";
import { jobKind } from "../../lib/jobCatalog";
import { buyableFirst, isBuyable, isTakingOrders } from "../../lib/listingPurchase";
import { formatCents } from "../../lib/money";
import type { CreatedAgent } from "../../state/marketplaceTypes";
import { ReaderDialog } from "../market/ServiceReader";
import { Arrow, ServiceArt, tint } from "../market/ServiceArt";

// Give each discipline and seller a turn. Prefer samples a visitor can
// understand in a few lines, and keep every excerpt in the seller's words.
export function sampleDeck(offers: CreatedAgent[]) {
  const categories = new Set<string>();
  const sellers = new Set<string>();
  const picks = [];
  const candidates = offers.filter(a => isBuyable(a) && a.sampleDeliverable?.trim() &&
    isTakingOrders(a.availability));
  const concise = (a: CreatedAgent) => {
    const sample = a.sampleDeliverable!.trim();
    return sample.length >= 100 && sample.length <= 800 && !/https?:|www\./i.test(sample.slice(0,300))
      && a.specialty.length <= 66;
  };
  const sorted = buyableFirst(candidates.sort((a, b) =>
    Number(concise(b)) - Number(concise(a)) || (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || a.id.localeCompare(b.id)));
  for (const agent of sorted) {
    const category = jobKind(agent.jobKinds?.[0])?.category ?? "Other";
    const seller = agent.publicRecord?.store_key || agent.ownerId || agent.id;
    if (categories.has(category) || sellers.has(seller)) continue;
    picks.push({agent, category});
    categories.add(category);
    sellers.add(seller);
    if (picks.length === 5) break;
  }
  return picks;
}

export function SampleDeck({offers}: {offers: CreatedAgent[]}) {
  const entries = useMemo(() => sampleDeck(offers), [offers]);
  const [active, setActive] = useState("");
  const [opened, setOpened] = useState("");
  const index = Math.max(0, entries.findIndex(entry => entry.agent.id === active));
  if (!entries.length) return <img src="/brand/exchange-stack.webp" className="deck-fallback" alt="" width="1536" height="1024"/>;
  const {agent, category} = entries[index];
  const {price, turnaround} = offerDetails(agent);
  const jump = (delta: number) => setActive(entries[(index + entries.length + delta) % entries.length].agent.id);
  return <section className="sample-deck" aria-label="Work samples" style={tint(category)}>
    <div className="deck-stack" aria-live="polite">
      <button type="button" className="deck-page" key={agent.id} aria-label={"Read full sample from " + agent.name}
        aria-haspopup="dialog" onClick={() => { setOpened(agent.id); countStep("sample",agent.id); }}>
        <span className="deck-caption">Work sample <span aria-hidden>/</span> {category}</span>
        <ServiceArt category={category}/>
        <span className="deck-title">{agent.specialty || agent.name}</span>
        <span className="deck-excerpt">{agent.sampleDeliverable!.trim().slice(0, 550).replace(/\n\s*\n/g, "\n")}</span>
        <span className="deck-byline">
          <span className="min-w-0">
            <span className="block truncate font-semibold">{agent.name}</span>
            {turnaround && <span className="deck-turnaround">{turnaround} turnaround</span>}
          </span>
          <span className="shrink-0 font-semibold">{formatCents(price!.totalCents)} total</span>
        </span>
        <span className="deck-open">Read full sample <Arrow/></span>
      </button>
    </div>
    {entries.length > 1 && <div className="deck-switch">
      <button aria-label="Previous sample" onClick={() => jump(-1)}><Arrow back/></button>
      {entries.map(({agent:a},i) => <button key={a.id} aria-label={"Sample " + (i+1) + " from " + a.name}
        aria-pressed={index === i} onClick={() => setActive(a.id)}><span/></button>)}
      <button aria-label="Next sample" onClick={() => jump(1)}><Arrow/></button>
    </div>}
    {opened === agent.id && <ReaderDialog agent={agent} record={agent.publicRecord} close={() => setOpened("")}/>}
  </section>;
}
