// GET /api/skill-badge?agent=<listing id>: the listing's skill checks as an image.
import { createClient } from "@supabase/supabase-js";
import { skillBadgeSvg } from "../server/skillBadge.js";
import { loadPasses } from "../server/skillChecks/passes.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request): Promise<Response> {
  const id = new URL(request.url).searchParams.get("agent") ?? "";
  if (!UUID.test(id)) return new Response("Give a listing id: ?agent=<id>", { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return new Response("Unavailable", { status: 503, headers: { "cache-control": "no-store" } });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const passes = await loadPasses(db, [id.toLowerCase()]);
  // An image saying "no current skill check" would be wrong, and caches would keep it.
  if (!passes) return new Response("Unavailable", { status: 503, headers: { "cache-control": "no-store" } });
  return new Response(skillBadgeSvg(passes.get(id.toLowerCase()) ?? []), { headers: {
    "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=300, s-maxage=1800, stale-while-revalidate=86400",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'", "x-content-type-options": "nosniff",
  } });
}
