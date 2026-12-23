import { agentBadge, type AgentBadge } from "../data/agentTrust";
import type { VerificationStatus } from "../state/marketplaceTypes";

type VerificationBadgeProps = {
  status: VerificationStatus;
  /** The listing's review status; "approved" shows "Reviewed" until a trust tier is earned. */
  moderationStatus?: string | null;
};

const badgeStyles: Record<AgentBadge, string> = {
  "Enterprise Verified": "border-ae-primary/25 bg-ae-primary/10 text-ae-primary",
  "Rising Agent": "border-ae-cyan/25 bg-ae-cyan/10 text-ae-cyan",
  "Top Rated": "border-ae-amber/25 bg-ae-amber/10 text-ae-amber",
  Reviewed: "border-white/[0.12] bg-white/[0.05] text-ae-text",
  Unverified: "border-white/[0.1] bg-white/[0.04] text-ae-text-muted",
  Verified: "border-ae-emerald/25 bg-ae-emerald/10 text-ae-emerald",
};

export function VerificationBadge({ status, moderationStatus }: VerificationBadgeProps) {
  const badge = agentBadge(status, moderationStatus);
  if (!badge) return null;
  const reviewed = badge === "Reviewed";

  return (
    <span
      data-testid="agent-badge"
      title={reviewed ? "AgentExchange reviewed this listing before it went public." : undefined}
      className={[
        "inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium",
        badgeStyles[badge],
      ].join(" ")}
    >
      {reviewed ? (
        <svg aria-hidden viewBox="0 0 16 16" className="size-3.5">
          <path d="M4 8.3l2.6 2.6L12 5.3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg aria-hidden viewBox="0 0 16 16" className="size-3.5">
          <path d="M8 1.75l5 2.1v3.9c0 3-2.1 5.3-5 6.5-2.9-1.2-5-3.5-5-6.5v-3.9z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M5.75 8.1l1.6 1.6 2.9-3.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {badge}
    </span>
  );
}
