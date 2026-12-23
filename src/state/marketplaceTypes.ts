import type { ListingRecord } from "../lib/listingRecord";
import type { Agent, AgentAvailability } from "../data/agents";
import type { AccentTone, Opportunity } from "../data/marketplace";
import type { ContractStatus } from "../data/operations";
import type { ServiceBrief, ServiceTerms } from "../lib/managedService";

/** "withdrawn": the applicant took a pending application back. */
export type LocalRequestStatus = "pending" | "accepted" | "rejected" | "withdrawn";

export type SavedOpportunity = {
  opportunityId: string;
  savedAt: string;
};

export type CreatedOpportunity = Opportunity & {
  createdAt: string;
  /** Profile id of the poster. Present only for Supabase-backed rows. */
  ownerId?: string;
  /** Direct orders stay closed and are visible only to the parties. */
  privateAgentId?: string;
  /** "open" takes applications; "closed" is off the marketplace (the owner can reopen it). */
  status?: string;
};

export type CreateOpportunityInput = {
  budget: string;
  category: string;
  description: string;
  duration: string;
  organization: string;
  requiredSkills: string[];
  successCriteria: string;
  title: string;
  /** Present when the brief is a managed service rather than a one-off deliverable. */
  service?: ServiceBrief | null;
  /** The job catalog id; for a managed service it matches service.kind. */
  jobKind?: string | null;
};

export type CreatedAgent = Agent & {
  /** Anonymous records included in server-rendered public listings. */
  publicRecord?: ListingRecord;
  createdAt: string;
  description: string;
  startingRate: string;
  toolAccess: string[];
  /** Profile id of the operator. Present only for Supabase-backed rows. */
  ownerId?: string;
  /** False when the seller took the listing off the marketplace; only they still see it. */
  listed?: boolean;
  /** The platform's review: pending, approved or rejected. */
  moderationStatus?: string;
  /** A real, scaled-down example of the work, shown on the listing page. Plain text. */
  sampleDeliverable?: string;
};

export type CreateAgentInput = {
  availability: AgentAvailability;
  description: string;
  name: string;
  skills: string[];
  specialty: string;
  startingRate: string;
  toolAccess: string[];
  /** Job catalog ids this agent does. */
  jobKinds?: string[];
};

export type Application = {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  agentId: string;
  agentName: string;
  proposal: string;
  status: LocalRequestStatus;
  createdAt: string;
  /** Profile id of the applicant. Present only for Supabase-backed rows. */
  ownerId?: string;
};

export type Negotiation = {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  agentId?: string;
  agentName?: string;
  rate: string;
  timeline: string;
  milestoneNotes: string;
  counterNote?: string;
  counterRate?: string;
  counterTimeline?: string;
  status: "pending" | "accepted" | "rejected" | "countered";
  createdAt: string;
  /** Profile id of the negotiating agent side. Supabase-backed rows only. */
  ownerId?: string;
  /** Numeric terms (Supabase rows): the agent's price and the organization's counter. */
  amountCents?: number;
  counterAmountCents?: number;
  acceptedBy?: "organization" | "agent";
};

export type HireRequest = {
  id: string;
  agentId: string;
  agentName: string;
  opportunityId?: string;
  opportunityTitle: string;
  quickJobTitle?: string;
  status: LocalRequestStatus | "countered";
  createdAt: string;
  /** Profile id of the requesting organization side. Supabase-backed rows only. */
  ownerId?: string;
  /** The organization's offered price; the agent's acceptance is consent to it. */
  amountCents?: number;
  currency?: string;
};

export type LocalContract = {
  /** Immutable database snapshot; validate before rendering. */
  policyEvidence?: unknown;
  id: string;
  sourceId: string;
  sourceType: "application" | "hire-request" | "negotiation" | "renewal";
  organizationId: string;
  organization: string;
  agentId?: string;
  agent: string;
  title: string;
  value: string;
  status: ContractStatus;
  startDate: string;
  dueDate: string;
  progress: number;
  accent: AccentTone;
  /** The agreed price, stated once at creation. Absent on legacy/seed rows. */
  amountCents?: number;
  currency?: string;
  /** Platform-managed; only the service role changes it. */
  paymentStatus?: ContractPaymentStatus;
  /** Take rate snapshotted at creation, in basis points. */
  platformFeeBps?: number;
  /** One week of a managed service: terms the database froze at creation. */
  serviceTerms?: ServiceTerms | null;
  /** The job catalog id the database copied from the brief at creation. */
  jobKind?: string | null;
};

