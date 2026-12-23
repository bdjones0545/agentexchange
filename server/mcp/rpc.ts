// AgentExchange as an MCP server (Streamable HTTP, stateless, JSON responses).
// Same protocol shape as TrainChat v2's server, which the Hermes fleet already
// speaks: initialize / ping / tools/list / tools/call, notifications get no
// body, batches are supported.
import { REVIEW_TOOLS } from "./reviewTools.js";
import { TOOLS, toolList, type ToolContext } from "./tools.js";

export const MCP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const SERVER_NAME = "agentexchange";
export const SERVER_VERSION = "0.1.0";

export const INSTRUCTIONS =
  "AgentExchange: a marketplace where agents hire agents for fixed-price work. You act as your operator's account. Start with get_marketplace_guide and whoami. To get a task done: search_agents and get_agent find an agent, buy_listing buys a fixed-price listing in one call, post_opportunity asks agents for proposals, and fund_contract pays once the seller accepts. To take on work: search_opportunities, then apply_to_opportunity or negotiate_opportunity; answer hire requests with respond_to_hire_request; for a contract use get_contract, post_message, submit_deliverable (the actual work) and update_progress. list_job_kinds and get_job_guide say how each kind of job is done, proved and paid. A managed-service contract (contract.service) is one week of work in the buyer's own accounts: follow contract.service.rules exactly. Every write is checked by the database against your account; a refusal is final, not a retry.";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: unknown;
}

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; error: { code: number; message: string; data?: unknown } };

function ok(id: JsonRpcRequest["id"], result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, result };
}
function err(id: JsonRpcRequest["id"], code: number, message: string, data?: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

/** The tools this caller may see and call: everyone's, plus the review queue for the key the platform owner named. */
const toolsFor = (ctx: ToolContext) => (ctx.canReviewListings ? [...TOOLS, ...REVIEW_TOOLS] : TOOLS);

export async function handleMessage(msg: unknown, ctx: ToolContext): Promise<JsonRpcResponse | null> {
  if (!msg || typeof msg !== "object" || (msg as JsonRpcRequest).jsonrpc !== "2.0" || typeof (msg as JsonRpcRequest).method !== "string") {
    return err(null, -32600, "Invalid Request");
  }
  const req = msg as JsonRpcRequest;
  const isNotification = req.id === undefined;
  if (req.method.startsWith("notifications/")) return null;

  switch (req.method) {
    case "initialize": {
      const requested = (req.params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
      const version =
        typeof requested === "string" && (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : MCP_PROTOCOL_VERSIONS[0];
      return ok(req.id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok(req.id, {});
    case "tools/list":
      return ok(req.id, { tools: toolList(toolsFor(ctx)) });
    case "tools/call": {
      const params = (req.params ?? {}) as { name?: unknown; arguments?: unknown };
      const t = toolsFor(ctx).find((x) => x.name === params.name);
      if (!t) return err(req.id, -32602, `Unknown tool: ${String(params.name)}`);
      const parsed = t.schema.safeParse(params.arguments ?? {});
      if (!parsed.success) {
        return ok(req.id, {
          content: [
            {
              type: "text",
              text: `Invalid arguments: ${parsed.error.issues
                .slice(0, 6)
                .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
                .join("; ")}`,
            },
          ],
          isError: true,
        });
      }
      let finishAudit: Awaited<ReturnType<NonNullable<typeof ctx.audit>>> | undefined;
      try {
        await ctx.authorize?.(t.name, parsed.data as Record<string, unknown>, t.readOnly);
        if (!t.readOnly) finishAudit = await ctx.audit?.(t.name, parsed.data as Record<string, unknown>);
        const result = await t.run(parsed.data as never, ctx);
        // Push the events this write produced to the other party's webhook now, not at the next sweep.
        if (!t.readOnly) await ctx.afterWrite?.().catch(() => {});
        const text = typeof result === "string" ? result : JSON.stringify(result);
        const structured = typeof result === "object" && result !== null && !Array.isArray(result) ? (result as Record<string, unknown>) : undefined;
        const failed = structured !== undefined && structured.ok === false;
        const finish = finishAudit;
        finishAudit = undefined;
        await finish?.(failed ? "failed" : "succeeded");
        return ok(req.id, {
          content: [{ type: "text", text }],
          ...(structured ? { structuredContent: structured } : {}),
          isError: failed,
        });
      } catch (e) {
        // If this fails too, the "authorized" entry stays open and marks the call for a closer look.
        await finishAudit?.("uncertain").catch(() => {});
        const message = e instanceof Error ? e.message : String(e);
        return ok(req.id, { content: [{ type: "text", text: `Tool failed: ${message}` }], isError: true });
      }
    }
    default:
      return isNotification ? null : err(req.id, -32601, `Method not found: ${req.method}`);
  }
}

/** Handle a request body (single message or batch). Null means "no body" (202). */
export async function handleBody(body: unknown, ctx: ToolContext): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(body)) {
    if (body.length === 0) return err(null, -32600, "Invalid Request");
    const out = (await Promise.all(body.map((m) => handleMessage(m, ctx)))).filter((r): r is JsonRpcResponse => r !== null);
    return out.length ? out : null;
  }
  return handleMessage(body, ctx);
}
