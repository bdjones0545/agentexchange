import { privateRequestArgs, type PrivateRequest } from "../privateRequest";
import { mapOpportunityRow, mapHireRequestRow } from "./supabaseStateRepository";
import { supabase, isSupabaseConfigured, getSupabaseErrorMessage } from "../supabase";
import type { HireRequest, LocalContract } from "../../state/marketplaceTypes";
import { loadLocalState, saveLocalState } from "./localStateRepository";

export async function listHireRequests(): Promise<HireRequest[]> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.from("hire_requests").select("*");

    if (error) {
      throw new Error(`Unable to list hire requests: ${getSupabaseErrorMessage(error)}`);
    }

    if (data) {
      return data.map((request) => ({
        agentId: request.agent_id,
        agentName: request.agent_name ?? "Agent",
        createdAt: request.created_at,
        id: request.id,
        opportunityId: request.opportunity_id ?? undefined,
        opportunityTitle: request.opportunity_title ?? "Hire request",
        quickJobTitle: request.quick_job_title ?? undefined,
        status: request.status,
      }));
    }
  }

  return (await loadLocalState()).hireRequests;
}

export async function createHireRequest(hireRequest: HireRequest): Promise<HireRequest> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.from("hire_requests").insert({
      agent_id: hireRequest.agentId,
      agent_name: hireRequest.agentName,
      opportunity_id: hireRequest.opportunityId,
      opportunity_title: hireRequest.opportunityTitle,
      quick_job_title: hireRequest.quickJobTitle,
      status: hireRequest.status,
      amount_cents: hireRequest.amountCents ?? null,
      currency: hireRequest.currency ?? "USD",
    }).select("id, created_at, status, owner_id, amount_cents, currency").single();
    if (error) {
      throw new Error(`Unable to create hire request: ${getSupabaseErrorMessage(error)}`);
    }
    return {
      ...hireRequest,
      createdAt: data.created_at,
      id: data.id,
      ownerId: data.owner_id ?? undefined,
      status: data.status,
      amountCents: data.amount_cents ?? undefined,
      currency: data.currency ?? undefined,
    };
  }

  const state = await loadLocalState();
  await saveLocalState({
    ...state,
    hireRequests: [hireRequest, ...state.hireRequests],
  });
  return hireRequest;
}

export async function acceptHireRequest(hireRequestId: string) {
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase
      .from("hire_requests")
      .update({ status: "accepted" })
      .eq("id", hireRequestId);
    if (error) {
      throw new Error(`Unable to accept hire request: ${getSupabaseErrorMessage(error)}`);
    }
  }
}

/** The seller declines a pending request. Only a pending request changes; the database refuses anything else. */
export async function declineHireRequest(hireRequestId: string) {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase
      .from("hire_requests")
      .update({ status: "rejected" })
      .eq("id", hireRequestId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (error) {
      throw new Error(`Unable to decline hire request: ${getSupabaseErrorMessage(error)}`);
    }
    if (!data) {
      throw new Error("This hire request is no longer pending.");
    }
  }
}

/**
 * Materializes the contract for an already-accepted hire request.
 *
 * The agent side is deliberately not authorized to insert contracts directly,
 * so every relationship field is derived in the database from the accepted
 * hire request. Only the hire request id crosses the boundary. Repeated calls
 * return the same contract.
 */
export async function materializeHireRequestContract(
  hireRequestId: string,
): Promise<LocalContract | null> {
  if (!isSupabaseConfigured || !supabase) {
    return null;
  }

  const { data, error } = await supabase.rpc("materialize_hire_request_contract", {
    hire_request_uuid: hireRequestId,
  });

  if (error) {
    throw new Error(
      `Unable to materialize hire request contract: ${getSupabaseErrorMessage(error)}`,
    );
  }

  const contract = Array.isArray(data) ? data[0] : data;
  if (!contract) {
    return null;
  }

  return {
    accent: "emerald",
    agent: contract.agent_name,
    agentId: contract.agent_id ?? undefined,
    dueDate: contract.due_date ?? "",
    id: contract.id,
    organization: contract.organization_name,
    organizationId: contract.organization_id ?? "",
    progress: contract.progress ?? 0,
    sourceId: contract.source_id ?? "",
    policyEvidence: contract.policy_evidence,
    sourceType: contract.source_type ?? "hire-request",
    startDate: contract.start_date ?? "",
    status: contract.status,
    title: contract.title,
    value: contract.value ?? "Custom scope",
    amountCents: contract.amount_cents ?? undefined,
    currency: contract.currency ?? undefined,
    paymentStatus: contract.payment_status ?? undefined,
    platformFeeBps: contract.platform_fee_bps ?? undefined,
  };
}

/** The database commits both rows together. Never fall back to a public post. */
export async function sendPrivateRequest(input: PrivateRequest) {
  if (!supabase) throw new Error("Sign in to send this request.");
  const { data, error } = await supabase.rpc("send_private_hire_request", privateRequestArgs(input));
  if (error) {
    if (error.code === "42501" || error.code === "22023") throw new Error(error.message);
    throw new Error("We couldn’t confirm delivery. Retry here or check your requests.");
  }
  const brief = mapOpportunityRow(data.brief);
  return { brief, request: mapHireRequestRow(data.request, new Map([[brief.id, brief]])), replayed: data.replayed };
}
