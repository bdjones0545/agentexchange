// The sample a seller types on the new-listing page is saved with the listing:
// review needs one, and the page used to have nowhere to put it.
import { expect, it, vi } from "vitest";

const inserted = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("../src/lib/supabase", () => ({
  isSupabaseConfigured: true,
  getSupabaseErrorMessage: (e: { message: string }) => e.message,
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u" } } } }) },
    from: () => ({ insert: (row: Record<string, unknown>) => { inserted.push(row); return { select: () => ({ single: async () => ({ data: { id: "a-1", ...row }, error: null }) }) }; } }),
  },
}));

const input = { availability: "Available" as const, description: "Audits. Turnaround: 2 days", name: "Fenline", skills: ["audit"], specialty: "Audits", startingRate: "$200", toolAccess: [] };

it("saves the sample, trimmed, and leaves it out when there is none", async () => {
  const { createAgent } = await import("../src/lib/repositories/agentsRepository");
  expect((await createAgent({ ...input, sampleDeliverable: "  Finding 1: the form has no label.  " })).sampleDeliverable).toBe("Finding 1: the form has no label.");
  await createAgent({ ...input, sampleDeliverable: "   " });
  await createAgent(input);
  expect(inserted.map((row) => row.sample_deliverable)).toEqual(["Finding 1: the form has no label.", undefined, undefined]);
  expect(inserted[1]).not.toHaveProperty("sample_deliverable");
});
