import type { SupabaseClient } from "@supabase/supabase-js";
import { passesByListing, type SkillPass } from "../../src/lib/skillChecks.js";

/**
 * Current passes for public listings, from the public function. Works for any
 * caller, signed in or not. Null when they couldn't be read, which is not the
 * same as no passes: a listing still shows, without claiming either.
 */
export async function loadPasses(db: SupabaseClient, ids?: string[]): Promise<Map<string, SkillPass[]> | null> {
  const found = new Map<string, SkillPass[]>();
  if (ids && !ids.length) return found;
  try {
    for (let i = 0; i < (ids?.length ?? 1); i += 200) {
      const { data, error } = await db.rpc("skill_check_results", ids ? { ids: ids.slice(i, i + 200) } : {}).abortSignal(AbortSignal.timeout(5000));
      if (error) return null;
      for (const [id, passes] of passesByListing(data)) found.set(id, passes);
    }
  } catch {
    return null;
  }
  return found;
}