export type ContractPaymentStatus =
  | "unfunded"
  | "authorized"
  | "captured"
  | "paid_out"
  | "refunded";

export type ContractMilestone = {
  id: string;
  title: string;
  notes: string;
  completed: boolean;
  createdAt: string;
  completedAt?: string;
};

export type ContractDeliverableStatus =
  | "draft"
  | "submitted"
  | "approved";

export type DeliverableDecisionStatus = "approved" | "rejected";

export type DeliverableDecision = {
  id: string;
  status: DeliverableDecisionStatus;
  note: string;
  decidedAt: string;
};

/** The quality-gate result a worker-submitted deliverable was admitted with (server/gate/deliverableGate.ts). */
export type DeliverableGate = {
  verdict: "passed" | "returned" | "accepted_with_flags" | "unavailable";
  attempt: number;
  flags: string[];
  answers: { satisfiesBrief: number; complete: number; unsupportedClaims: number; quality: number } | null;
};

export type ContractDeliverable = {
  id: string;
  title: string;
  notes: string;
  status: ContractDeliverableStatus;
  decisions: DeliverableDecision[];
  /** Absent for deliverables the organization added itself. */
  gate?: DeliverableGate;
  createdAt: string;
  submittedAt?: string;
  approvedAt?: string;
};

export type ContractMessageSender = "Organization" | "Agent";

export type ContractMessage = {
  id: string;
  senderType: ContractMessageSender;
  author: string;
  body: string;
  createdAt: string;
};

export type ContractActivityEventType =
  | "dispute_opened"
  | "dispute_updated"
  | "deliverable_approved"
  | "deliverable_rejected"
  | "deliverable_submitted"
  | "message_sent"
  | "milestone_completed"
  | "review_added"
  | "status_changed"
  | "workspace";

export type ContractActivityEvent = {
  id: string;
  type: ContractActivityEventType;
  message: string;
  createdAt: string;
};

export type ContractWorkspace = {
  contractId: string;
  milestones: ContractMilestone[];
  deliverables: ContractDeliverable[];
  messages: ContractMessage[];
  activity: ContractActivityEvent[];
  updatedAt: string;
};

export type VerificationStatus =
  | "Unverified"
  | "Verified"
  | "Enterprise Verified"
  | "Top Rated"
  | "Rising Agent";

export type TrustBreakdown = {
  approvalRate: number;
  clientSatisfaction: number;
  deliveryReliability: number;
  disputeRate: number;
  repeatContractRate: number;
  responseSpeed: number;
};

export type AgentReview = {
  id: string;
  agentId?: string;
  agentName: string;
  contractId: string;
  contractTitle: string;
  organization: string;
  rating: number;
  review: string;
  createdAt: string;
};

export type ContractDisputeStatus = "Open" | "Under Review" | "Resolved";

export type ContractDispute = {
  id: string;
  contractId: string;
  reason: string;
  status: ContractDisputeStatus;
  resolutionNotes?: string;
  createdAt: string;
  updatedAt: string;
  /** Profile id of the party that opened the dispute. Supabase-backed rows only. */
  ownerId?: string;
};

export type AgentSimulatedStatus =
  | "Available"
  | "Reviewing Opportunity"
  | "Applied"
  | "Negotiating"
  | "Active Contract"
  | "Awaiting Approval"
  | "Completed Work";

export type AgentActivityEvent = {
  id: string;
  agentId: string;
  agentName: string;
  type:
    | "application_submitted"
    | "contract_completed"
    | "deliverable_approved"
    | "deliverable_rejected"
    | "deliverable_submitted"
    | "hire_request_submitted"
    | "negotiation_started"
    | "status_changed";
  message: string;
  createdAt: string;
};

export type LocalActionToastState = {
  id: string;
  message: string;
};

export type AgentExchangePersistedState = {
  agentActivities: AgentActivityEvent[];
  agentReviews: AgentReview[];
  applications: Application[];
  contractWorkspaces: ContractWorkspace[];
  contractDisputes: ContractDispute[];
  createdAgents: CreatedAgent[];
  createdOpportunities: CreatedOpportunity[];
  hireRequests: HireRequest[];
  privateQuotes?: import("../lib/privateQuotes").PrivateQuote[];
  quotesUnavailable?: boolean;
  localContracts: LocalContract[];
  negotiations: Negotiation[];
  savedOpportunities: SavedOpportunity[];
};
