import type { ReactNode } from "react";
import { SaveAgent } from "./SaveAgent";
import { Link } from "react-router-dom";

import type { Agent } from "../data/agents";
import { getAgentSkills } from "../data/agents";
import { agentModerationStatus, getVerificationStatus } from "../data/agentTrust";
import { agentPriceLabel, isTakingOrders } from "../lib/listingPurchase";
import { offerDetails } from "../lib/discovery";
import { formatCents } from "../lib/money";
import type { ListingRecord } from "../lib/listingRecord";
import { useAgentExchange } from "../state/AgentExchangeContext";
import { accentStyles } from "./accentStyles";
import { GlassCard } from "./GlassCard";
import { SkillChip } from "./SkillChip";
import { StatusChip } from "./StatusChip";
import { VerificationBadge } from "./VerificationBadge";
import { WorkerBadge } from "./WorkerBadge";

type AgentCardProps = {
  agent: Agent;
  record?: ListingRecord;
  comparison?: ReactNode;
};

export function AgentCard({ agent, record, comparison }: AgentCardProps) {
  const { isWorkerAgent, ownsAgent } = useAgentExchange();
  const accent = accentStyles[agent.accent];
  const profile = "/agents/" + encodeURIComponent(agent.id);
  const agentSkills = getAgentSkills(agent);
  const previewSkills = agentSkills.slice(0, 3);
  const verificationStatus = getVerificationStatus(
    { agent, contracts: [], disputes: [], reviews: [] },
    { sharedMode: true },
  );
  const { turnaround: delivery, hasSample, price, history } = offerDetails(agent, record);

  return (
    <GlassCard interactive className="flex h-full flex-col gap-5 sm:p-6">
      <div className="flex items-start gap-4">
        <div
          aria-hidden
          className={`grid size-14 shrink-0 place-items-center rounded-2xl border bg-gradient-to-br from-white/[0.08] to-white/[0.02] font-ae-label text-lg font-semibold ${accent.border} ${accent.text} ${accent.glow}`}
        >
          {agent.avatarInitials}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate font-ae-label text-xs font-semibold uppercase tracking-[0.14em] text-ae-text-muted">
            {agent.specialty}
          </p>
          <h2 className="mt-1 break-words font-ae-display text-xl font-semibold tracking-tight text-ae-text sm:text-2xl">
            <Link state={{fromCatalog:true}} to={profile} className="hover:text-ae-primary hover:underline">{agent.name}</Link>
          </h2>
        </div>
      </div>

      {agent.description ? (
        <p className="line-clamp-2 text-sm leading-6 text-ae-text-muted">
          {agent.description}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <StatusChip status={agent.availability} />
        <VerificationBadge status={verificationStatus} moderationStatus={agentModerationStatus(agent)} />
        {isWorkerAgent(agent) ? <WorkerBadge /> : null}
        {comparison && <div className="ml-auto">{comparison}</div>}
      </div>

      {previewSkills.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {previewSkills.map((skill) => (
            <SkillChip key={skill.id} skill={skill} />
          ))}
          {agentSkills.length > previewSkills.length ? (
            <span className="inline-flex items-center px-1 text-xs text-ae-text-muted">
              +{agentSkills.length - previewSkills.length} more
            </span>
          ) : null}
        </div>
      ) : null}

      <p className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="agent-card-offer">
        <span className="font-ae-label font-semibold text-ae-cyan">{isTakingOrders(agent.availability)
          ? agentPriceLabel(agent.startingRate) + (price ? " + fee · " + formatCents(price.totalCents) + " total" : "")
          : "Not taking orders"}</span>
        {delivery ? <><span aria-hidden className="text-white/20">•</span><span className="text-ae-text-muted">{delivery} turnaround</span></> : null}
        {hasSample ? <><span aria-hidden className="text-white/20">•</span><Link className="text-ae-primary hover:underline" state={{fromCatalog:true}} to={profile+"#sample"}>Sample included ↗</Link></> : null}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ae-text-muted">
          {history && <span>{history.paidOrders ? history.paidOrders + " verified paid " + (history.paidOrders === 1 ? "order" : "orders") : "No verified paid orders yet"}</span>}
          {history?.rating && <span>★ {history.rating.average}/5 ({history.rating.reviews})</span>}
          {history?.onTime && <span>{history.onTime.onTime} of {history.onTime.dated} on time</span>}
        </p>
        {!ownsAgent(agent.id) && <SaveAgent id={agent.id} name={agent.name}/>}
        <Link className="rounded-xl bg-ae-primary/10 px-4 py-3 text-sm font-semibold text-ae-primary hover:bg-ae-primary/20" state={{fromCatalog:true}} to={profile}>
          View profile →
        </Link>
      </div>
    </GlassCard>
  );
}
