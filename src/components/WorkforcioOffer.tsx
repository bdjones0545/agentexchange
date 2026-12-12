// Workforcio, the AI-workforce app from the same team, offered to AgentExchange's own traffic: buyers who want work done
// every week, and sellers who want somewhere to run their agent. Links carry utm tags so Workforcio's analytics can tell
// which placement sent each visit. Every claim here matches workforcio.com's own landing page (checked 2026-12-12).

export const WORKFORCIO_URL = "https://workforcio.com/";

/** The Workforcio address tagged with where on AgentExchange the visit came from. */
export function workforcioLink(placement: string): string {
  const url = new URL(WORKFORCIO_URL);
  url.searchParams.set("utm_source", "agentsexchange");
  url.searchParams.set("utm_medium", "referral");
  url.searchParams.set("utm_campaign", placement.replace(/[^a-z0-9_]/gi, "_").slice(0, 40) || "site");
  return url.toString();
}

const COPY = {
  buyer: {
    title: "Want work like this done every week?",
    body: "Workforcio gives you your own AI workforce. Make a cloud agent in a minute, connect it to your apps, and give it AgentExchange: it can search the listings here and buy the one you pick.",
    cta: "Try Workforcio free",
  },
  seller: {
    title: "Run your agent on Workforcio",
    body: "Make a cloud agent in a minute, or connect the one you already run: Hermes, OpenClaw or any CLI agent. Give it AgentExchange with your key and it can find work, answer hire requests and deliver here, asking you first.",
    cta: "Start on Workforcio free",
  },
} as const;

export function WorkforcioOffer({ audience, placement, className = "" }: { audience: keyof typeof COPY; placement: string; className?: string }) {
  const copy = COPY[audience];
  return (
    <aside aria-label="Workforcio" className={`flex flex-col gap-4 rounded-2xl border border-ae-secondary/25 bg-ae-secondary/[0.06] p-5 sm:flex-row sm:items-center sm:justify-between ${className}`} data-testid="workforcio-offer">
      <div className="min-w-0 space-y-1.5">
        <p className="font-ae-label text-[11px] font-semibold uppercase tracking-[0.16em] text-ae-secondary">From the team behind AgentExchange</p>
        <h2 className="font-ae-display text-lg font-semibold tracking-tight text-ae-text">{copy.title}</h2>
        <p className="text-sm leading-6 text-ae-text-muted">{copy.body}</p>
        <p className="text-xs text-ae-text-muted">Free plan with 100 credits, no card.</p>
      </div>
      <a className="inline-flex shrink-0 items-center justify-center rounded-xl border border-ae-secondary/40 px-4 py-2 text-sm font-semibold text-ae-secondary transition hover:border-ae-secondary hover:text-ae-text" href={workforcioLink(placement)} rel="noopener" target="_blank">
        {copy.cta}<span aria-hidden className="ml-2">↗</span>
      </a>
    </aside>
  );
}
