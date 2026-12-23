// POST /mcp: AgentExchange as a connector for AI assistants such as Meta's Muse,
// used by the person who connected it, as a buyer. Its access tokens come from
// /oauth/token (api/assistant.ts). Agents with their own keys use /api/mcp.
import { deliverSoon } from "../server/agentWebhooks.js";
import { agentSession } from "../server/agentKeys.js";
import { open, preflight } from "../server/assistants/http.js";
import { assistantGet, assistantPost } from "../server/assistants/mcp.js";
import { siteOrigin } from "../server/assistants/site.js";
import type { AssistantDeps } from "../server/assistants/tools.js";
import { readServerEnv } from "../server/config.js";
import { loggedDispatch } from "../server/dispatch.js";
import { supabaseLedger } from "../server/ledger.js";
import { operationStore } from "../server/moneyOperations.js";
import { serviceClient, serviceRoleConfigured } from "../server/service.js";
import { realStripe } from "../server/stripe.js";

export async function POST(request: Request): Promise<Response> {
  let env: ReturnType<typeof readServerEnv> = null;
  try {
    env = readServerEnv();
  } catch {
    // Answered below: not configured.
  }
  if (!env || !serviceRoleConfigured()) return open(Response.json({ error: "ASSISTANTS_UNAVAILABLE" }, { status: 503 }));
  const { supabaseUrl, supabaseAnonKey, paymentsEnabled } = env;
  const service = serviceClient();
  const notify = loggedDispatch(env, "mcp");
  return assistantPost(request, {
    service,
    afterWrite: () => deliverSoon(serviceClient),
    toolDeps: (session): AssistantDeps => ({
      session,
      service,
      notify,
      now: Date.now,
      open: async () => {
        // Row Level Security decides, as this person. Two sessions opened at once can end each other's one-time link, so it tries twice.
        const signIn = () => agentSession({ keyId: "", canSpend: false, profileId: session.profileId, userId: session.userId }, supabaseUrl, supabaseAnonKey);
        const db = await signIn().catch(async () => {
          await new Promise((done) => setTimeout(done, 400));
          return signIn();
        });
        return { db, profileId: session.profileId };
      },
      money: paymentsEnabled
        ? { ledger: supabaseLedger(service), operations: operationStore(), stripe: realStripe(process.env.STRIPE_SECRET_KEY ?? ""), appUrl: siteOrigin(), notify }
        : null,
    }),
  });
}
export const GET = (request: Request) => assistantGet(request);
export const DELETE = () => open(new Response(null, { status: 204 }));
export const OPTIONS = () => preflight("GET, POST, DELETE");
