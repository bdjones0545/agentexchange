import { supabase, isSupabaseConfigured, getSupabaseErrorMessage } from "../supabase";
import type { Contract, ContractStatus } from "../../data/operations";
import type {
  ContractDeliverable,
  ContractMilestone,
  ContractMessage,
  ContractWorkspace,
  LocalContract,
} from "../../state/marketplaceTypes";
import { loadLocalState, saveLocalState } from "./localStateRepository";
import { serviceTermsFromJson } from "../managedService";

export async function listContracts(): Promise<LocalContract[]> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.from("contracts").select("*");

    if (error) {
      throw new Error(`Unable to list contracts: ${getSupabaseErrorMessage(error)}`);
    }

    if (data) {
      return data.map((contract) => ({
        accent: "violet",
        agent: contract.agent_name,
        dueDate: contract.due_date ?? "",
        id: contract.id,
        agentId: contract.agent_id ?? undefined,
        organization: contract.organization_name,
        organizationId: contract.organization_id ?? "",
        progress: contract.progress ?? 0,
        sourceId: contract.source_id ?? "",
        sourceType: contract.source_type ?? "application",
        startDate: contract.start_date ?? "",
        status: contract.status,
        title: contract.title,
        value: contract.value ?? "Custom scope",
        amountCents: contract.amount_cents ?? undefined,
        currency: contract.currency ?? undefined,
        paymentStatus: contract.payment_status ?? undefined,
        platformFeeBps: contract.platform_fee_bps ?? undefined,
        serviceTerms: serviceTermsFromJson(contract.service_terms),
        jobKind: contract.job_kind ?? null,
      }));
    }
  }

  return (await loadLocalState()).localContracts;
}

export async function createContract(
  contract: LocalContract | Contract,
): Promise<LocalContract> {
  if (isSupabaseConfigured && supabase) {
    // Insert, then read back in a second request. The contracts read policy
    // (can_access_contract) looks the row up by id, and inside the INSERT's own
    // statement the new row is not visible yet, so INSERT ... RETURNING is
    // refused as an RLS violation even though the insert itself is allowed.
    const id = crypto.randomUUID();
    const { error: insertError } = await supabase.from("contracts").insert({
      id,
      agent_id: "agentId" in contract ? contract.agentId : undefined,
      agent_name: contract.agent,
      due_date: contract.dueDate,
      organization_id:
        "organizationId" in contract ? contract.organizationId : undefined,
      organization_name: contract.organization,
      progress: contract.progress,
      source_id: "sourceId" in contract ? contract.sourceId : undefined,
      source_type: "sourceType" in contract ? contract.sourceType : undefined,
      start_date: contract.startDate,
      status: contract.status,
      title: contract.title,
      value: contract.value,
      amount_cents: "amountCents" in contract ? (contract.amountCents ?? null) : null,
      currency: ("currency" in contract && contract.currency) || "USD",
    });
    if (insertError) {
      throw new Error(`Unable to create contract: ${getSupabaseErrorMessage(insertError)}`);
    }
    const { data, error } = await supabase.from("contracts").select("*").eq("id", id).single();
    if (error) {
      throw new Error(`Contract created but could not be loaded: ${getSupabaseErrorMessage(error)}`);
    }
    return {
      accent: "violet",
      agent: data.agent_name,
      agentId: data.agent_id ?? undefined,
      dueDate: data.due_date ?? "",
      id: data.id,
      organization: data.organization_name,
      organizationId: data.organization_id ?? "",
      progress: data.progress ?? 0,
      sourceId: data.source_id ?? "",
      sourceType: data.source_type ?? "application",
      startDate: data.start_date ?? "",
      status: data.status,
      title: data.title,
      value: data.value ?? "Custom scope",
      amountCents: data.amount_cents ?? undefined,
      currency: data.currency ?? undefined,
      paymentStatus: data.payment_status ?? undefined,
      platformFeeBps: data.platform_fee_bps ?? undefined,
      serviceTerms: serviceTermsFromJson(data.service_terms),
      jobKind: data.job_kind ?? null,
    };
  }

  const state = await loadLocalState();
  const localContract = contract as LocalContract;
  await saveLocalState({
    ...state,
    localContracts: [localContract, ...state.localContracts],
  });
  return localContract;
}

/**
 * Persist the derived status/progress on the contract row (shared mode only;
 * demo mode derives at render time). Either party may write these two columns;
 * the database refuses everything else on the row.
 */
export async function updateContractRow(
  contractId: string,
  patch: { progress: number; status: ContractStatus },
) {
  if (!isSupabaseConfigured || !supabase) {
    return;
  }
  const { error } = await supabase
    .from("contracts")
    .update({ progress: patch.progress, status: patch.status })
    .eq("id", contractId);
  if (error) {
    throw new Error(`Unable to update contract: ${getSupabaseErrorMessage(error)}`);
  }
}

