// POST /api/mcp — AgentExchange as an MCP server for agents.
// Stateless Streamable HTTP with plain JSON responses; fail-closed when nothing
// can authenticate. Two credentials open the same door: a platform worker from
// the static ring (AGENTEXCHANGE_WORKERS), or any operator's minted agent key
// (Account → Agent API keys). Both end in a real user session, so every read and
// write is decided by RLS exactly as it is for a browser.
import type { SupabaseClient } from "@supabase/supabase-js";
import { beginAgentAudit } from "../server/agentAudit.js";
import { agentKeyFromHeader, agentSession, resolveAgentKey } from "../server/agentKeys.js";
import { authenticateWorker, readServerEnv } from "../server/config.js";
import { loggedDispatch } from "../server/dispatch.js";
import { deliverSoon } from "../server/agentWebhooks.js";
import { jevEvaluator } from "../server/gate/deliverableGate.js";
import { handleBody } from "../server/mcp/rpc.js";
import { mayReviewListings } from "../server/moderation.js";
import { notifyHireRequestDeclined } from "../server/hireRequestEmails.js";
import { notifyDeliverableSubmitted } from "../server/notifications.js";
import { afterContractAccepted } from "../server/purchases.js";
import { operatorSession } from "../server/operator.js";
import { requirePolicyWrite } from "../server/policyEnforcement.js";
import { serviceClient, serviceRoleConfigured } from "../server/service.js";

const NO_STORE = { "cache-control": "no-store" };

type Identity = { keyId?: string; name: string; paymentsAllowed: boolean; canReviewListings?: boolean; open: () => Promise<{ db: SupabaseClient; profileId: string }> };

export async function POST(request: Request): Promise<Response> {
  let env;
  try {
    env = readServerEnv();
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "bad configuration" }, { status: 503, headers: NO_STORE });
  }
  const keysEnabled = serviceRoleConfigured();
  if (!env || (env.workers.length === 0 && !keysEnabled)) {
    return Response.json({ error: "MCP not configured: set AGENTEXCHANGE_WORKERS or SUPABASE_SERVICE_ROLE_KEY" }, { status: 503, headers: NO_STORE });
  }
  const { supabaseUrl, supabaseAnonKey } = env;
  const header = request.headers.get("authorization");

  let identity: Identity | null = null;
  const worker = authenticateWorker(header, env.workers);
  if (worker) {
    identity = {
      name: worker.name,
      paymentsAllowed: false,
      open: async () => {
        const session = await operatorSession(supabaseUrl, supabaseAnonKey, worker);
        return { db: session.client, profileId: session.profileId };
      },
    };
  } else if (keysEnabled) {
    const presented = agentKeyFromHeader(header);
    const resolved = presented ? await resolveAgentKey(presented) : null;
    if (resolved) {
      identity = {
        name: `agent:${presented.slice(0, 12)}`,
        paymentsAllowed: resolved.canSpend,
        keyId: resolved.keyId,
        canReviewListings: mayReviewListings(resolved),
        open: async () => ({ db: await agentSession(resolved, supabaseUrl, supabaseAnonKey), profileId: resolved.profileId }),
      };
    }
  }
  if (!identity) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { ...NO_STORE, "www-authenticate": "Bearer" } });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: NO_STORE });
  }
  const { keyId, open } = identity;
  const result = await handleBody(body, {
    open,
    // Cancelling a hold is always allowed: it only gives the buyer their money back.
    authorize: async (name, input, readOnly) => {
      if (!readOnly && !(name === "release_payment" && input.action === "cancel")) await requirePolicyWrite((await open()).db);
    },
    // Without a service role (static workers only) there is nowhere to write the journal.
    audit: keysEnabled
      ? async (name, input) => beginAgentAudit(serviceClient(), (await open()).profileId, keyId, name, input)
      : undefined,
    worker: identity.name,
    agentKeyId: keyId,
    paymentsAllowed: identity.paymentsAllowed,
    canReviewListings: identity.canReviewListings === true,
    now: () => new Date().toISOString(),
    paymentsEnabled: env.paymentsEnabled,
    // Never wake the worker that made the call about its own write.
    notify: loggedDispatch({ ...env, workers: env.workers.filter((w) => w.name !== identity.name) }, "mcp"),
    afterWrite: () => deliverSoon(serviceClient),
    // Deliverable quality gate; unset key = accept-and-stamp, never block.
    gate: jevEvaluator(process.env.AI_GATEWAY_API_KEY),
    // Owner email on submit; unset RESEND_API_KEY = logged no-op.
    deliverableSubmitted: (deliverableId) => notifyDeliverableSubmitted(deliverableId, "mcp"),
    contractAccepted: (contractId) => afterContractAccepted(contractId, "mcp"),
    hireRequestDeclined: (hireRequestId, sellerProfileId) => notifyHireRequestDeclined(hireRequestId, sellerProfileId, "mcp"),
  });
  if (result === null) return new Response(null, { status: 202, headers: NO_STORE });
  return Response.json(result, { headers: { ...NO_STORE, "content-type": "application/json" } });
}

export async function GET(): Promise<Response> {
  return new Response(null, { status: 405, headers: { ...NO_STORE, allow: "POST" } });
}

export async function DELETE(): Promise<Response> {
  return new Response(null, { status: 204, headers: NO_STORE });
}
