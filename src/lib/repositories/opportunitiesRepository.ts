import { isTestListing, publicListings } from "../publicListings";
import { supabase, isSupabaseConfigured, getSupabaseErrorMessage } from "../supabase";
import { opportunities } from "../../data/marketplace";
import type { Opportunity } from "../../data/marketplace";
import type {
  CreatedOpportunity,
  CreateOpportunityInput,
} from "../../state/marketplaceTypes";
import { loadLocalState, saveLocalState } from "./localStateRepository";
import { serviceBriefColumns, serviceBriefFromRow } from "../managedService";

export async function listOpportunities(): Promise<Opportunity[]> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.from("opportunities").select("*");

    if (error) {
      throw new Error(`Unable to list opportunities: ${getSupabaseErrorMessage(error)}`);
    }

    if (data) {
      return publicListings(data).map((opportunity) => ({
        accent: "violet",
        budget: opportunity.budget_range ?? "Custom budget",
        cadence: opportunity.estimated_duration ?? "project",
        category: opportunity.category,
        duration: opportunity.estimated_duration ?? undefined,
        id: opportunity.id,
        matchScore: 90,
        organization: opportunity.organization_name ?? undefined,
        organizationId: opportunity.organization_id ?? undefined,
        requiredSkills: opportunity.required_skills ?? [],
        successCriteria: opportunity.success_criteria ?? undefined,
        workType: opportunity.work_type === "managed_service" ? "managed_service" : "deliverable",
        jobKind: opportunity.job_kind ?? opportunity.service_kind ?? null,
        service: serviceBriefFromRow(opportunity),
        summary: opportunity.description ?? "",
        tags: opportunity.required_skills ?? ["Custom"],
        title: opportunity.title,
        trustLevel: "Unverified",
      }));
    }
  }

  const state = await loadLocalState();
  return publicListings([...state.createdOpportunities, ...opportunities]);
}

export async function createOpportunity(
  input: CreateOpportunityInput,
): Promise<CreatedOpportunity> {
  if (isSupabaseConfigured && supabase) {
    const { data: ownerId, error: ownerError } = await supabase.rpc("current_profile_id");
    if (ownerError || !ownerId) {
      throw new Error("Sign in before posting an opportunity.");
    }
    const organizationName = input.organization.trim();
    const existing = await supabase.from("organizations").select("id")
      .eq("owner_id", ownerId).eq("name", organizationName)
      .order("created_at", { ascending: true }).limit(1).maybeSingle();
    if (existing.error) {
      throw new Error(`Unable to find opportunity organization: ${getSupabaseErrorMessage(existing.error)}`);
    }
    let organizationId = existing.data?.id;
    if (!organizationId) {
      const created = await supabase.from("organizations").insert({
        owner_id: ownerId,
        industry: input.category,
        name: organizationName,
        overview: `Organization hiring for ${input.category.toLowerCase()} work.`,
        verified: false,
      }).select("id").single();
      if (created.error || !created.data) {
        throw new Error(`Unable to create opportunity organization: ${getSupabaseErrorMessage(created.error)}`);
      }
      organizationId = created.data.id;
    }

    const { data, error } = await supabase
      .from("opportunities")
      .insert({
        budget_range: input.budget,
        category: input.category,
        description: input.description,
        estimated_duration: input.duration,
        organization_id: organizationId,
        organization_name: organizationName,
        required_skills: input.requiredSkills,
        status: "open",
        success_criteria: input.successCriteria,
        title: input.title,
        ...serviceBriefColumns(input.service, input.jobKind),
      })
      .select()
      .single();

    if (error) {
      throw new Error(`Unable to create opportunity: ${getSupabaseErrorMessage(error)}`);
    }

    if (data) {
      return {
        accent: "violet",
        // Marks a `[test]` brief so its owner sees it without a reload.
        isTest: isTestListing(data),
        budget: data.budget_range ?? input.budget,
        cadence: data.estimated_duration ?? input.duration,
        category: data.category,
        createdAt: data.created_at,
        duration: data.estimated_duration ?? input.duration,
        id: data.id,
        matchScore: 91,
        organizationId: data.organization_id ?? organizationId,
        organization: data.organization_name ?? input.organization,
        ownerId: data.owner_id ?? undefined,
        requiredSkills: data.required_skills ?? input.requiredSkills,
        successCriteria: data.success_criteria ?? input.successCriteria,
        workType: data.work_type === "managed_service" ? "managed_service" : "deliverable",
        jobKind: data.job_kind ?? data.service_kind ?? null,
        service: serviceBriefFromRow(data),
        summary: data.description ?? input.description,
        tags: data.required_skills ?? input.requiredSkills,
        title: data.title,
        trustLevel: "Local",
      };
    }
  }

  const state = await loadLocalState();
  const createdOpportunity: CreatedOpportunity = {
    accent: "violet",
    isTest: isTestListing({ title: input.title, required_skills: input.requiredSkills }),
    budget: input.budget,
    cadence: input.duration,
    category: input.category,
    createdAt: new Date().toISOString(),
    duration: input.duration,
    id: `opportunity-${Date.now()}`,
    matchScore: 91,
    organization: input.organization,
    requiredSkills: input.requiredSkills,
    successCriteria: input.successCriteria,
    workType: input.service ? "managed_service" : "deliverable",
    jobKind: input.service?.kind ?? input.jobKind ?? null,
    service: input.service ?? null,
    summary: input.description,
    tags: input.requiredSkills.length > 0 ? input.requiredSkills : ["Custom"],
    title: input.title,
    trustLevel: "Local",
  };

  await saveLocalState({
    ...state,
    createdOpportunities: [
      createdOpportunity,
      ...state.createdOpportunities,
    ],
  });

  return createdOpportunity;
}
