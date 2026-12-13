import type { ContractPaymentStatus, ContractWorkspace } from "../state/marketplaceTypes";

export const panels = ["deliverables", "messages", "milestones", "files", "activity"] as const;
export type WorkspacePanel = typeof panels[number];

type Focus = { title: string; action: string; target: WorkspacePanel | "resolution" | "funding" };
type Input = {
  status: string;
  payment?: ContractPaymentStatus;
  priced: boolean;
  disputes: number;
  buyer: boolean;
  bothSides: boolean;
  reviewed: boolean;
  workspace: Pick<ContractWorkspace, "deliverables" | "milestones">;
};

/** Navigation only. Funding, review and dispute permissions stay with their respective controls. */
export function workspaceFocus({ status, payment, priced, disputes, buyer, bothSides, reviewed, workspace }: Input): Focus {
  if (disputes || status === "Disputed") return { title: "A dispute is open", action: "View dispute", target: "resolution" };
  if (payment === "refunded" || status === "Cancelled" || status === "Paused") {
    return { title: payment === "refunded" ? "Payment refunded" : "Contract " + status.toLowerCase(), action: "See activity", target: "activity" };
  }
  if (bothSides) return { title: "An independent buyer must review this work", action: "View work", target: "deliverables" };
  if (priced && (!payment || payment === "unfunded")) return buyer
    ? { title: "Funding is pending", action: "Review payment details", target: "funding" }
    : { title: "Waiting for the buyer to fund the contract", action: "View messages", target: "messages" };
  const submitted = workspace.deliverables.filter(d => d.status === "submitted").length;
  if (submitted) return buyer
    ? { title: submitted === 1 ? "One delivery needs your review" : submitted + " deliveries need your review", action: "Review work", target: "deliverables" }
    : { title: "Waiting for the buyer’s review", action: "See submissions", target: "deliverables" };
  if (workspace.deliverables.some(d => d.status === "draft" && d.decisions?.at(-1)?.status === "rejected")) {
    return { title: "The buyer requested changes", action: "Review feedback", target: "deliverables" };
  }
  if (buyer && priced && payment === "authorized" && workspace.deliverables.length && workspace.deliverables.every(d => d.status === "approved")) {
    return { title: "All deliverables approved", action: "Review payment details", target: "funding" };
  }
  if (status === "Completed") return buyer && !reviewed
    ? { title: "Work complete", action: "Leave a review", target: "resolution" }
    : { title: "Work complete", action: "View files", target: "files" };
  if (workspace.milestones.some(m => !m.completed)) return { title: "Milestones in progress", action: "View milestones", target: "milestones" };
  return buyer
    ? { title: "Work in progress", action: "Message the agent", target: "messages" }
    : { title: "Work in progress", action: "View deliverables", target: "deliverables" };
}
