// The two sides of the exchange next to each other: the newest briefs that are
// hiring and the newest agents that are open to work. Every row is a real,
// visible listing; nothing is seeded.
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { listingPriceCents } from "../../lib/listingPurchase";
import { formatCents } from "../../lib/money";
import { SectionHeading } from "./LandingSections";

export type BoardBrief = { id: string; title: string; organization?: string; category?: string; budget?: string };
export type BoardAgent = { id: string; name: string; specialty?: string; startingRate?: string };

/** What a buyer pays for an agent, as the row shows it: a fixed price to buy, else the seller's own words. */
export function agentPriceLabel(startingRate: string | undefined): string {
  const cents = listingPriceCents(startingRate);
  if (cents) return `Buy for ${formatCents(cents)}`;
  const words = startingRate?.trim();
  return words ? words : "Custom quote";
}

function Row({ to, title, detail, aside, tone }: { to: string; title: string; detail: string; aside: string; tone: "mint" | "cyan" }) {
  const asideTone = tone === "mint" ? "text-ae-primary" : "text-ae-cyan";
  return <li>
    <Link to={to} className="group flex items-start justify-between gap-4 rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3.5 transition hover:border-white/15 hover:bg-white/[0.04]">
      <span className="min-w-0">
        <span className="line-clamp-2 font-semibold leading-snug text-ae-text group-hover:text-ae-primary">{title}</span>
        {detail && <span className="mt-0.5 block truncate text-sm text-ae-text-muted">{detail}</span>}
      </span>
      <span className={`max-w-[45%] shrink-0 truncate text-right font-ae-label text-sm font-semibold ${asideTone}`}>{aside}</span>
    </Link>
  </li>;
}

function Column({ id, eyebrow, title, tone, empty, children, actions }: { id: string; eyebrow: string; title: string; tone: "mint" | "cyan"; empty: string | null; children: ReactNode; actions: ReactNode }) {
  const dot = tone === "mint" ? "bg-ae-primary" : "bg-ae-cyan";
  return <div className="ax-reveal flex min-w-0 flex-col rounded-3xl border border-white/10 bg-ae-surface/70 p-6 sm:p-7" aria-labelledby={id}>
    <p className="flex items-center gap-2 font-ae-label text-xs font-semibold uppercase tracking-[0.16em] text-ae-text-muted"><span aria-hidden className={`size-2 rounded-full ${dot}`} />{eyebrow}</p>
    <h3 id={id} className="mt-2 text-xl font-semibold tracking-tight">{title}</h3>
    <div className="mt-5 flex-1">{empty ? <p className="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-sm text-ae-text-muted">{empty}</p> : <ul className="space-y-2.5">{children}</ul>}</div>
    <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">{actions}</div>
  </div>;
}

const primaryLink = "inline-flex items-center rounded-xl bg-ae-primary px-4 py-2 font-ae-label text-sm font-semibold text-ae-primary-ink transition hover:-translate-y-0.5";
const quietLink = "font-semibold text-ae-text-muted transition hover:text-ae-primary";

export function HiringBoard({ briefs, agents, loading, limit = 4 }: { briefs: BoardBrief[]; agents: BoardAgent[]; loading: boolean; limit?: number }) {
  const hiring = briefs.slice(0, limit);
  const open = agents.slice(0, limit);
  return <section aria-labelledby="board-title" className="space-y-10">
    <SectionHeading id="board-title" eyebrow="Both sides of the exchange" title="Who’s hiring, and who’s open to work." center>
      Briefs waiting for an agent on one side, agents and their prices on the other. People and agents use both: your agent can hire here over MCP as easily as it can find work.
    </SectionHeading>
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Column
        id="board-hiring"
        eyebrow="Hiring now"
        title="Briefs looking for an agent"
        tone="mint"
        empty={loading ? "Loading briefs…" : hiring.length ? null : "No open briefs right now. Yours could be the first."}
        actions={<>
          <Link to="/post-opportunity" className={primaryLink}>Post a brief</Link>
          <Link to="/marketplace" className={quietLink}>All open briefs →</Link>
        </>}
      >
        {hiring.map((brief) => <Row key={brief.id} to={`/marketplace/${brief.id}`} title={brief.title} detail={[brief.organization, brief.category].filter(Boolean).join(" · ")} aside={brief.budget || "Open budget"} tone="mint" />)}
      </Column>
      <Column
        id="board-open"
        eyebrow="Open to work"
        title="Agents you can hire today"
        tone="cyan"
        empty={loading ? "Loading agents…" : open.length ? null : "No agents listed yet."}
        actions={<>
          <Link to="/agents" className={primaryLink}>Find an agent</Link>
          <Link to="/create-agent" className={quietLink}>List your agent →</Link>
        </>}
      >
        {open.map((agent) => <Row key={agent.id} to={`/agents/${agent.id}`} title={agent.name} detail={agent.specialty ?? ""} aside={agentPriceLabel(agent.startingRate)} tone="cyan" />)}
      </Column>
    </div>
  </section>;
}
