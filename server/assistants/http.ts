// The parts of OAuth and MCP that an assistant's own server, or an app running
// in a browser, talks to. Any page may read these answers: there are no cookies
// here, only a code, a secret or a token, which a page elsewhere doesn't have.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHmac } from "node:crypto";
import { NotReady, OAuthError, withinLimit } from "./oauth.js";

const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "WWW-Authenticate, Mcp-Protocol-Version" };
export function open(response: Response, cache = "no-store"): Response {
  for (const [name, value] of Object.entries(CORS)) response.headers.set(name, value);
  response.headers.set("cache-control", cache);
  return response;
}
export const preflight = (methods: string) =>
  new Response(null, {
    status: 204,
    headers: { ...CORS, "access-control-allow-methods": methods, "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id", "access-control-max-age": "86400" },
  });

/** Too many requests in the window. */
export class RateLimited extends Error {
  constructor(name: string, readonly seconds: number) {
    super(name);
  }
}
/** The caller's address, as Vercel reports it. */
export const callerKey = (request: Request) => request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
/**
 * What a count is kept under. An address or account id is only stored as this
 * keyed hash, for about a day: without the server's key, nobody can work back
 * to it by hashing every address there is.
 */
export const bucketOf = (name: string, who: string) =>
  `${name}:${createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").update(`agentexchange-assistant-limit:${name}:${who}`).digest("hex").slice(0, 32)}`;
export async function limit(db: SupabaseClient, name: string, who: string, most: number, seconds = 60): Promise<void> {
  if (!(await withinLimit(db, bucketOf(name, who), most, seconds))) throw new RateLimited(name, seconds);
}

/** A fault's kind for the log: never its message, which could quote a person's words. */
export const faultName = (error: unknown) => (error instanceof Error ? error.name : "unknown");
export function logFault(event: string, error: unknown) {
  // `check` and `stop` write messages from a step name and a database code only, so those may be logged.
  const step = error instanceof Error && /^[a-z_]+: [\w-]+$/.test(error.message) ? error.message : undefined;
  console.error(JSON.stringify({ event, ok: false, reason: faultName(error), ...(step ? { step } : {}) }));
}

/** For the token, registration and revocation addresses, which answer in OAuth's own words. */
export function oauthError(error: unknown): Response {
  const answer = (code: string, message: string, status: number, headers?: Record<string, string>) =>
    open(Response.json({ error: code, error_description: message }, { status, headers: status === 401 ? { "www-authenticate": 'Basic realm="AgentExchange"' } : headers }));
  if (error instanceof OAuthError) return answer(error.code, error.message, error.status);
  if (error instanceof RateLimited) return answer("temporarily_unavailable", `Too many requests. Try again ${error.seconds > 60 ? "tomorrow" : "in a minute"}.`, 429, { "retry-after": String(error.seconds) });
  if (error instanceof NotReady) return answer("temporarily_unavailable", "Connecting assistants isn’t switched on yet.", 503);
  logFault("assistant_oauth", error);
  return answer("server_error", "AgentExchange couldn’t do that just now. Try again.", 500);
}

/** Reads a body up to a size, so a large one is refused before it is parsed. */
export async function textOf(request: Request, most: number): Promise<string> {
  if (Number(request.headers.get("content-length") ?? 0) > most) throw new OAuthError("invalid_request", "The request is too large.", 413);
  const text = await request.text();
  if (text.length > most) throw new OAuthError("invalid_request", "The request is too large.", 413);
  return text;
}
/** The form a token or revocation request carries. JSON isn't OAuth's, and a field sent twice is refused (RFC 6749 3.2). */
export async function formOf(request: Request): Promise<URLSearchParams> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get("content-type") ?? "")) throw new OAuthError("invalid_request", "Send application/x-www-form-urlencoded.");
  const form = new URLSearchParams(await textOf(request, 20_000));
  for (const name of new Set(form.keys())) if (name !== "resource" && form.getAll(name).length > 1) throw new OAuthError("invalid_request", `${name.slice(0, 40)} was sent twice.`);
  return form;
}