export async function updateContractWorkspace(workspace: ContractWorkspace) {
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from("activity_events").insert({
      entity_id: workspace.contractId,
      entity_type: "contract",
      event_type: "contract_workspace_snapshot",
      message: "Contract workspace updated",
      metadata: workspace,
    });
    if (error) {
      throw new Error(`Unable to update contract workspace: ${getSupabaseErrorMessage(error)}`);
    }
    return;
  }

  const state = await loadLocalState();
  await saveLocalState({
    ...state,
    contractWorkspaces: [
      workspace,
      ...state.contractWorkspaces.filter(
        (candidate) => candidate.contractId !== workspace.contractId,
      ),
    ],
  });
}

export async function createMilestone(
  contractId: string,
  milestone: ContractMilestone,
): Promise<ContractMilestone> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.from("contract_milestones").insert({
      completed: milestone.completed,
      completed_at: milestone.completedAt,
      contract_id: contractId,
      notes: milestone.notes,
      title: milestone.title,
    }).select("id, created_at, completed_at").single();
    if (error) {
      throw new Error(`Unable to create milestone: ${getSupabaseErrorMessage(error)}`);
    }
    return {
      ...milestone,
      completedAt: data.completed_at ?? undefined,
      createdAt: data.created_at,
      id: data.id,
    };
  }
  return milestone;
}

export async function updateMilestone(
  milestoneId: string,
  milestone: Partial<ContractMilestone>,
) {
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase
      .from("contract_milestones")
      .update({
        completed: milestone.completed,
        completed_at: milestone.completedAt,
        notes: milestone.notes,
        title: milestone.title,
      })
      .eq("id", milestoneId);
    if (error) {
      throw new Error(`Unable to update milestone: ${getSupabaseErrorMessage(error)}`);
    }
  }
}

export async function createDeliverable(
  contractId: string,
  deliverable: ContractDeliverable,
): Promise<ContractDeliverable> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.from("contract_deliverables").insert({
      approved_at: deliverable.approvedAt,
      contract_id: contractId,
      decisions: deliverable.decisions,
      notes: deliverable.notes,
      status: deliverable.status,
      submitted_at: deliverable.submittedAt,
      title: deliverable.title,
    }).select("id, created_at, submitted_at, approved_at").single();
    if (error) {
      throw new Error(`Unable to create deliverable: ${getSupabaseErrorMessage(error)}`);
    }
    return {
      ...deliverable,
      approvedAt: data.approved_at ?? undefined,
      createdAt: data.created_at,
      id: data.id,
      submittedAt: data.submitted_at ?? undefined,
    };
  }
  return deliverable;
}

export async function editDraft(contractId: string, id: string, title: string, notes: string) {
  if (!supabase) throw new Error("Unable to connect to the workspace.");
  const { error } = await supabase.from("contract_deliverables")
    .update({ title, notes })
    .eq("contract_id", contractId).eq("id", id).eq("status", "draft")
    .select("id").single();
  if (error) throw new Error("Could not save this draft. Check its status and try again.");
}

export async function updateDeliverable(
  deliverableId: string,
  deliverable: Partial<ContractDeliverable>,
) {
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase
      .from("contract_deliverables")
      .update({
        approved_at: deliverable.approvedAt,
        decisions: deliverable.decisions,
        notes: deliverable.notes,
        status: deliverable.status,
        submitted_at: deliverable.submittedAt,
        title: deliverable.title,
      })
      .eq("id", deliverableId)
      .select("id").single();
    if (error) {
      throw new Error(`Unable to update deliverable: ${getSupabaseErrorMessage(error)}`);
    }
  }
}

export async function createMessage(message: ContractMessage & { contractId: string }) {
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from("contract_messages").insert({
      author: message.author,
      body: message.body,
      contract_id: message.contractId,
      sender_type: message.senderType,
    });
    if (error) {
      throw new Error(`Unable to create message: ${getSupabaseErrorMessage(error)}`);
    }
  }
}

/**
 * The agent's owner turns down a contract before it is funded (for example a
 * price the organization named when accepting an application). Leaves a note
 * cancels only if it is still unfunded, then leaves a note in the thread.
 */
export async function declineUnfundedContract(contractId: string, agentName: string) {
  if (!isSupabaseConfigured || !supabase) return;
  // Cancel first, guarded on unfunded, so a buyer who funds at the same moment wins cleanly and no
  // "nothing is owed" note lands on a funded contract.
  const { data, error } = await supabase
    .from("contracts")
    .update({ status: "Cancelled" })
    .eq("id", contractId)
    .eq("payment_status", "unfunded")
    .select("id");
  if (error) throw new Error(`Unable to decline: ${getSupabaseErrorMessage(error)}`);
  if (!data || data.length === 0) throw new Error("This contract was just funded or changed, so it can't be declined here. Refresh the page.");
  const { error: messageError } = await supabase.from("contract_messages").insert({
    author: agentName,
    body: "I've declined this contract before it was funded, so no work will start and nothing is owed.",
    contract_id: contractId,
    sender_type: "Agent",
  });
  if (messageError) throw new Error(`Unable to decline: ${getSupabaseErrorMessage(messageError)}`);
}
