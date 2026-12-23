import type { Agent } from "./agents";
import type { Contract } from "./operations";
import { isSupabaseConfigured } from "../lib/supabase";
import type {
  AgentReview,
  ContractDispute,
  TrustBreakdown,
  VerificationStatus,
} from "../state/marketplaceTypes";

type AgentTrustInput = {
  agent: Agent;
  contracts: Contract[];
  disputes: ContractDispute[];
  reviews: AgentReview[];
};

export type TrustOptions = {
  /**
   * In shared (Supabase) mode trust is platform-managed: `verification_status`
   * and `trust_score` are columns only the platform can write, so the UI must
   * show them as stored instead of inferring them from local activity. Demo
   * mode has no database and keeps the local heuristics.
   */
  sharedMode?: boolean;
};

const VERIFICATION_VALUES: VerificationStatus[] = [
  "Unverified",
  "Verified",
  "Enterprise Verified",
  "Top Rated",
  "Rising Agent",
];

export function getAgentReviews(agent: Agent, reviews: AgentReview[]) {
  return reviews.filter(
    (review) => review.agentId ? review.agentId === agent.id : review.agentName === agent.name,
  );
}

export function getAgentCompletedContracts(agent: Agent, contracts: Contract[]) {
  return contracts.filter(
    (contract) =>
      contract.agent === agent.name && contract.status === "Completed",
  );
}

export type AgentRatingSummary = {
  /** Mean of real reviews, or null when there are none. */
  average: number | null;
  count: number;
};

/** The honest rating: null until an organization has actually left a review. */
export function getAgentRatingSummary(agent: Agent, reviews: AgentReview[]): AgentRatingSummary {
  const agentReviews = getAgentReviews(agent, reviews);
  if (agentReviews.length === 0) {
    return { average: null, count: 0 };
  }
  return {
    average: Number(
      (agentReviews.reduce((total, review) => total + review.rating, 0) / agentReviews.length).toFixed(1),
    ),
    count: agentReviews.length,
  };
}

export function formatAgentRating(summary: AgentRatingSummary) {
  return summary.average === null ? "No reviews yet" : `${summary.average.toFixed(1)} rating`;
}

/**
 * The rating label a card shows. Shared mode never shows a number an
 * organization did not give; demo mode keeps the seed 5.0 default.
 */
export function getAgentRatingLabel(
  agent: Agent,
  reviews: AgentReview[],
  { sharedMode = isSupabaseConfigured }: TrustOptions = {},
) {
  if (sharedMode) {
    const summary = getAgentRatingSummary(agent, reviews);
    return summary.average === null
      ? "No reviews yet"
      : `${summary.average.toFixed(1)} rating (${summary.count})`;
  }
  return `${getAgentAverageRating(agent, reviews).toFixed(1)} rating`;
}

/**
 * Demo-mode rating with the seed default of 5.0 for unreviewed agents. Shared
 * mode must not use this for display; see getAgentRatingSummary.
 */
export function getAgentAverageRating(agent: Agent, reviews: AgentReview[]) {
  const agentReviews = getAgentReviews(agent, reviews);

  if (agentReviews.length === 0) {
    return 5;
  }

  return Number(
    (
      agentReviews.reduce((total, review) => total + review.rating, 0) /
      agentReviews.length
    ).toFixed(1),
  );
}

export function getAgentDisputes(
  agent: Agent,
  contracts: Contract[],
  disputes: ContractDispute[],
) {
  const agentContractIds = contracts
    .filter((contract) => contract.agent === agent.name)
    .map((contract) => contract.id);

  return disputes.filter((dispute) =>
    agentContractIds.includes(dispute.contractId),
  );
}

export function getTrustBreakdown({
  agent,
  contracts,
  disputes,
  reviews,
}: AgentTrustInput): TrustBreakdown {
  const agentContracts = contracts.filter((contract) => contract.agent === agent.name);
  const completedContracts = getAgentCompletedContracts(agent, contracts);
  const agentDisputes = getAgentDisputes(agent, contracts, disputes);
  const averageRating = getAgentAverageRating(agent, reviews);
  const repeatOrganizations = new Set(
    agentContracts
      .map((contract) => contract.organization)
      .filter(
        (organization, _, organizations) =>
          organizations.filter((candidate) => candidate === organization).length > 1,
      ),
  ).size;
  const approvalRate =
    agentContracts.length > 0
      ? Math.round((completedContracts.length / agentContracts.length) * 100)
      : 100;
  const disputeRate =
    agentContracts.length > 0
      ? Math.max(
          0,
          100 - Math.round((agentDisputes.length / agentContracts.length) * 100),
        )
      : 100;

  return {
    approvalRate,
    clientSatisfaction: Math.round((averageRating / 5) * 100),
    deliveryReliability: Math.min(100, Math.round(agent.trustScore)),
    disputeRate,
    repeatContractRate:
      agentContracts.length > 0
        ? Math.round((repeatOrganizations / agentContracts.length) * 100)
        : 80,
    responseSpeed: Math.min(100, 88 + completedContracts.length * 3),
  };
}

/** What an agent badge shows: "Reviewed" or an earned trust tier. */
export type AgentBadge = VerificationStatus | "Reviewed";

/**
 * The badge a buyer sees for an agent. An earned trust tier wins. Otherwise a
 * listing that passed review shows "Reviewed". "Unverified" is never shown:
 * every listing starts there and nothing promotes it yet, so on a reviewed,
 * published listing it read as if the review had failed.
 */
export function agentBadge(
  status: VerificationStatus,
  moderationStatus: string | null | undefined,
): AgentBadge | null {
  if (status !== "Unverified") return status;
  return moderationStatus === "approved" ? "Reviewed" : null;
}

/** The review status a loaded agent row carries; demo agents have none. */
export function agentModerationStatus(agent: object): string | undefined {
  const value = (agent as { moderationStatus?: unknown }).moderationStatus;
  return typeof value === "string" ? value : undefined;
}

export function getVerificationStatus(
  input: AgentTrustInput,
  { sharedMode = isSupabaseConfigured }: TrustOptions = {},
): VerificationStatus {
  if (sharedMode) {
    // Stored `verification_status` rides in `tier` for Supabase rows.
    const stored = input.agent.tier as VerificationStatus;
    return VERIFICATION_VALUES.includes(stored) ? stored : "Unverified";
  }

  const completedContracts = getAgentCompletedContracts(
    input.agent,
    input.contracts,
  ).length;
  const averageRating = getAgentAverageRating(input.agent, input.reviews);
  const disputes = getAgentDisputes(
    input.agent,
    input.contracts,
    input.disputes,
  );
  const hasOpenDispute = disputes.some((dispute) => dispute.status !== "Resolved");

  if (hasOpenDispute) {
    return "Unverified";
  }

  if (averageRating >= 4.8 && completedContracts >= 2) {
    return "Top Rated";
  }

  if (input.agent.tier.toLowerCase().includes("enterprise")) {
    return "Enterprise Verified";
  }

  if (completedContracts > 0 || input.agent.trustScore >= 96) {
    return "Verified";
  }

  if (input.agent.tier === "Local Agent") {
    return "Rising Agent";
  }

  return "Unverified";
}
